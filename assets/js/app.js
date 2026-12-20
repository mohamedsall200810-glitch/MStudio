/* M-Studio — interface de la boutique (catalogue, panier, vidéos). Aucune dépendance. */
import {
  CONFIG, PAYMENT_METHODS, esc, fmtMru, effPrice, hasPromo, promoPercent, imgAttrs, parseVideo, formatDescription,
  summarize, sortProducts, fromFsDoc, normalizeProduct, productsUrl, waUrl, productMessage, cartMessage, cleanUrl,
  driveId, GENERAL_MESSAGE,
} from './lib.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

const CART_KEY = 'mstudio_cart'; // même clé que l'ancien site : les paniers existants sont conservés
const PAY_KEY = 'mstudio_payment';
const CACHE_KEY = 'mstudio_products_v2';
const CACHE_MAX_AGE = 7 * 24 * 3600 * 1000;
// L'optimiseur d'images n'existe que sur Vercel (pas en local) ; ?optimize force son usage pour les tests.
const OPTIMIZE_IMAGES = !/^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$/.test(location.hostname) || new URLSearchParams(location.search).has('optimize');
const REDUCED_MOTION = matchMedia('(prefers-reduced-motion: reduce)').matches;
const CONN = navigator.connection || {};
const DATA_SAVER = Boolean(CONN.saveData) || /(^|-)2g$/.test(CONN.effectiveType || '');

const state = {
  products: [],
  loaded: false,
  failed: false,
  category: 'Tous',
  query: '',
  sort: 'popularity',
  cart: readCart(),
  currentProduct: null,
  currentVideo: null,
  pendingProduct: null,
};

/* ------------------------------------------------------------------ stockage */

function readCart() {
  try {
    const c = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
    return Array.isArray(c) ? c.filter((i) => i && i.id && i.qty > 0) : [];
  } catch {
    return [];
  }
}
function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* stockage plein ou désactivé : on continue sans */
  }
}
function readCache() {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
    return c && Array.isArray(c.items) && Date.now() - c.at < CACHE_MAX_AGE ? c.items : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ utilitaires */

const byId = (id) => state.products.find((p) => p.id === id);
const plural = (n, one, many) => (n > 1 ? many : one);
const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const shorten = (s, n = 42) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

let toastTimer;
function toast(msg, { cart = false } = {}) {
  const t = $('#toast');
  t.innerHTML = `${esc(msg)}${cart ? ' <button type="button" data-action="open-cart" class="underline ml-1.5 text-blue-700">Voir le panier</button>' : ''}`;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 3400);
}

