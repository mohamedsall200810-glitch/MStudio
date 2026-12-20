// Lancer : node --test tools/test/
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fromFsDoc, normalizeProduct, hasPromo, effPrice, promoPercent, sortProducts, parseVideo, formatDescription,
  summarize, cleanUrl, imgAttrs, cartMessage, productMessage, fmtMru, esc,
} from '../../assets/js/lib.js';

test('fromFsDoc convertit les types Firestore REST', () => {
  const p = fromFsDoc({
    name: 'projects/x/databases/(default)/documents/products/ABC123',
    fields: {
      title: { stringValue: 'CV' },
      price: { integerValue: '25' },
      promoPrice: { nullValue: null },
      ratio: { doubleValue: 1.5 },
      createdAt: { timestampValue: '2026-12-18T20:12:53.709Z' },
      previews: { arrayValue: { values: [{ stringValue: 'a' }, { stringValue: 'b' }] } },
      meta: { mapValue: { fields: { k: { booleanValue: true } } } },
    },
  });
  assert.equal(p.id, 'ABC123');
  assert.equal(p.price, 25);
  assert.equal(p.promoPrice, null);
  assert.equal(p.ratio, 1.5);
  assert.equal(p.createdAt.seconds, Math.floor(Date.parse('2026-12-18T20:12:53.709Z') / 1000));
  assert.deepEqual(p.previews, ['a', 'b']);
  assert.deepEqual(p.meta, { k: true });
});

test('normalizeProduct donne des valeurs sûres', () => {
  const p = normalizeProduct({ id: 7, title: null, price: '40', promoPrice: '' });
  assert.equal(p.id, '7');
  assert.equal(p.title, 'Modèle');
  assert.equal(p.price, 40);
  assert.equal(p.promoPrice, null);
  assert.equal(p.video, '');
  assert.deepEqual(p.previews, []);
});

test('promo : cohérence entre affichage et prix facturé', () => {
  assert.equal(hasPromo({ price: 25, promoPrice: 15 }), true);
  assert.equal(effPrice({ price: 25, promoPrice: 15 }), 15);
  assert.equal(promoPercent({ price: 25, promoPrice: 15 }), 40);
  // Promo saisie par erreur >= prix : ni badge, ni prix promo facturé
  assert.equal(hasPromo({ price: 25, promoPrice: 30 }), false);
  assert.equal(effPrice({ price: 25, promoPrice: 30 }), 25);
  assert.equal(effPrice({ price: 25, promoPrice: null }), 25);
});

test('sortProducts : recommandés = popularité puis nouveautés', () => {
  const a = { id: 'a', price: 10, popularity: 50, createdAt: { seconds: 100 } };
  const b = { id: 'b', price: 30, popularity: 50, createdAt: { seconds: 300 } };
  const c = { id: 'c', price: 20, popularity: 80, createdAt: { seconds: 200 } };
  const d = { id: 'd', price: 5, popularity: null, createdAt: { seconds: 400 } };
  assert.deepEqual(sortProducts([a, b, c, d], 'popularity').map((x) => x.id), ['c', 'd', 'b', 'a']);
  assert.deepEqual(sortProducts([a, b, c, d], 'newest').map((x) => x.id), ['d', 'b', 'c', 'a']);
  assert.deepEqual(sortProducts([a, b, c, d], 'price-asc').map((x) => x.id), ['d', 'a', 'c', 'b']);
  assert.deepEqual(sortProducts([a, b, c, d], 'price-desc').map((x) => x.id), ['b', 'c', 'a', 'd']);
});

