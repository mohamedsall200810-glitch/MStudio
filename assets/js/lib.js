/* M-Studio — fonctions utilitaires pures (sans accès au DOM), testables avec `node --test`. */

const cfg = (typeof window !== 'undefined' && window.MSTUDIO) || {};

export const CONFIG = {
  whatsapp: cfg.whatsapp || '22249516554',
  siteUrl: cfg.siteUrl || 'https://m-studio-fawn.vercel.app',
  firebase: cfg.firebase || {},
  sdkVersion: cfg.sdkVersion || '10.12.2',
};

export const CATEGORIES = ['PowerPoint', 'Excel', 'Word', 'Pages de garde'];
export const PAYMENT_METHODS = ['Bankily', 'Masrivi', 'Sedad'];
/** Hôtes d'images autorisés dans vercel.json (images.remotePatterns) : ils passent par l'optimiseur d'images Vercel. */
export const IMAGE_HOSTS = ['i.postimg.cc'];
export const IMAGE_WIDTHS = [480, 720, 1080];

/* ---------- Texte, prix ---------- */

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

export const fmtMru = (n) => `${Number(n || 0).toLocaleString('fr-FR')} MRU`;

/** Vrai si le produit a un prix promo valide (strictement inférieur au prix normal). */
export const hasPromo = (p) => Boolean(p.promoPrice && Number(p.promoPrice) > 0 && Number(p.promoPrice) < Number(p.price));

/** Prix réellement facturé (promo si valide). */
export const effPrice = (p) => (hasPromo(p) ? Number(p.promoPrice) : Number(p.price || 0));

export const promoPercent = (p) => (hasPromo(p) ? Math.round((1 - Number(p.promoPrice) / Number(p.price)) * 100) : 0);

export const createdSeconds = (p) => {
  const c = p.createdAt;
  if (!c) return 0;
  if (typeof c === 'object' && 'seconds' in c) return Number(c.seconds) || 0;
  const ms = Date.parse(c);
  return Number.isNaN(ms) ? 0 : Math.floor(ms / 1000);
};

/* ---------- Firestore (API REST) ---------- */

export function productsUrl(pageToken) {
  const f = CONFIG.firebase;
  const base = `https://firestore.googleapis.com/v1/projects/${f.projectId}/databases/(default)/documents/products`;
  return `${base}?pageSize=300${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}&key=${f.apiKey}`;
}

export function fromFsValue(v) {
  if (v == null) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return { seconds: Math.floor(Date.parse(v.timestampValue) / 1000) };
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromFsValue);
  if ('mapValue' in v) return Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, fromFsValue(x)]));
  return null;
}

export function fromFsDoc(doc) {
  const out = { id: String(doc.name || '').split('/').pop() };
  for (const [k, v] of Object.entries(doc.fields || {})) out[k] = fromFsValue(v);
  return out;
}

/** Nettoie un produit venant de Firestore (types sûrs, valeurs par défaut). */
export function normalizeProduct(p) {
  const promo = p.promoPrice === '' || p.promoPrice == null ? null : Number(p.promoPrice);
  return {
    ...p,
    id: String(p.id),
    title: String(p.title || 'Modèle'),
    category: String(p.category || ''),
    format: String(p.format || ''),
    price: Number(p.price) || 0,
    promoPrice: Number.isFinite(promo) ? promo : null,
    description: String(p.description || ''),
    image: String(p.image || ''),
    video: String(p.video || ''),
    previews: Array.isArray(p.previews) ? p.previews.filter((u) => typeof u === 'string' && u.trim()) : [],
  };
}

export function sortProducts(list, mode) {
  const arr = [...list];
  const pop = (p) => (p.popularity == null || p.popularity === '' ? 50 : Number(p.popularity));
  const created = createdSeconds;
  if (mode === 'price-asc') arr.sort((a, b) => effPrice(a) - effPrice(b) || created(b) - created(a));
  else if (mode === 'price-desc') arr.sort((a, b) => effPrice(b) - effPrice(a) || created(b) - created(a));
  else if (mode === 'newest') arr.sort((a, b) => created(b) - created(a));
  else arr.sort((a, b) => pop(b) - pop(a) || created(b) - created(a));
  return arr;
}

/* ---------- Images ---------- */