async function share({ title, text, url }) {
  if (navigator.share) {
    try {
      await navigator.share({ title, text, url });
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
  }
  window.open(`https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`, '_blank', 'noopener');
}

/* ------------------------------------------------------------------ rendu : produits */

const CARD_SIZES = '(min-width:1024px) 360px, (min-width:640px) 46vw, 80vw';

function imgTag(rawUrl, { alt = '', sizes = CARD_SIZES, base = 1, cls = 'absolute inset-0 w-full h-full object-cover object-top', lazy = true } = {}) {
  const a = imgAttrs(rawUrl, { sizes, optimize: OPTIMIZE_IMAGES, base });
  if (!a) return '';
  return `<img src="${esc(a.src)}"${a.srcset ? ` srcset="${esc(a.srcset)}" sizes="${esc(a.sizes)}"` : ''} data-original="${esc(a.original)}" alt="${esc(alt)}" ${lazy ? 'loading="lazy"' : ''} decoding="async" class="${cls}" />`;
}

const priceBlock = (p) =>
  hasPromo(p)
    ? `<div class="text-[11px] line-through text-slate-400">${fmtMru(p.price)}</div><div class="font-extrabold text-blue-400 text-sm">${fmtMru(p.promoPrice)}</div>`
    : `<div class="font-extrabold text-white text-sm">${fmtMru(p.price)}</div>`;

function renderCard(p, { strip = false } = {}) {
  const id = esc(p.id);
  const v = parseVideo(p.video);
  const wrap = strip ? 'shrink-0 snap-start w-[78vw] max-w-[340px] sm:w-auto sm:max-w-none' : '';
  return `<article class="product-card glass-card rounded-2xl overflow-hidden flex flex-col ${wrap}">
    <button type="button" data-action="open-product" data-id="${id}" class="relative block w-full aspect-[16/10] bg-[#060913] overflow-hidden border-b border-white/10 text-left" aria-label="Voir le modèle : ${esc(p.title)}">
      <span class="absolute inset-0 flex items-center justify-center px-4 text-center text-slate-500 text-xs font-medium">${esc(p.category)}</span>
      ${imgTag(p.image, { alt: p.title })}
      <span class="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-md bg-[#060913]/85 border border-white/10 text-[10px] font-semibold text-slate-200">${esc(p.format || p.category)}</span>
      ${hasPromo(p) ? `<span class="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-md bg-[#2563EB] text-[10px] font-bold text-white">-${promoPercent(p)}%</span>` : ''}
      ${v ? '<span class="absolute bottom-2.5 left-2.5 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/70 backdrop-blur text-[10px] font-semibold text-white"><svg class="w-3 h-3" fill="currentColor" aria-hidden="true"><use href="#i-play"/></svg>Vidéo</span>' : ''}
    </button>
    <div class="p-4 flex-1 flex flex-col">
      <div class="text-[11px] text-blue-300 font-medium">${esc(p.category)}</div>
      <h3 class="mt-0.5"><button type="button" data-action="open-product" data-id="${id}" class="text-left font-bold text-white text-base leading-snug hover:text-blue-300 transition line-clamp-2">${esc(p.title)}</button></h3>
      <p class="text-xs text-slate-400 line-clamp-2 mt-1">${esc(summarize(p.description, p.title))}</p>
      <div class="mt-auto pt-4 flex items-center justify-between gap-2">
        <div class="leading-tight">${priceBlock(p)}</div>
        <div class="flex gap-1.5">
          <button type="button" data-action="add-cart" data-id="${id}" class="btn btn-ghost btn-sm" aria-label="Ajouter au panier : ${esc(p.title)}">Panier</button>
          <a href="${esc(waUrl(productMessage(p)))}" target="_blank" rel="noopener" class="btn btn-wa btn-sm" aria-label="Acheter sur WhatsApp : ${esc(p.title)}">WhatsApp</a>
        </div>
      </div>
    </div>
  </article>`;
}

const skeletonCard = () => `<div class="rounded-2xl glass-static overflow-hidden" aria-hidden="true">
  <div class="aspect-[16/10] skeleton"></div>
  <div class="p-4 space-y-2.5"><div class="h-3 w-16 rounded skeleton"></div><div class="h-4 w-4/5 rounded skeleton"></div><div class="h-3 w-full rounded skeleton"></div><div class="h-3 w-2/3 rounded skeleton"></div>
  <div class="pt-3 flex justify-between"><div class="h-5 w-20 rounded skeleton"></div><div class="h-8 w-28 rounded-xl skeleton"></div></div></div></div>`;

function filtered() {
  const q = fold(state.query).trim();
  const list = state.products.filter(
    (p) =>
      (state.category === 'Tous' || p.category === state.category) &&
      (!q || fold(`${p.title} ${p.category} ${p.format} ${p.description}`).includes(q)),
  );
  return sortProducts(list, state.sort);
}

function renderCatalog() {
  const grid = $('#products-grid');
  const status = $('#sync-status');
  const count = $('#result-count');

  if (!state.loaded) {
    if (state.failed) {
      status.textContent = 'Catalogue indisponible';
      count.textContent = '';
      grid.innerHTML = `<div class="col-span-full rounded-2xl glass-static p-8 text-center space-y-4">
        <p class="text-sm text-slate-300">Impossible de charger le catalogue pour le moment. Vérifiez votre connexion puis réessayez.</p>
        <div class="flex flex-wrap justify-center gap-2.5">
          <button type="button" data-action="retry" class="btn btn-primary btn-sm">Réessayer</button>
          <a href="${esc(waUrl(GENERAL_MESSAGE))}" target="_blank" rel="noopener" class="btn btn-wa btn-sm">Commander sur WhatsApp</a>
        </div></div>`;
    } else {
      status.textContent = 'Chargement du catalogue…';
      count.textContent = '';
      grid.innerHTML = Array.from({ length: 6 }, skeletonCard).join('');
    }
    return;
  }

  const n = state.products.length;
  status.textContent = `${n} ${plural(n, 'modèle disponible', 'modèles disponibles')}`;
  const list = filtered();
  count.textContent = `${list.length} ${plural(list.length, 'résultat', 'résultats')}`;
  grid.innerHTML = list.length
    ? list.map((p) => renderCard(p)).join('')
    : `<div class="col-span-full rounded-2xl glass-static p-8 text-center space-y-3">
        <p class="text-sm text-slate-300">Aucun modèle ne correspond à votre recherche.</p>
        <a href="${esc(waUrl(`Bonjour M-Studio, je cherche un modèle${state.query ? ` : ${state.query}` : ''}.`))}" target="_blank" rel="noopener" class="btn btn-wa btn-sm">Le demander sur WhatsApp</a>
      </div>`;
}

function renderPromos() {
  const promos = state.products.filter(hasPromo).sort((a, b) => promoPercent(b) - promoPercent(a));
  $('#promotions').hidden = promos.length === 0;
  $('#nav-promos').hidden = promos.length === 0;
  $('#promo-grid').innerHTML = promos.map((p) => renderCard(p, { strip: true })).join('');
}

function renderCounts() {
  $$('[data-count]').forEach((el) => {
    el.textContent = state.loaded ? state.products.filter((p) => p.category === el.dataset.count).length : '–';
  });
  const n = state.products.length;
  $('#hero-count').textContent = state.loaded && n ? `${n} ${plural(n, 'modèle disponible', 'modèles disponibles')} · PowerPoint, Excel, Word et pages de garde` : '';
}

function renderAll() {
  renderCounts();
  renderPromos();
  renderCatalog();
  updateCartUI();
}

function selectCategory(cat, { scroll = false } = {}) {
  state.category = cat;
  $$('.cat-pill').forEach((b) => b.classList.toggle('pill-active', b.dataset.cat === cat));
  $$('.cat-card').forEach((c) => c.classList.toggle('cat-active', c.dataset.cat === cat));
  renderCatalog();
  if (scroll) $('#catalogue').scrollIntoView({ behavior: REDUCED_MOTION ? 'auto' : 'smooth', block: 'start' });
}

/* ------------------------------------------------------------------ chargement des produits */

async function fetchJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

async function fetchAllProducts() {
  const early = window.MSTUDIO && window.MSTUDIO.productsRequest;
  if (window.MSTUDIO) window.MSTUDIO.productsRequest = null; // une réponse en échec ne doit pas être réutilisée au « Réessayer »
  const first = await (early || fetchJson(productsUrl()));
  let docs = first.documents || [];
  let token = first.nextPageToken;
  while (token) {
    const next = await fetchJson(productsUrl(token));
    docs = docs.concat(next.documents || []);
    token = next.nextPageToken;
  }
  return docs.map(fromFsDoc);
}

function pruneCart() {
  const before = state.cart.length;
  state.cart = state.cart.filter((i) => byId(i.id));
  if (state.cart.length !== before) writeJson(CART_KEY, state.cart);
}

function setProducts(list, { fromCache = false } = {}) {
  state.products = list.map(normalizeProduct);
  state.loaded = true;
  state.failed = false;
  if (!fromCache) pruneCart();
  renderAll();
  if (state.currentProduct && $('#product-modal') && !$('#product-modal').hidden) {
    const fresh = byId(state.currentProduct.id);
    if (fresh) state.currentProduct = fresh;
  }
  if (state.pendingProduct && byId(state.pendingProduct)) {
    const id = state.pendingProduct;
    state.pendingProduct = null;
    openProduct(id, { push: true });
  }
}

async function loadProducts() {
  state.failed = false;
  if (!state.loaded) renderCatalog();
  const cached = readCache();
  if (cached && !state.loaded) setProducts(cached, { fromCache: true });
  try {
    const list = await fetchAllProducts();
    setProducts(list);
    writeJson(CACHE_KEY, { at: Date.now(), items: list });
  } catch {
    if (state.loaded) {
      $('#sync-status').textContent = 'Hors ligne : dernière version du catalogue affichée.';
    } else {
      state.failed = true;
      renderCatalog();
    }
  }
}

/* ------------------------------------------------------------------ panier */

const cartCount = () => state.cart.reduce((s, i) => s + i.qty, 0);

function saveCart() {
  writeJson(CART_KEY, state.cart);
  updateCartUI();
}

function updateCartUI() {
  $('#cart-count').textContent = cartCount();
  if (!$('#cart-modal').hidden) renderCart();
}

function addToCart(id, { silent = false } = {}) {
  const p = byId(id);
  if (!p) return;
  const found = state.cart.find((i) => i.id === id);
  if (found) found.qty += 1;
  else state.cart.push({ id, qty: 1 });
  saveCart();
  if (!silent) toast(`« ${shorten(p.title)} » ajouté au panier`, { cart: true });
}

function updateQty(id, d) {
  state.cart = state.cart.map((i) => (i.id === id ? { ...i, qty: i.qty + d } : i)).filter((i) => i.qty > 0);
  saveCart();
}

function removeFromCart(id) {
  state.cart = state.cart.filter((i) => i.id !== id);
  saveCart();
}

function renderCart() {
  const items = state.cart.map((i) => ({ i, p: byId(i.id) })).filter((x) => x.p);
  const lines = [];
  let total = 0;
  $('#cart-items').innerHTML = items.length
    ? items
        .map(({ i, p }) => {
          const sub = effPrice(p) * i.qty;
          total += sub;
          lines.push({ title: p.title, qty: i.qty, subtotal: sub });
          const id = esc(p.id);
          return `<div class="flex justify-between items-center gap-3 bg-[#060913] p-3 rounded-xl border border-white/10">
            <div class="min-w-0"><div class="font-semibold text-white text-[13px] leading-snug line-clamp-2">${esc(p.title)}</div><div class="text-slate-400 mt-0.5">${fmtMru(sub)}</div></div>
            <div class="flex items-center gap-1.5 shrink-0">
              <button type="button" data-action="qty" data-id="${id}" data-d="-1" class="w-8 h-8 border border-white/15 rounded-lg hover:bg-white/10" aria-label="Retirer une unité">−</button>
              <span class="w-5 text-center font-semibold text-white" aria-live="polite">${i.qty}</span>
              <button type="button" data-action="qty" data-id="${id}" data-d="1" class="w-8 h-8 border border-white/15 rounded-lg hover:bg-white/10" aria-label="Ajouter une unité">+</button>
              <button type="button" data-action="remove" data-id="${id}" class="w-8 h-8 rounded-lg text-slate-400 hover:text-red-300 hover:bg-white/5" aria-label="Supprimer du panier"><svg class="w-4 h-4 mx-auto" aria-hidden="true"><use href="#i-close"/></svg></button>
            </div></div>`;
        })
        .join('')
    : '<p class="text-slate-400 text-sm py-8 text-center">Votre panier est vide. Choisissez un modèle dans le catalogue.</p>';

  $('#cart-total').textContent = fmtMru(total);
  const link = $('#cart-whatsapp-link');
  const label = $('#cart-whatsapp-label');
  if (items.length) {
    link.href = waUrl(cartMessage(lines, total, $('#payment-method').value));
    label.textContent = 'Acheter via WhatsApp';
  } else {
    link.href = waUrl(GENERAL_MESSAGE);
    label.textContent = 'Poser une question sur WhatsApp';
  }
}

function openCart({ push = true } = {}) {
  renderCart();
  openModal('cart', 'panier', { push });
}

/* ------------------------------------------------------------------ fenêtres modales + bouton « Retour » du téléphone */

let active = null; // { name, opener }
let afterClose = null;

function openModal(name, hash, { push = true } = {}) {
  const el = $(`#${name}-modal`);
  if (!el) return;
  if (active && active.name !== name) {
    $(`#${active.name}-modal`).hidden = true;
    teardown(active.name);
  }
  const reopen = Boolean(active);
  active = { name, opener: reopen ? active.opener : document.activeElement };
  el.hidden = false;
  document.documentElement.classList.add('modal-open');
  const url = hash ? `#${hash}` : location.pathname + location.search;
  try {
    if (!reopen && push) history.pushState({ ms: name }, '', url);
    else history.replaceState({ ms: name }, '', url);
  } catch {
    /* navigation indisponible : la modale fonctionne quand même */
  }
  requestAnimationFrame(() => {
    const target = el.querySelector('[data-autofocus]') || el.querySelector('.modal-close');
    if (target) target.focus({ preventScroll: true });
  });
}

function teardown(name) {
  if (name === 'video') $('#vm-player').innerHTML = '';
  if (name === 'product') $('#pm-media').innerHTML = '';
}

function finishClose() {
  if (!active) return;
  const { name, opener } = active;
  active = null;
  $(`#${name}-modal`).hidden = true;
  teardown(name);
  document.documentElement.classList.remove('modal-open');
  if (opener && opener.focus && document.contains(opener)) opener.focus({ preventScroll: true });
  const cb = afterClose;
  afterClose = null;
  if (cb) cb();
}

function closeModal(cb) {
  if (!active) return;
  afterClose = typeof cb === 'function' ? cb : null;
  if (history.state && history.state.ms) history.back();
  else finishClose();
}

window.addEventListener('popstate', (e) => {
  if (active && !(e.state && e.state.ms)) finishClose(); // bouton « Retour » : on ferme la fenêtre
  if (!active) handleHash({ push: false }); // « Avancer » ou lien modifié à la main : on ouvre la fenêtre demandée
});

document.addEventListener('keydown', (e) => {
  if (!active) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    closeModal();
    return;
  }
  if (e.key !== 'Tab') return;
  const root = $(`#${active.name}-modal`);
  const focusable = $$('a[href], button:not([disabled]), input:not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])', root).filter(
    (n) => !n.closest('[hidden]') && n.getClientRects().length,
  );
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
});