test('parseVideo reconnaît les principaux services', () => {
  assert.equal(parseVideo(''), null);
  const yt = parseVideo('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3');
  assert.equal(yt.provider, 'youtube');
  assert.match(yt.src, /youtube-nocookie\.com\/embed\/dQw4w9WgXcQ/);
  assert.equal(parseVideo('https://youtu.be/dQw4w9WgXcQ').provider, 'youtube');
  assert.equal(parseVideo('https://www.youtube.com/shorts/dQw4w9WgXcQ').ratio, '9 / 16');
  assert.equal(parseVideo('https://drive.google.com/file/d/1AbC_dEf-123/view?usp=sharing').src, 'https://drive.google.com/file/d/1AbC_dEf-123/preview');
  assert.equal(parseVideo('https://vimeo.com/123456789').src, 'https://player.vimeo.com/video/123456789');
  assert.equal(parseVideo('https://www.tiktok.com/@user/video/7300000000000000000').provider, 'tiktok');
  assert.equal(parseVideo('https://www.facebook.com/watch/?v=123').provider, 'facebook');
  assert.deepEqual(parseVideo('https://exemple.com/videos/demo.mp4?x=1'), { kind: 'file', src: 'https://exemple.com/videos/demo.mp4?x=1', ratio: '16 / 9' });
  assert.equal(parseVideo('/assets/video/demo.webm').kind, 'file');
  assert.equal(parseVideo('https://www.instagram.com/reel/abc/').kind, 'link');
  assert.equal(parseVideo('pas une url'), null);
});

test('formatDescription : paragraphes, puces, numéros, titres — et échappe le HTML', () => {
  const html = formatDescription('Intro <b>x</b>\nsuite\n\nCe que vous recevez :\n• Un\n• Deux\n\nAvantages :\n✔ Gain de temps\n\n1. Page\n2. Sommaire');
  assert.match(html, /<p>Intro &lt;b&gt;x&lt;\/b&gt;<br>suite<\/p>/);
  assert.match(html, /<p class="desc-h">Ce que vous recevez :<\/p><ul><li>Un<\/li><li>Deux<\/li><\/ul>/);
  assert.match(html, /<li class="is-check">Gain de temps<\/li>/);
  assert.match(html, /<ol><li>Page<\/li><li>Sommaire<\/li><\/ol>/);
  assert.ok(!html.includes('<b>'));
});

test('summarize évite de répéter le titre', () => {
  const title = 'Modèle de Présentation Corporate - Business & Stratégie';
  const desc = 'Modèle de présentation Corporate — Business & Stratégie (15 slides PPTX)\n\nGagnez en crédibilité dès la première diapositive avec un deck pensé pour les décisions B2B.';
  assert.match(summarize(desc, title), /^Gagnez en crédibilité/);
  assert.equal(summarize('Court texte unique.', 'Autre titre'), 'Court texte unique.');
  assert.ok(summarize('x'.repeat(400), 't', 100).length <= 100);
});

test('images : Drive converti, postimg optimisé, autres hôtes inchangés', () => {
  assert.equal(cleanUrl('https://drive.google.com/file/d/AbC123/view?usp=sharing'), 'https://drive.google.com/uc?export=view&id=AbC123');
  assert.equal(cleanUrl('  https://exemple.com/a.png '), 'https://exemple.com/a.png');
  const a = imgAttrs('https://i.postimg.cc/abc/x.png', { sizes: '100vw' });
  assert.match(a.src, /^\/_vercel\/image\?url=https%3A%2F%2Fi\.postimg\.cc%2Fabc%2Fx\.png&w=720&q=75$/);
  assert.match(a.srcset, /w=480&q=75 480w, .*w=720&q=75 720w, .*w=1080&q=75 1080w/);
  assert.equal(a.original, 'https://i.postimg.cc/abc/x.png');
  const b = imgAttrs('https://autre.com/x.png');
  assert.equal(b.src, 'https://autre.com/x.png');
  assert.equal(b.srcset, '');
  assert.equal(imgAttrs('https://i.postimg.cc/abc/x.png', { optimize: false }).srcset, '');
  assert.equal(imgAttrs(''), null);
});

test('messages WhatsApp : le moyen de paiement choisi est bien inclus', () => {
  const lines = [{ title: 'CV', qty: 2, subtotal: 40 }, { title: 'Budget', qty: 1, subtotal: 100 }];
  const msg = cartMessage(lines, 140, 'Masrivi');
  assert.equal(msg, `Bonjour M-Studio, je souhaite commander :\n• CV × 2 (${fmtMru(40)})\n• Budget × 1 (${fmtMru(100)})\nTotal : ${fmtMru(140)}\nPaiement : Masrivi`);
  assert.match(productMessage({ title: 'CV', category: 'Word', price: 23 }), /^Bonjour M-Studio, je souhaite acheter : CV \(Word, 23 MRU\)\.$/);
  assert.equal(esc(`<a href="x">&'</a>`), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
});
