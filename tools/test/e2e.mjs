// Tests de bout en bout (navigateur réel) : node tools/test/e2e.mjs
// Le réseau est simulé : catalogue Firestore, images produits et SDK Firebase. Rien n'est écrit sur la vraie base.
// Données de test : tools/test/fixtures (copie du vrai catalogue, lecture seule). Variables facultatives : FIXTURES=<dossier>, SHOTS=<dossier de captures>.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { startServer } from './serve.mjs';
import { fromFsDoc, normalizeProduct, hasPromo, effPrice } from '../../assets/js/lib.js';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = process.env.SHOTS || path.join(ROOT, 'tools/.tmp-shots');
fs.mkdirSync(OUT, { recursive: true });
const FIX = process.env.FIXTURES || path.join(ROOT, 'tools/test/fixtures');

/** Fait défiler toute la page (les blocs « reveal » apparaissent au défilement) puis prend une capture pleine page. */
async function fullPageShot(page, file) {
  await page.evaluate(async () => {
    for (let y = 0; y < document.documentElement.scrollHeight; y += 500) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 50));
    }
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(OUT, file), fullPage: true });
}

/* ---------- données de test ---------- */
const fx = (f) => (FIX && fs.existsSync(path.join(FIX, f)) ? path.join(FIX, f) : null);
const restJson = fx('products.rest.json') ? JSON.parse(fs.readFileSync(fx('products.rest.json'), 'utf8')) : syntheticRest();
const sdkDocs = fx('products.sdk.json') ? JSON.parse(fs.readFileSync(fx('products.sdk.json'), 'utf8')) : null;
const PNG = fx('placeholder.png') ? fs.readFileSync(fx('placeholder.png')) : Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

function syntheticRest() {
  const mk = (id, title, category, price, promo, desc, extra = {}) => ({
    name: `projects/p/databases/(default)/documents/products/${id}`,
    fields: {
      title: { stringValue: title }, category: { stringValue: category }, price: { integerValue: String(price) },
      promoPrice: promo ? { integerValue: String(promo) } : { nullValue: null }, format: { stringValue: 'PPTX' },
      description: { stringValue: desc }, image: { stringValue: `https://i.postimg.cc/${id}/x.png` }, popularity: { integerValue: '50' },
      createdAt: { timestampValue: '2026-12-18T20:00:00Z' }, ...extra,
    },
  });
  const d = 'Intro du modèle.\n\nCe que vous recevez :\n• 11 slides\n• Fichier modifiable\n\nAvantages :\n✔ Gain de temps\n✔ 100 % modifiable';
  return { documents: [
    mk('a1', 'Soutenance de mémoire', 'PowerPoint', 50, 40, d), mk('a2', 'Budget Excel', 'Excel', 120, 100, d),
    mk('a3', 'CV moderne', 'Word', 23, null, d, { video: { stringValue: 'https://exemple.com/demo.mp4' } }), mk('a4', 'Pack pages de garde', 'Pages de garde', 70, null, d),
  ] };
}

const expected = restJson.documents.map(fromFsDoc).map(normalizeProduct);
const catCount = (c) => expected.filter((p) => p.category === c).length;
const promos = expected.filter(hasPromo);

/* ---------- Stub du SDK Firebase (aucune écriture réelle) ---------- */
const STUB = {
  app: 'export function initializeApp(c){return {c};}',
  fs: `const calls = (window.__fb = window.__fb || { adds: [], updates: [], deletes: [] });
export const getFirestore = (app) => ({ app });
export const collection = (db, name) => ({ name });
export const doc = (db, name, id) => ({ name, id });
export const serverTimestamp = () => ({ __ts: true });
export function onSnapshot(col, cb) { setTimeout(() => cb({ docs: (window.__fbDocs || []).map((d) => ({ id: d.id, data: () => { const { id, ...rest } = d; return rest; } })) }), 5); return () => {}; }
export async function addDoc(col, data) { calls.adds.push(data); return { id: 'new1' }; }
export async function updateDoc(ref, data) { calls.updates.push({ ref, data }); }
export async function deleteDoc(ref) { calls.deletes.push(ref); }`,
  auth: `let cur = null; const subs = [];
export const getAuth = () => ({ get currentUser() { return cur; } });
export function onAuthStateChanged(a, cb) { subs.push(cb); setTimeout(() => cb(cur), 0); return () => {}; }
export async function signInWithEmailAndPassword(a, email, pw) { if (pw !== 'ok') throw new Error('bad'); cur = { email }; subs.forEach((cb) => cb(cur)); }
export async function signOut() { cur = null; subs.forEach((cb) => cb(null)); }`,
};