/* ------------------------------------------------------------------ fiche produit */

let media = [];

function openProduct(id, { push = true } = {}) {
  const p = byId(id);
  if (!p) {
    state.pendingProduct = id; // lien direct ouvert avant la fin du chargement du catalogue
    return;
  }
  state.currentProduct = p;
  $('#pm-cat').textContent = p.category;
  $('#pm-format').textContent = p.format || 'Modifiable';
  $('#pm-title').textContent = p.title;
  $('#pm-desc').innerHTML = formatDescription(p.description);
  $('#pm-price').innerHTML = hasPromo(p)
    ? `<div class="text-xs line-through text-slate-400">${fmtMru(p.price)}</div><div class="text-xl font-extrabold text-blue-400">${fmtMru(p.promoPrice)}</div>`
    : `<div class="text-xl font-extrabold text-white">${fmtMru(p.price)}</div>`;
  $('#pm-add-cart').dataset.id = p.id;
  $('#pm-whatsapp').href = waUrl(productMessage(p));

  media = [];
  const v = parseVideo(p.video);
  if (v) media.push({ type: 'video', v, label: 'Vidéo' });
  [...new Set([p.image, ...p.previews].map(cleanUrl).filter(Boolean))].forEach((src, i) => media.push({ type: 'image', src, label: i === 0 ? 'Aperçu' : `Aperçu ${i + 1}` }));
  showMedia(0);
  renderRelated(p);

  openModal('product', `produit=${encodeURIComponent(p.id)}`, { push });
  $('#product-modal .overflow-y-auto').scrollTop = 0;
}

