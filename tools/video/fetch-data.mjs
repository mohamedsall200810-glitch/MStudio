// Prépare les données des vidéos à partir du catalogue réel (lecture seule, API publique Firestore) :
//   node tools/video/fetch-data.mjs [--refresh]
// → tools/video/cache/data.json  +  tools/video/cache/img/<id>.jpg (captures réduites à 1400 px max)
// Rien n'est jamais écrit dans Firestore.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '../..');
const CACHE = path.join(ROOT, 'tools/video/cache');
const SRC = path.join(CACHE, 'src');
const IMG = path.join(CACHE, 'img');
const refresh = process.argv.includes('--refresh');
fs.mkdirSync(SRC, { recursive: true });
fs.mkdirSync(IMG, { recursive: true });

// --- configuration lue dans index.html (une seule source de vérité) -------------------------------
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const grab = (k) => (html.match(new RegExp(`${k}:\\s*"([^"]+)"`)) || [])[1];
const cfg = {
  whatsapp: grab('whatsapp'),
  siteUrl: grab('siteUrl'),
  firebase: { apiKey: grab('apiKey'), projectId: grab('projectId') },
};
if (!cfg.whatsapp || !cfg.firebase.apiKey || !cfg.firebase.projectId) throw new Error('Configuration introuvable dans index.html');
globalThis.window = { MSTUDIO: cfg };
const lib = await import('../../assets/js/lib.js');

// --- catalogue -------------------------------------------------------------------------------------
const docs = [];
let token;
do {
  const r = await fetch(lib.productsUrl(token));
  if (!r.ok) throw new Error(`Firestore HTTP ${r.status}`);
  const j = await r.json();
  docs.push(...(j.documents || []));
  token = j.nextPageToken;
} while (token);
const products = lib.sortProducts(docs.map((d) => lib.normalizeProduct(lib.fromFsDoc(d))), 'popularity');
console.log(`Catalogue : ${products.length} modèles`);

/** « Modèle de Soutenance de Mémoire – Présentation PowerPoint (11 slides) » → « Soutenance de Mémoire ». */
export function shortTitle(t) {
  let s = String(t || '').replace(/\([^)]*\)/g, ' ');
  s = s.split(/\s+[–—-]\s+/)[0];
  s = s.replace(/^Modèle de (Présentation )?/i, (m, p) => (p ? 'Présentation ' : ''));
  return s.replace(/\s+/g, ' ').trim();
}

// --- captures --------------------------------------------------------------------------------------
/** Téléchargement via curl (suit le proxy du système s'il y en a un, réessaie en cas d'erreur passagère de l'hébergeur d'images). */
function download(url, file) {
  execFileSync('curl', ['-fsSL', '--retry', '6', '--retry-delay', '3', '--retry-all-errors', '--max-time', '90', '-A', 'Mozilla/5.0 (compatible; M-Studio-video-builder)', '-o', file, url], { stdio: ['ignore', 'ignore', 'pipe'] });
}

function probe(file) {
  const out = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], { encoding: 'utf8' });
  const [w, h] = out.trim().split(',').map(Number);
  return { w, h };
}

async function prepare(p) {
  const url = lib.cleanUrl(p.image);
  const jpg = path.join(IMG, `${p.id}.jpg`);
  if (!url) return null;
  try {
    if (refresh || !fs.existsSync(jpg)) {
      const raw = path.join(SRC, p.id);
      if (refresh || !fs.existsSync(raw)) download(url, raw);
      execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', raw, '-frames:v', '1', '-vf', "scale='min(1400,iw)':-2:flags=lanczos", '-q:v', '3', jpg]);
    }
    return { img: `/tools/video/cache/img/${p.id}.jpg`, ...probe(jpg) };
  } catch (e) {
    console.warn(`  ! capture indisponible pour « ${p.title} » (${e.message})`);
    return null;
  }
}

const queue = [...products];
const result = new Map();
await Promise.all(
  Array.from({ length: 1 }, async () => {
    while (queue.length) {
      const p = queue.shift();
      result.set(p.id, await prepare(p));
    }
  }),
);

const phone = (n) => `+${n.slice(0, 3)} ${n.slice(3).replace(/(\d{2})(?=\d)/g, '$1 ')}`;
const data = {
  generatedAt: new Date().toISOString(),
  brand: { name: 'M-Studio', whatsapp: cfg.whatsapp, phone: phone(cfg.whatsapp), site: new URL(cfg.siteUrl).host },
  products: products.map((p) => {
    const im = result.get(p.id);
    return {
      id: p.id,
      title: p.title,
      short: shortTitle(p.title),
      category: p.category,
      format: p.format || '',
      price: p.price,
      promoPrice: lib.hasPromo(p) ? p.promoPrice : null,
      img: im ? im.img : null,
      w: im ? im.w : null,
      h: im ? im.h : null,
    };
  }),
};
fs.writeFileSync(path.join(CACHE, 'data.json'), JSON.stringify(data, null, 1));

const ok = data.products.filter((p) => p.img).length;
const byCat = {};
for (const p of data.products) byCat[p.category] = (byCat[p.category] || 0) + 1;
console.log(`Captures prêtes : ${ok}/${data.products.length}`, byCat);
if (ok < data.products.length) console.warn('⚠ Des captures manquent : les vidéos finales ne doivent pas être générées avant de les avoir toutes.');