/** Convertit un lien de partage Google Drive en lien d'image directe (comme l'ancien site). */
export function cleanUrl(u) {
  const t = String(u || '').trim();
  const d = t.match(/drive\.google\.com\/file\/d\/([^/?#]+)/) || t.match(/drive\.google\.com\/(?:open|uc)\?(?:[^#]*&)?id=([^&#]+)/);
  return d ? `https://drive.google.com/uc?export=view&id=${d[1]}` : t;
}

export function driveId(u) {
  const m = String(u || '').match(/drive\.google\.com\/(?:file\/d\/|uc\?(?:[^#]*&)?(?:export=view&)?id=|open\?id=)([\w-]+)/);
  return m ? m[1] : null;
}

export function canOptimize(src) {
  try {
    const u = new URL(src);
    return u.protocol === 'https:' && IMAGE_HOSTS.includes(u.hostname);
  } catch {
    return false;
  }
}

export const optimizedUrl = (src, w) => `/_vercel/image?url=${encodeURIComponent(src)}&w=${w}&q=75`;

/**
 * Attributs d'image : version optimisée par Vercel (WebP redimensionné) quand l'hôte est autorisé,
 * sinon l'URL d'origine. `original` sert de solution de repli si l'optimiseur échoue.
 */
export function imgAttrs(rawUrl, { sizes = '100vw', optimize = true, base = 1 } = {}) {
  const original = cleanUrl(rawUrl);
  if (!original) return null;
  if (!optimize || !canOptimize(original)) return { src: original, srcset: '', sizes: '', original };
  return {
    src: optimizedUrl(original, IMAGE_WIDTHS[base]),
    srcset: IMAGE_WIDTHS.map((w) => `${optimizedUrl(original, w)} ${w}w`).join(', '),
    sizes,
    original,
  };
}

/* ---------- Vidéos ---------- */

/**
 * Reconnaît le lien vidéo saisi dans l'admin : fichier MP4/WebM, YouTube, Google Drive, Vimeo, Facebook, TikTok.
 * Autres liens (Instagram…) : proposés comme lien externe.
 */
export function parseVideo(url) {
  const u = String(url || '').trim();
  if (!u) return null;
  let m = u.match(/(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/i);
  if (m) {
    return {
      kind: 'iframe',
      provider: 'youtube',
      src: `https://www.youtube-nocookie.com/embed/${m[1]}?rel=0&modestbranding=1&playsinline=1`,
      thumb: `https://i.ytimg.com/vi/${m[1]}/hqdefault.jpg`,
      ratio: /youtube\.com\/shorts\//i.test(u) ? '9 / 16' : '16 / 9',
    };
  }
  m = u.match(/drive\.google\.com\/(?:file\/d\/|open\?id=)([\w-]+)/i);
  if (m) return { kind: 'iframe', provider: 'drive', src: `https://drive.google.com/file/d/${m[1]}/preview`, ratio: '16 / 9' };
  m = u.match(/vimeo\.com\/(?:video\/)?(\d+)/i);
  if (m) return { kind: 'iframe', provider: 'vimeo', src: `https://player.vimeo.com/video/${m[1]}`, ratio: '16 / 9' };
  m = u.match(/tiktok\.com\/.*\/video\/(\d+)/i);
  if (m) return { kind: 'iframe', provider: 'tiktok', src: `https://www.tiktok.com/embed/v2/${m[1]}`, ratio: '9 / 16' };
  if (/facebook\.com|fb\.watch/i.test(u)) {
    return {
      kind: 'iframe',
      provider: 'facebook',
      src: `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(u)}&show_text=false`,
      ratio: '16 / 9',
    };
  }
  if (/\.(mp4|webm|m4v|mov)(\?|#|$)/i.test(u) || u.startsWith('/')) return { kind: 'file', src: u, ratio: '16 / 9' };
  if (/^https?:\/\//i.test(u)) return { kind: 'link', src: u };
  return null;
}

/* ---------- Descriptions ---------- */

const BULLET = /^([•\-–*✔✓✅▪●])\s+(.*)$/;
const NUMBERED = /^(\d{1,2})[.)]\s+(.*)$/;

/** Transforme le texte brut d'une description (retours à la ligne, puces, numéros) en HTML sûr. */
export function formatDescription(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  let html = '';
  let list = null;
  let para = [];
  const endList = () => {
    if (list) html += `</${list}>`;
    list = null;
  };
  const endPara = () => {
    if (!para.length) return;
    const joined = para.join(' ');
    const isHeading = para.length === 1 && /:$/.test(joined) && joined.length < 70;
    html += isHeading ? `<p class="desc-h">${para.map(esc).join('<br>')}</p>` : `<p>${para.map(esc).join('<br>')}</p>`;
    para = [];
  };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      endPara();
      endList();
      continue;
    }
    const b = line.match(BULLET);
    const n = !b && line.match(NUMBERED);
    if (b || n) {
      endPara();
      const kind = b ? 'ul' : 'ol';
      if (list !== kind) {
        endList();
        html += `<${kind}>`;
        list = kind;
      }
      const check = b && /[✔✓✅]/.test(b[1]);
      html += `<li${check ? ' class="is-check"' : ''}>${esc(b ? b[2] : n[2])}</li>`;
    } else {
      endList();
      para.push(line);
    }
  }
  endPara();
  endList();
  return html;
}

/** Court résumé pour la carte produit : ignore la première phrase si elle répète le titre. */
export function summarize(desc, title, max = 150) {
  const paras = String(desc || '')
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const words = (s) => s.toLowerCase().replace(/[^a-z0-9àâçéèêëîïôûùüÿœ ]/gi, ' ').split(/\s+/).filter((w) => w.length > 2);
  const tw = new Set(words(title));
  let pick =
    paras.find((p, i) => {
      if (i !== 0 || p.length >= 140) return true;
      const pw = words(p);
      return pw.filter((w) => tw.has(w)).length / Math.max(pw.length, 1) < 0.6;
    }) ||
    paras[0] ||
    '';
  pick = pick.replace(/^[•\-–*✔✓✅▪●]\s*/, '');
  return pick.length > max ? `${pick.slice(0, max - 1).trimEnd()}…` : pick;
}

/* ---------- WhatsApp ---------- */

export const waUrl = (msg) => `https://wa.me/${CONFIG.whatsapp}${msg ? `?text=${encodeURIComponent(msg)}` : ''}`;

export const productMessage = (p) => `Bonjour M-Studio, je souhaite acheter : ${p.title} (${p.category}, ${fmtMru(effPrice(p))}).`;

export function cartMessage(lines, total, method) {
  const body = lines.map((l) => `• ${l.title} × ${l.qty} (${fmtMru(l.subtotal)})`).join('\n');
  return `Bonjour M-Studio, je souhaite commander :\n${body}\nTotal : ${fmtMru(total)}\nPaiement : ${method}`;
}

export const GENERAL_MESSAGE = 'Bonjour M-Studio, j’aimerais avoir des informations sur vos modèles.';