function showMedia(i) {
  const p = state.currentProduct;
  const m = media[i];
  const box = $('#pm-media');
  if (!m) {
    box.innerHTML = `<div class="p-10 text-center text-xs text-slate-400">Aperçu ${esc(p.category)}</div>`;
  } else if (m.type === 'image') {
    box.innerHTML = imgTag(m.src, { alt: p.title, sizes: '(min-width:640px) 640px, 100vw', base: 2, cls: 'w-full max-h-[55vh] object-contain bg-[#060913]', lazy: false });
  } else if (m.v.kind === 'file') {
    const pa = imgAttrs(p.image, { optimize: OPTIMIZE_IMAGES, base: 2 });
    const poster = pa ? ` poster="${esc(pa.src)}"` : '';
    box.innerHTML = `<video controls playsinline preload="metadata"${poster} class="w-full max-h-[60vh] bg-black"><source src="${esc(m.v.src)}" /></video>`;
  } else if (m.v.kind === 'iframe') {
    const vertical = m.v.ratio === '9 / 16';
    box.innerHTML = `<div class="relative bg-black mx-auto" style="aspect-ratio:${m.v.ratio};${vertical ? 'height:min(60vh,560px)' : 'width:100%;max-height:60vh'}">
      <iframe src="${esc(m.v.src)}" title="Vidéo : ${esc(p.title)}" loading="lazy" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin" class="absolute inset-0 w-full h-full border-0"></iframe></div>`;
  } else {
    box.innerHTML = `<a href="${esc(m.v.src)}" target="_blank" rel="noopener" class="flex items-center justify-center gap-2 p-10 text-sm font-semibold text-blue-300 hover:text-white"><svg class="w-5 h-5" fill="currentColor" aria-hidden="true"><use href="#i-play"/></svg>Voir la vidéo</a>`;
  }
  const thumbs = $('#pm-thumbs');
  thumbs.hidden = media.length < 2;
  thumbs.innerHTML = media.length < 2 ? '' : media
    .map((x, k) => `<button type="button" data-action="gallery" data-i="${k}" aria-pressed="${k === i}" class="btn btn-sm shrink-0 ${k === i ? 'btn-primary' : 'btn-ghost'}">${x.type === 'video' ? '<svg class="w-3.5 h-3.5" fill="currentColor" aria-hidden="true"><use href="#i-play"/></svg>' : ''}${esc(x.label)}</button>`)
    .join('');
}