/* ---------- utilitaires de test ---------- */
const results = [];
async function scenario(name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    results.push({ name, ok: true, ms: Date.now() - t0 });
    console.log(`  ✓ ${name}`);
  } catch (e) {
    results.push({ name, ok: false, err: e });
    console.log(`  ✗ ${name}\n      ${String(e.message).split('\n').slice(0, 6).join('\n      ')}`);
  }
}

async function newPage(browser, { mobile = false, mockCatalog = true, optimizeFail = false } = {}) {
  const ctx = await browser.newContext(
    mobile
      ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'fr-FR' }
      : { viewport: { width: 1280, height: 900 }, locale: 'fr-FR' },
  );
  const page = await ctx.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/Failed to load resource/.test(t)) return; // vidéos / images absentes en test : suivies séparément
    problems.push(`console.error: ${t}`);
  });
  const missing = [];
  page.on('response', (r) => { if (r.status() >= 400 && r.url().startsWith('http://localhost')) missing.push(`${r.status()} ${new URL(r.url()).pathname}`); });
  if (mockCatalog) {
    await page.route('https://firestore.googleapis.com/**', (r) => r.fulfill({ json: restJson, headers: { 'access-control-allow-origin': '*' } }));
  }
  await page.route('https://i.postimg.cc/**', (r) => r.fulfill({ body: PNG, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' } }));
  await page.route('**/_vercel/image**', (r) => (optimizeFail ? r.fulfill({ status: 404, body: 'no' }) : r.fulfill({ body: PNG, contentType: 'image/png' })));
  await page.route('https://www.gstatic.com/firebasejs/**', (r) => {
    const u = r.request().url();
    const body = u.includes('firebase-app') ? STUB.app : u.includes('firestore') ? STUB.fs : STUB.auth;
    r.fulfill({ body, contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' } });
  });
  await page.addInitScript((docs) => { window.__fbDocs = docs; }, sdkDocs || []);
  return { ctx, page, problems, missing };
}

const waHref = (page, sel) => page.$eval(sel, (a) => decodeURIComponent(a.getAttribute('href')));

/* ---------- scénarios ---------- */
const server = await startServer(ROOT, 4173);
const BASE = 'http://localhost:4173';
const browser = await chromium.launch();

console.log(`\nCatalogue de test : ${expected.length} modèles (${promos.length} en promo)\n`);

await scenario('Catalogue : cartes, compteurs, promotions, aucune erreur', async () => {
  const { ctx, page, problems } = await newPage(browser);
  await page.goto(BASE);
  await page.waitForSelector('#products-grid .product-card');
  assert.equal(await page.locator('#products-grid .product-card').count(), expected.length);
  for (const c of ['PowerPoint', 'Excel', 'Word', 'Pages de garde']) {
    assert.equal(await page.$eval(`[data-count="${c}"]`, (e) => e.textContent), String(catCount(c)), `compteur ${c}`);
  }
  assert.match(await page.textContent('#hero-count'), new RegExp(`^${expected.length} modèles? disponibles?`));
  assert.equal(await page.locator('#promo-grid .product-card').count(), promos.length);
  assert.equal(await page.isVisible('#promotions'), promos.length > 0);
  assert.equal(await page.isVisible('#nav-promos'), promos.length > 0);
  await page.screenshot({ path: path.join(OUT, 'desktop-top.png') });
  await page.locator('#catalogue').scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, 'desktop-catalogue.png') });
  await fullPageShot(page, 'desktop-full.png');
  assert.deepEqual(problems, []);
  await ctx.close();
});

await scenario('Filtres, recherche (sans accents) et tri', async () => {
  const { ctx, page } = await newPage(browser);
  await page.goto(BASE);
  await page.waitForSelector('#products-grid .product-card');
  await page.click('.cat-pill[data-cat="Excel"]');
  assert.equal(await page.locator('#products-grid .product-card').count(), catCount('Excel'));
  assert.match(await page.textContent('#result-count'), new RegExp(`^${catCount('Excel')} résultats?`));
  await page.click('.cat-pill[data-cat="Tous"]');
  await page.fill('#search-input', 'MEMOIRE'); // majuscules + sans accent
  const q = expected.filter((p) => /memoire/i.test(`${p.title} ${p.category} ${p.format} ${p.description}`.normalize('NFD').replace(/[\u0300-\u036f]/g, ''))).length;
  assert.equal(await page.locator('#products-grid .product-card').count(), q);
  await page.fill('#search-input', 'zzzzintrouvable');
  assert.equal(await page.locator('#products-grid .product-card').count(), 0);
  assert.ok(await page.isVisible('text=Le demander sur WhatsApp'));
  await page.fill('#search-input', '');
  await page.selectOption('#sort-select', 'price-asc');
  const first = await page.$eval('#products-grid .product-card:first-child', (el) => el.textContent);
  const min = Math.min(...expected.map(effPrice));
  assert.ok(first.includes(`${min.toLocaleString('fr-FR')} MRU`), `premier = prix mini (${min})`);
  await ctx.close();
});

await scenario('Fiche produit : description mise en forme, WhatsApp, Échap, bouton Retour', async () => {
  const { ctx, page } = await newPage(browser);
  await page.goto(BASE);
  await page.waitForSelector('#products-grid .product-card');
  const target = expected.find((p) => /\n/.test(p.description) && /[•✔]/.test(p.description)) || expected[0];
  await page.click(`#products-grid [data-action="open-product"][data-id="${target.id}"] >> nth=0`);
  await page.waitForSelector('#product-modal:not([hidden])');
  assert.equal(await page.textContent('#pm-title'), target.title);
  assert.ok((await page.locator('#pm-desc p').count()) >= 2, 'plusieurs paragraphes');
  assert.ok((await page.locator('#pm-desc li').count()) >= 1, 'liste à puces');
  assert.ok((await page.url()).includes(`#produit=${target.id}`), 'URL partageable');
  assert.ok((await waHref(page, '#pm-whatsapp')).includes(target.title), 'WhatsApp contient le titre');
  await page.screenshot({ path: path.join(OUT, 'desktop-product-modal.png') });
  await page.keyboard.press('Escape');
  await page.waitForSelector('#product-modal', { state: 'hidden' });
  assert.ok(!(await page.url()).includes('#produit='), 'URL nettoyée à la fermeture');
  // Bouton Retour du téléphone : ferme la fiche sans quitter le site
  await page.click(`#products-grid [data-action="open-product"][data-id="${target.id}"] >> nth=0`);
  await page.waitForSelector('#product-modal:not([hidden])');
  await page.goBack();
  await page.waitForSelector('#product-modal', { state: 'hidden' });
  assert.equal(new URL(page.url()).pathname, '/', 'toujours sur le site');
  await ctx.close();
});

await scenario('Panier : total avec promos, moyen de paiement dans WhatsApp (bug corrigé), quantités, vide', async () => {
  const { ctx, page } = await newPage(browser);
  await page.goto(BASE);
  await page.waitForSelector('#products-grid .product-card');
  await page.click('#products-grid [data-action="add-cart"] >> nth=0');
  await page.click('#products-grid [data-action="add-cart"] >> nth=0'); // même produit : quantité 2
  await page.click('#products-grid [data-action="add-cart"] >> nth=1');
  assert.equal(await page.textContent('#cart-count'), '3');
  assert.ok(await page.isVisible('#toast'), 'notification visible');
  await page.click('[data-action="open-cart"] >> nth=0');
  await page.waitForSelector('#cart-modal:not([hidden])');
  const shown = await page.$$eval('#products-grid .product-card:nth-child(-n+2) h3 button', (b) => b.map((x) => x.textContent));
  const prices = shown.map((t) => effPrice(expected.find((p) => p.title === t)));
  const total = prices[0] * 2 + prices[1];
  assert.equal(await page.textContent('#cart-total'), `${total.toLocaleString('fr-FR')} MRU`);
  await page.selectOption('#payment-method', 'Masrivi');
  let href = await waHref(page, '#cart-whatsapp-link');
  assert.ok(href.includes('Paiement : Masrivi'), `Masrivi dans le message : ${href.slice(-60)}`);
  await page.selectOption('#payment-method', 'Sedad');
  assert.ok((await waHref(page, '#cart-whatsapp-link')).includes('Paiement : Sedad'));
  assert.ok(href.includes(`Total : ${total.toLocaleString('fr-FR')} MRU`));
  await page.click('[data-action="qty"][data-d="-1"] >> nth=0');
  assert.equal(await page.textContent('#cart-count'), '2');
  await page.click('[data-action="remove"] >> nth=0');
  await page.click('[data-action="remove"] >> nth=0');
  assert.match(await page.textContent('#cart-items'), /panier est vide/);
  assert.ok((await waHref(page, '#cart-whatsapp-link')).includes('informations'), 'panier vide : message général');
  // Le panier survit au rechargement
  await page.keyboard.press('Escape');
  await page.click('#products-grid [data-action="add-cart"] >> nth=0');
  await page.reload();
  await page.waitForSelector('#products-grid .product-card');
  assert.equal(await page.textContent('#cart-count'), '1');
  await ctx.close();
});

await scenario('Liens directs : #produit=, #video=, #panier', async () => {
  const { ctx, page } = await newPage(browser);
  const id = expected[3].id;
  await page.goto(`${BASE}/#produit=${id}`);
  await page.waitForSelector('#product-modal:not([hidden])');
  assert.equal(await page.textContent('#pm-title'), expected[3].title);
  await page.goBack().catch(() => {});
  await page.goto(`${BASE}/#video=promo`);
  await page.waitForSelector('#video-modal:not([hidden])');
  assert.match(await page.$eval('#vm-player video', (v) => v.getAttribute('src')), /promo\.mp4/);
  await page.goto(`${BASE}/#panier`);
  await page.waitForSelector('#cart-modal:not([hidden])');
  await ctx.close();
});

await scenario('Produit avec vidéo : badge sur la carte + lecteur dans la fiche (fichier, YouTube)', async () => {
  const withVideo = JSON.parse(JSON.stringify(restJson));
  const [d0, d1] = withVideo.documents;
  d0.fields.video = { stringValue: '/assets/test/clip.mp4' };
  d1.fields.video = { stringValue: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' };
  const { ctx, page } = await newPage(browser);
  await page.route('https://firestore.googleapis.com/**', (r) => r.fulfill({ json: withVideo, headers: { 'access-control-allow-origin': '*' } }));
  await page.goto(BASE);
  await page.waitForSelector('#products-grid .product-card');
  const id0 = fromFsDoc(d0).id;
  const id1 = fromFsDoc(d1).id;
  assert.ok(await page.isVisible(`#products-grid .product-card:has([data-id="${id0}"]) >> text=Vidéo`), 'badge Vidéo');
  await page.click(`#products-grid [data-action="open-product"][data-id="${id0}"] >> nth=0`);
  assert.ok(await page.isVisible('#pm-media video'), 'lecteur vidéo');
  assert.ok((await page.locator('#pm-thumbs button').count()) >= 2, 'onglets Vidéo / Aperçu');
  await page.click('#pm-thumbs button >> nth=1');
  assert.ok(await page.isVisible('#pm-media img'), 'bascule vers l’aperçu image');
  await page.keyboard.press('Escape');
  await page.click(`#products-grid [data-action="open-product"][data-id="${id1}"] >> nth=0`);
  assert.match(await page.$eval('#pm-media iframe', (f) => f.src), /youtube-nocookie\.com\/embed\/dQw4w9WgXcQ/);
  await ctx.close();
});

await scenario('Galerie vidéo : ouverture, lecture réelle, partage, voir les modèles', async () => {
  const { ctx, page } = await newPage(browser);
  await page.goto(BASE);
  await page.waitForSelector('#products-grid .product-card');
  await page.click('.video-card[data-video-id="excel"]');
  await page.waitForSelector('#video-modal:not([hidden])');
  assert.equal(await page.textContent('#vm-title'), 'Modèles Excel');
  assert.ok(await page.isVisible('#vm-catalog'));
  const hasFile = fs.existsSync(path.join(ROOT, 'assets/video/excel.mp4'));
  if (hasFile) {
    await page.waitForFunction(() => { const v = document.querySelector('#vm-player video'); return v && v.readyState >= 2; }, null, { timeout: 15000 });
    const dur = await page.$eval('#vm-player video', (v) => v.duration);
    assert.ok(dur > 3, `durée vidéo ${dur}`);
    await page.screenshot({ path: path.join(OUT, 'desktop-video-modal.png') });
  }
  await page.click('#vm-catalog');
  await page.waitForSelector('#video-modal', { state: 'hidden' });
  assert.equal(await page.locator('#products-grid .product-card').count(), catCount('Excel'), 'filtre Excel appliqué');
  await ctx.close();
});

await scenario('Vidéo d’en-tête : démarre au défilement (si le fichier existe) et ne dépasse pas l’écran', async () => {
  const { ctx, page } = await newPage(browser);
  await page.goto(BASE);
  if (fs.existsSync(path.join(ROOT, 'assets/video/showreel.mp4'))) {
    await page.waitForFunction(() => { const v = document.querySelector('#hero-video'); return v && !v.paused && v.currentTime > 0.3; }, null, { timeout: 15000 });
    assert.equal(await page.getAttribute('#hero-play', 'data-playing'), 'true');
  }
  await ctx.close();
});

await scenario('Admin (SDK simulé) : connexion, ajout avec vidéo, modification, suppression', async () => {
  const { ctx, page } = await newPage(browser);
  await page.goto(BASE);
  await page.waitForSelector('#products-grid .product-card');
  assert.ok(!(await page.locator('header >> text=Admin').count()), 'plus de bouton Admin dans l’en-tête');
  await page.click('footer [data-action="open-admin"]');
  await page.waitForSelector('#admin-login-form:not([hidden])');
  await page.fill('#admin-email', 'a@b.c');
  await page.fill('#admin-password', 'mauvais');
  await page.click('#admin-login-form button');
  await page.waitForSelector('#admin-error:not(.hidden)');
  await page.fill('#admin-password', 'ok');
  await page.click('#admin-login-form button');
  await page.waitForSelector('#product-form:not([hidden])');
  assert.match(await page.textContent('#admin-status'), /Connecté : a@b\.c/);
  await page.waitForSelector('#admin-list > div');
  await page.fill('#p-title', 'Nouveau modèle');
  await page.fill('#p-price', '30');
  await page.fill('#p-promo', '40'); // invalide : promo > prix
  await page.fill('#p-desc', 'Texte');
  await page.fill('#p-video', 'https://youtu.be/dQw4w9WgXcQ');
  await page.click('#p-submit');
  assert.match(await page.textContent('#admin-error'), /prix promo/);
  await page.fill('#p-promo', '20');
  await page.click('#p-submit');
  await page.waitForFunction(() => window.__fb.adds.length === 1);
  const added = await page.evaluate(() => window.__fb.adds[0]);
  assert.equal(added.video, 'https://youtu.be/dQw4w9WgXcQ');
  assert.equal(added.popularity, 50);
  assert.equal(added.promoPrice, 20);
  assert.ok(added.createdAt && added.createdAt.__ts);
  await page.click('#admin-list [data-edit] >> nth=0');
  assert.equal(await page.inputValue('#p-submit').catch(() => ''), '');
  assert.equal(await page.textContent('#p-submit'), 'Mettre à jour');
  await page.fill('#p-title', 'Titre modifié');
  await page.click('#p-submit');
  await page.waitForFunction(() => window.__fb.updates.length === 1);
  assert.equal(await page.evaluate(() => window.__fb.updates[0].data.title), 'Titre modifié');
  page.once('dialog', (d) => d.accept());
  await page.click('#admin-list [data-del] >> nth=0');
  await page.waitForFunction(() => window.__fb.deletes.length === 1);
  await page.click('#admin-logout');
  await page.waitForSelector('#admin-login-form:not([hidden])');
  await ctx.close();
});

await scenario('Catalogue en panne : message clair, puis « Réessayer » fonctionne', async () => {
  const { ctx, page } = await newPage(browser, { mockCatalog: false });
  let fail = true;
  await page.route('https://firestore.googleapis.com/**', (r) => (fail ? r.abort() : r.fulfill({ json: restJson, headers: { 'access-control-allow-origin': '*' } })));
  await page.goto(BASE);
  await page.waitForSelector('[data-action="retry"]');
  assert.match(await page.textContent('#sync-status'), /indisponible/);
  fail = false;
  await page.click('[data-action="retry"]');
  await page.waitForSelector('#products-grid .product-card');
  assert.equal(await page.locator('#products-grid .product-card').count(), expected.length);
  await ctx.close();
});

await scenario('Images : optimiseur Vercel utilisé, repli sur l’original s’il échoue', async () => {
  let r = await newPage(browser);
  await r.page.goto(`${BASE}/?optimize=1`);
  await r.page.waitForSelector('#products-grid .product-card img');
  const src = await r.page.$eval('#products-grid .product-card img', (i) => i.getAttribute('src'));
  assert.match(src, /^\/_vercel\/image\?url=https%3A%2F%2Fi\.postimg\.cc%2F.+&w=720&q=75$/);
  assert.match(await r.page.$eval('#products-grid .product-card img', (i) => i.getAttribute('srcset')), /480w.*720w.*1080w/);
  await r.ctx.close();
  r = await newPage(browser, { optimizeFail: true });
  await r.page.goto(`${BASE}/?optimize=1`);
  await r.page.waitForSelector('#products-grid .product-card img');
  await r.page.waitForFunction(() => document.querySelector('#products-grid .product-card img').dataset.fb === 'original', null, { timeout: 8000 });
  assert.match(await r.page.$eval('#products-grid .product-card img', (i) => i.getAttribute('src')), /^https:\/\/i\.postimg\.cc\//);
  await r.ctx.close();
});

await scenario('Captures très larges : affichées en entier dans les cartes (pas rognées)', async () => {
  const { ctx, page, problems } = await newPage(browser);
  const WIDE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAPAAAABkCAIAAAA3wCqQAAAA1klEQVR42u3SAQ0AMAjAsHMhyEET8tEBaSUsi+x6cMWXAEODocHQYGgMDYYGQ4OhwdAYGgwNhgZDg6ExNBgaDA2GBkNjaDA0GBoMDYbG0GBoMDQYGgyNocHQYGgwNBgaQ4OhwdBgaAwNhgZDg6HB0BgaDA2GBkODoTE0GBoMDYYGQ2NoMDQYGgwNhsbQYGgwNBgaDI2hwdBgaDA0GBpDg6HB0GBoMDSGBkODocHQGBoMDYYGQ4OhMTQYGgwNhgZDY2gwNBgaDA2GxtBgaDA0GBoMjaFhjwE5cwGkLia02gAAAABJRU5ErkJggg==', 'base64'); // 240 × 100
  await page.route('https://i.postimg.cc/**', (r) => r.fulfill({ body: WIDE, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' } }));
  await page.goto(BASE);
  await page.waitForSelector('#products-grid .product-card img');
  await page.waitForFunction(() => [...document.querySelectorAll('#products-grid .product-card img')].filter((i) => i.complete && i.naturalWidth > 0).length >= 3);
  await page.waitForTimeout(300); // laisse passer l'événement « load » des dernières images
  const classes = await page.$$eval('#products-grid .product-card img', (list) => list.filter((i) => i.complete && i.naturalWidth > 0).map((i) => i.className)); // les images hors écran ne sont pas encore chargées (lazy)
  assert.ok(classes.length > 0 && classes.every((c) => c.includes('object-contain') && !c.includes('object-cover')), `images larges en object-contain : ${JSON.stringify(classes.slice(0, 4))}`);
  assert.deepEqual(problems, []);
  await ctx.close();
});

await scenario('Mobile 390×844 : pas de débordement horizontal, bouton WhatsApp, galerie qui défile', async () => {
  const { ctx, page, problems } = await newPage(browser, { mobile: true });
  await page.goto(BASE);
  await page.waitForSelector('#products-grid .product-card');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 1, `débordement horizontal de ${overflow}px`);
  assert.ok(!(await page.isVisible('#wa-float')), 'le bouton flottant est réservé au bureau (il masquait les boutons des cartes)');
  assert.ok((await page.locator('a[data-wa="general"]:visible').count()) > 0, 'un lien WhatsApp reste visible sur mobile');
  await page.screenshot({ path: path.join(OUT, 'mobile-top.png') });
  await page.locator('#videos').scrollIntoViewIfNeeded();
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.join(OUT, 'mobile-videos.png') });
  const scrollable = await page.$eval('#videos .snap-x', (el) => el.scrollWidth > el.clientWidth);
  assert.ok(scrollable, 'la galerie défile horizontalement');
  await page.locator('#catalogue').scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(OUT, 'mobile-catalogue.png') });
  await page.click('#products-grid [data-action="open-product"] >> nth=0');
  await page.waitForSelector('#product-modal:not([hidden])');
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, 'mobile-product-modal.png') });
  await page.keyboard.press('Escape');
  await fullPageShot(page, 'mobile-full.png');
  assert.deepEqual(problems, []);
  await ctx.close();
});

await browser.close();
server.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} scénarios réussis. Captures : ${OUT}\n`);
process.exit(failed.length ? 1 : 0);