function renderRelated(p) {
  const rel = sortProducts(state.products.filter((x) => x.id !== p.id && x.category === p.category), 'popularity').slice(0, 3);
  $('#pm-related').hidden = rel.length === 0;
  $('#pm-related-list').innerHTML = rel
    .map(
      (r) => `<button type="button" data-action="related" data-id="${esc(r.id)}" class="text-left rounded-xl overflow-hidden border border-white/10 bg-[#060913] hover:border-blue-400/60 transition">
        <span class="block relative aspect-[16/10] bg-[#0b1020]">${imgTag(r.image, { alt: r.title, sizes: '160px', base: 0 })}</span>
        <span class="block p-2"><span class="block text-[11px] font-semibold text-white line-clamp-2 leading-snug">${esc(r.title)}</span><span class="block text-[11px] text-blue-300 mt-0.5">${fmtMru(effPrice(r))}</span></span></button>`,
    )
    .join('');
}

/* ------------------------------------------------------------------ vidéos */

function openVideo(ds, { push = true } = {}) {
  const info = {
    id: ds.videoId || '',
    src: ds.videoSrc,
    poster: ds.videoPoster || '',
    title: ds.videoTitle || 'Vidéo M-Studio',
    ratio: ds.videoRatio || '9 / 16',
    category: ds.videoCategory || '',
  };
  state.currentVideo = info;
  const vertical = info.ratio === '9 / 16';
  const panel = $('#vm-panel');
  panel.classList.toggle('sm:max-w-sm', vertical);
  panel.classList.toggle('sm:max-w-3xl', !vertical);
  $('#vm-title').textContent = info.title;
  $('#vm-player').innerHTML = `<video src="${esc(info.src)}" poster="${esc(info.poster)}" controls autoplay playsinline preload="auto" class="block mx-auto bg-black ${vertical ? 'max-h-[68vh]' : 'w-full max-h-[70vh]'}" style="aspect-ratio:${info.ratio}"></video>`;
  $('#vm-whatsapp').href = waUrl(
    info.category
      ? `Bonjour M-Studio, j’ai vu votre vidéo « ${info.title} » et je suis intéressé(e) par vos modèles ${info.category}.`
      : 'Bonjour M-Studio, j’ai vu votre vidéo et je souhaite commander un modèle.',
  );
  const cat = $('#vm-catalog');
  cat.hidden = !info.category;
  cat.textContent = info.category ? `Voir les modèles ${info.category}` : '';
  openModal('video', info.id ? `video=${encodeURIComponent(info.id)}` : null, { push });
  const player = $('#vm-player video');
  if (player) player.play().catch(() => {});
}

function setupHeroVideo() {
  const v = $('#hero-video');
  const btn = $('#hero-play');
  if (!v || !btn) return;
  v.muted = true;
  v.addEventListener('playing', () => (btn.dataset.playing = 'true'));
  v.addEventListener('pause', () => (btn.dataset.playing = 'false'));
  if (REDUCED_MOTION || DATA_SAVER || !('IntersectionObserver' in window)) return; // l'image reste affichée avec le bouton lecture
  new IntersectionObserver(
    ([entry]) => {
      if (entry.isIntersecting) v.play().catch(() => {});
      else v.pause();
    },
    { threshold: 0.35 },
  ).observe(v);
}

function setupGalleryPreview() {
  if (DATA_SAVER || !matchMedia('(hover: hover) and (pointer: fine)').matches) return;
  $$('.video-card').forEach((card) => {
    let vid = null;
    card.addEventListener('mouseenter', () => {
      if (!vid) {
        vid = document.createElement('video');
        vid.src = card.dataset.videoSrc;
        vid.muted = true;
        vid.loop = true;
        vid.playsInline = true;
        vid.preload = 'auto';
        vid.setAttribute('aria-hidden', 'true');
        vid.className = 'absolute inset-0 w-full h-full object-cover opacity-0 transition-opacity duration-300';
        vid.addEventListener('playing', () => vid.classList.remove('opacity-0'));
        card.insertBefore(vid, card.children[1]);
      }
      vid.play().catch(() => {});
    });
    card.addEventListener('mouseleave', () => {
      if (!vid) return;
      vid.pause();
      vid.currentTime = 0;
      vid.classList.add('opacity-0');
    });
  });
}

/* ------------------------------------------------------------------ admin (chargé seulement à la demande) */

async function openAdmin({ push = true } = {}) {
  openModal('admin', 'admin', { push });
  $('#admin-status').textContent = 'Chargement…';
  try {
    const mod = await import('./admin.js');
    await mod.initAdmin({ getProducts: () => state.products, setProducts: (l) => setProducts(l), toast });
  } catch {
    $('#admin-status').textContent = "Impossible de charger l'espace admin. Vérifiez votre connexion.";
  }
}

/* ------------------------------------------------------------------ liens directs (#produit=…, #video=…, #admin, #panier) */

function handleHash({ push = true } = {}) {
  let h = '';
  try {
    h = decodeURIComponent(location.hash.slice(1));
  } catch {
    return;
  }
  if (!/^(produit=|video=|admin$|panier$)/.test(h)) return; // simple ancre de page (#faq…) : le navigateur s'en occupe
  if (push) {
    try {
      history.replaceState(null, '', location.pathname + location.search); // l'entrée de base redevient propre
    } catch {
      /* ignoré */
    }
  }
  if (h.startsWith('produit=')) openProduct(h.slice(8), { push });
  else if (h.startsWith('video=')) {
    const el = $(`[data-video-id="${CSS.escape(h.slice(6))}"]`);
    if (el) openVideo(el.dataset, { push });
  } else if (h === 'admin') openAdmin({ push });
  else openCart({ push });
}

/* ------------------------------------------------------------------ événements */

document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-action]');
  if (!t) return;
  const d = t.dataset;
  switch (d.action) {
    case 'open-product': openProduct(d.id); break;
    case 'related': openProduct(d.id, { push: false }); break;
    case 'add-cart': addToCart(d.id); break;
    case 'add-cart-modal': addToCart(d.id, { silent: true }); closeModal(() => openCart()); break;
    case 'qty': updateQty(d.id, Number(d.d)); break;
    case 'remove': removeFromCart(d.id); break;
    case 'open-cart': if (active && active.name === 'cart') break; openCart({ push: !active }); break;
    case 'select-category': selectCategory(d.cat, { scroll: t.classList.contains('cat-card') }); break;
    case 'open-video': openVideo(d); break;
    case 'video-catalog': {
      const cat = state.currentVideo && state.currentVideo.category;
      closeModal(() => selectCategory(cat || 'Tous', { scroll: true }));
      break;
    }
    case 'gallery': showMedia(Number(d.i)); break;
    case 'share-product': {
      const p = state.currentProduct;
      if (p) share({ title: p.title, text: `Découvrez ce modèle sur M-Studio : ${p.title} (${fmtMru(effPrice(p))})`, url: `${CONFIG.siteUrl}/#produit=${encodeURIComponent(p.id)}` });
      break;
    }
    case 'share-video': {
      const v = state.currentVideo;
      if (v) share({ title: v.title, text: `Regardez cette vidéo M-Studio : ${v.title}`, url: `${CONFIG.siteUrl}/${v.id ? `#video=${encodeURIComponent(v.id)}` : ''}` });
      break;
    }
    case 'open-admin': openAdmin(); break;
    case 'close-modal': closeModal(); break;
    case 'retry': loadProducts(); break;
    default: break;
  }
});

$('#search-input').addEventListener('input', (e) => {
  state.query = e.target.value;
  renderCatalog();
});
$('#sort-select').addEventListener('change', (e) => {
  state.sort = e.target.value;
  renderCatalog();
});
$('#payment-method').addEventListener('change', (e) => {
  writeJson(PAY_KEY, e.target.value);
  renderCart(); // met à jour le lien WhatsApp avec le moyen de paiement choisi
});

// Les captures très larges (feuilles Excel, bannières) sont affichées en entier plutôt que rognées au milieu d'un mot.
document.addEventListener(
  'load',
  (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || !img.classList.contains('object-cover')) return;
    if (img.naturalHeight && img.naturalWidth / img.naturalHeight >= 1.7) {
      img.classList.remove('object-cover', 'object-top');
      img.classList.add('object-contain', 'object-center');
    }
  },
  true,
);

// Image qui ne charge pas : 1) image d'origine, 2) miniature Google Drive, 3) on garde le fond avec la catégorie.
document.addEventListener(
  'error',
  (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || !img.dataset.original) return;
    const original = img.dataset.original;
    if (!img.dataset.fb && img.getAttribute('src') !== original) {
      img.dataset.fb = 'original';
      img.removeAttribute('srcset');
      img.removeAttribute('sizes');
      img.src = original;
      return;
    }
    const id = driveId(original);
    if (id && img.dataset.fb !== 'drive') {
      img.dataset.fb = 'drive';
      img.removeAttribute('srcset');
      img.src = `https://drive.google.com/thumbnail?id=${id}&sz=w1000`;
      return;
    }
    img.style.visibility = 'hidden';
  },
  true,
);

function setupReveal() {
  const els = $$('.reveal');
  if (!('IntersectionObserver' in window) || REDUCED_MOTION) {
    els.forEach((el) => el.classList.add('in'));
    return;
  }
  const io = new IntersectionObserver(
    (entries) =>
      entries.forEach((en) => {
        if (en.isIntersecting) {
          en.target.classList.add('in');
          io.unobserve(en.target);
        }
      }),
    { rootMargin: '0px 0px -6% 0px', threshold: 0.04 },
  );
  els.forEach((el) => io.observe(el));
}

/* ------------------------------------------------------------------ démarrage */

function init() {
  $$('[data-wa]').forEach((a) => {
    a.href = waUrl(GENERAL_MESSAGE);
  });
  const saved = (() => {
    try {
      return JSON.parse(localStorage.getItem(PAY_KEY) || 'null');
    } catch {
      return null;
    }
  })();
  if (PAYMENT_METHODS.includes(saved)) $('#payment-method').value = saved;
  $('#year').textContent = new Date().getFullYear();
  setupReveal();
  setupHeroVideo();
  setupGalleryPreview();
  renderAll();
  loadProducts();
  handleHash({ push: true });
}

init();
