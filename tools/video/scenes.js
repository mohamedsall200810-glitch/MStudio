/* Scènes vidéo M-Studio. Toutes les mesures sont en « rem » (1 rem = 1 % de la largeur) : la mise en page est identique
   quelle que soit la taille de rendu. Les données (titres, prix, captures) viennent du catalogue réel (cache/data.json). */
import {
  an, el, background, scene, reveal, rise, brand, logoMark, priceTag, slideCard, fitBox, ratioOf, hasPromo, waIcon, checkIcon, cue, music, say,
} from './engine.js';
import { ouguiyas, phoneWords } from './words.js';

/* ------------------------------------------------------------------ données */

const fmt = (n) => `${Number(n).toLocaleString('fr-FR').replace(/[\u202f\u00a0]/g, ' ')} MRU`;
const eff = (p) => (hasPromo(p) ? p.promoPrice : p.price);

function pick(data, category, keywords, n) {
  const list = data.products.filter((p) => p.category === category);
  const out = [];
  for (const k of keywords) {
    const has = (p) => p.title.toLowerCase().includes(k.toLowerCase()) && !out.includes(p);
    const f = list.find(has) || data.products.find(has); // un modèle mal classé dans le catalogue peut quand même être mis en avant
    if (f) out.push(f);
  }
  for (const p of list) if (out.length < n && !out.includes(p)) out.push(p);
  return out.slice(0, n);
}

const minPrice = (data, category, shown = []) => Math.min(...data.products.filter((p) => p.category === category).concat(shown).map(eff));

/** Sélections « vitrine » : mots-clés pour viser les modèles les plus parlants, avec repli automatique. */
const FEATURED = {
  PowerPoint: ['Soutenance', 'Corporate', 'Company Profile'],
  Excel: ['Budget', 'Journal', 'Bienvenue'],
  Word: ['Pack de 5 CV', 'Pack de 2 CV', 'CV Professionnel'],
  'Pages de garde': ['Pack de 5 Pages', 'Premium', 'Pack de 2 Pages'],
};

/* `head` / `hook` : textes à l'écran (les *astérisques* colorent les mots) ; `said` : phrase de la voix off pour la catégorie (showreel).
   La voix lit à peu près le texte affiché : on privilégie les formulations qu'elle prononce de façon fiable. */
const CAT = {
  PowerPoint: { label: 'PowerPoint', head: 'Des présentations *qui convainquent*', sub: 'Pitchs, soutenances et rapports visuels', hook: 'Un exposé à *préparer* ?', said: 'Des présentations qui convainquent.' },
  Excel: { label: 'Excel', head: 'Des chiffres *enfin clairs*', sub: 'Budgets, comptabilité et tableaux de bord', hook: 'Un budget à *suivre* ?', said: 'Des chiffres enfin clairs.' },
  Word: { label: 'Word', head: 'CV et documents *soignés*', sub: 'CV modernes, lettres et rapports de stage', hook: 'Votre CV à *moderniser* ?', said: 'Des CV et des documents soignés.' },
  'Pages de garde': { label: 'Pages de garde', head: 'Une page de garde *impeccable*', sub: 'Mémoires, TFE et exposés universitaires', hook: 'Un mémoire à *rendre* ?', said: 'Une page de garde impeccable.' },
};

/* Voix off : comment la voix nomme chaque modèle (écrit comme il se prononce : pas de sigle ni de nom anglais difficile). Le prix dit
   est le prix réellement payé (promotion comprise). */
const SAID = [
  [/soutenance/i, 'Votre soutenance'],
  [/corporate/i, 'Une présentation corporate'],
  [/company profile/i, 'Un profil d’entreprise'],
  [/budget/i, 'Un budget de construction'],
  [/journal/i, 'Un journal des devoirs'],
  [/bienvenue/i, 'Un tutoriel Excel'],
  [/pack de 5 cv/i, 'Un pack de cinq CV'],
  [/pack de 2 cv/i, 'Un pack de deux CV'],
  [/cv professionnel/i, 'Un CV professionnel'],
  [/pack de 5 pages/i, 'Cinq pages de garde'],
  [/premium/i, 'Un pack premium'],
  [/pack de 2 pages/i, 'Un pack de deux pages de garde'],
];
const SAID_CAT = { PowerPoint: 'Une présentation', Excel: 'Un tableau Excel', Word: 'Un document Word', 'Pages de garde': 'Une page de garde' };
const productLine = (p) => `${(SAID.find(([re]) => re.test(p.short)) || [])[1] || SAID_CAT[p.category] || 'Un modèle'}, à ${ouguiyas(eff(p))}.`;
const plain = (text) => text.replace(/\*/g, '');
const BRAND_LINE = 'M-Studio : des modèles prêts à l’emploi.';
const TRUST_LINE = 'Modifiable, livré sur WhatsApp, payé en ouguiyas.';

const R = (W, H) => ({ w: 100, h: (100 * H) / W });

/* Grille musicale : 100 battements par minute. Toutes les séquences durent un nombre entier de temps (0,6 s), de sorte que
   chaque changement de scène tombe sur un temps de la musique (voir audio.mjs). */
const BPM = 100;
const BEAT = 60 / BPM;
const bt = (n) => Math.round(n * BEAT * 1000) / 1000; // n temps → secondes (sans bruit de virgule flottante)

/* ------------------------------------------------------------------ éléments communs */

function abs(parent, style, cls = '') {
  return el('div', `abs ${cls}`.trim(), parent, style);
}

/** Flottement doux d'un élément (boucle aller-retour). */
function bob(target, { amp = 1, dur = 3, rot = 0 } = {}) {
  an(
    target,
    [
      { transform: `translate3d(0,${amp}rem,0) rotate(${-rot}deg)` },
      { transform: `translate3d(0,${-amp}rem,0) rotate(${rot}deg)` },
    ],
    { dur, ease: 'inout', loop: true, alt: true },
  );
}

/** Petite signature de marque en haut de l'écran (vidéos verticales). */
function brandTag(parent, at) {
  const row = abs(parent, { left: 0, right: 0, top: '9rem', display: 'flex', justifyContent: 'center' });
  const inner = el('div', '', row, { display: 'flex', alignItems: 'center', gap: '1.6rem', opacity: 0.92 });
  logoMark(inner, 6);
  el('div', 'wordmark', inner, { fontSize: '4.4rem' }, 'M-Studio');
  rise(row, { at, dur: 0.6, y: '1rem' });
}

function chip(parent, text, { size = 2, blue = false, style = {} } = {}) {
  return el('div', `chip${blue ? ' blue' : ''}`, parent, { fontSize: `${size}rem`, ...style }, text);
}

/** Pose une carte (vraie capture) avec entrée, flottement et reflet optionnel. */
function card(parent, p, box, { at = 0, x = 0, y = 0, rot = 0, scale = 1, exitAt = null, from = 'right', shine = null, radius = 1.8, glow = true, drift = null } = {}) {
  const wrap = abs(parent, { left: `${box.cx}rem`, top: `${box.cy}rem`, width: 0, height: 0 });
  const place = abs(wrap, { left: 0, top: 0, width: 0, height: 0, transform: `translate(${x}rem, ${y}rem) rotate(${rot}deg) scale(${scale})` });
  const anim = abs(place, { left: 0, top: 0, width: 0, height: 0 });
  const slow = abs(anim, { left: 0, top: 0, width: 0, height: 0 });
  const floaty = abs(slow, { left: 0, top: 0, width: 0, height: 0 });
  if (drift) an(slow, [{ transform: 'scale(1)' }, { transform: `scale(${drift.to || 1.05})` }], { at: drift.at, dur: drift.dur, ease: 'linear' });
  const { card: c, w, h } = slideCard(floaty, p, box, { radius, shine });
  c.style.left = `${-w / 2}rem`;
  c.style.top = `${-h / 2}rem`;
  if (glow) {
    el('div', 'glow', floaty, {
      width: `${w * 1.25}rem`, height: `${h * 1.25}rem`, left: `${-w * 0.625}rem`, top: `${-h * 0.5}rem`, zIndex: -1,
      background: 'radial-gradient(closest-side, rgba(37,99,235,.5), rgba(37,99,235,0))',
    });
  }
  const dx = from === 'right' ? 14 : from === 'left' ? -14 : 0;
  const dy = from === 'bottom' ? 14 : 0;
  an(
    anim,
    [
      { opacity: 0, transform: `translate3d(${dx}rem,${dy}rem,0) scale(.9)`, filter: 'blur(.8rem)' },
      { opacity: 1, transform: 'translate3d(0,0,0) scale(1)', filter: 'blur(0)' },
    ],
    { at, dur: 0.9, ease: 'out' },
  );
  if (exitAt != null) {
    an(
      anim,
      [
        { opacity: 1, transform: 'translate3d(0,0,0) scale(1)' },
        { opacity: 0, transform: `translate3d(${-dx * 0.6}rem,${-dy * 0.6}rem,0) scale(.95)` },
      ],
      { at: exitAt, dur: 0.35, ease: 'in', fill: 'forwards' },
    );
  }
  bob(floaty, { amp: 0.7, dur: 2.6 + (Math.abs(rot) % 3) * 0.4, rot: 0.25 });
  return { wrap, w, h };
}

/** Rangée de coches (confiance). */
function checkRow(parent, text, sub, { at, size = 5, top }) {
  const row = abs(parent, { left: '9rem', right: '9rem', top: `${top}rem`, display: 'flex', alignItems: 'center', gap: `${size * 0.8}rem` });
  el('div', 'check', row, { width: `${size * 1.5}rem`, height: `${size * 1.5}rem` }, checkIcon);
  const col = el('div', '', row);
  el('div', 'h', col, { fontSize: `${size}rem`, letterSpacing: '-.02em' }, text);
  if (sub) el('div', 'muted', col, { fontSize: `${size * 0.62}rem`, marginTop: '.4rem', fontWeight: 600 }, sub);
  rise(row, { at, dur: 0.7, y: '3rem' });
  return row;
}

/** Bouton WhatsApp avec anneaux qui pulsent (boucle). */
function waButton(parent, label, { size = 6, at = 0, top, left = '50%', translate = '-50%' }) {
  const holder = abs(parent, { left, top: `${top}rem`, transform: `translateX(${translate})` });
  [0, 0.9].forEach((d, i) => {
    const ring = el('div', 'ring', holder, { left: '-1rem', right: '-1rem', top: '-1rem', bottom: '-1rem' });
    an(ring, [{ opacity: 0.7, transform: 'scale(1)' }, { opacity: 0, transform: `scale(${1.22 + i * 0.1})` }], { at: at + 0.9 + d, dur: 1.8, ease: 'out3', loop: true, fill: 'forwards' });
  });
  const b = el('div', 'wa-btn', holder, { fontSize: `${size}rem`, position: 'relative' }, `${waIcon}<span>${label}</span>`);
  an(b, [{ opacity: 0, transform: 'translateY(2.4rem) scale(.9)' }, { opacity: 1, transform: 'translateY(0) scale(1)' }], { at, dur: 0.8, ease: 'back' });
  return holder;
}

/** Scène « appel à l'action » (WhatsApp + numéro + site). */
function ctaScene(stage, r, t0, t1, brandData, { last = false, vertical = true } = {}) {
  const s = scene(stage, t0, t1, { last });
  cue(t0 - 1.2, 'riser', { dur: 1.2, gain: 0.9 });
  cue(t0, 'crash', { gain: 0.9 });
  cue(t0 + 0.1, 'whoosh', { dur: 0.5, gain: 0.6 });
  cue(t0 + Math.min(5.1, t1 - t0 - 0.6), 'ding', { n: 3, gain: 1.1 }); // note finale, sur la tonique, une fois la voix terminée
  say(t0 + 0.3, `Commandez sur WhatsApp : ${phoneWords(brandData.phone)}.`, { max: Math.min(5.2, t1 - t0 - 0.9) });
  if (vertical) {
    cue(t0 + 0.95, 'pop', { n: 2 });
    cue(t0 + 1.25, 'ding', { n: 2 });
    cue(t0 + 1.45, 'tick', { n: 1 });
    const top = r.h * 0.2;
    reveal(abs(s, { left: '8rem', right: '8rem', top: `${top}rem`, textAlign: 'center' }), 'Prêt à *commander* ?', { at: t0 + 0.15, stagger: 0.09, style: { fontSize: '11rem' } });
    const sub = el('div', 'muted', abs(s, { left: '10rem', right: '10rem', top: `${top + 27}rem`, textAlign: 'center' }), { fontSize: '4.2rem', fontWeight: 600, lineHeight: 1.25 }, 'Choisissez votre modèle, commandez sur WhatsApp et recevez votre fichier.');
    rise(sub.parentElement, { at: t0 + 0.7 });
    waButton(s, 'Écrire sur WhatsApp', { size: 5.4, at: t0 + 0.9, top: top + 58 });
    const num = el('div', 'h', abs(s, { left: 0, right: 0, top: `${top + 80}rem`, textAlign: 'center' }), { fontSize: '7.4rem', letterSpacing: '-.02em' }, brandData.phone);
    rise(num.parentElement, { at: t0 + 1.2 });
    const site = el('div', 'muted', abs(s, { left: 0, right: 0, top: `${top + 95}rem`, textAlign: 'center' }), { fontSize: '4.2rem', fontWeight: 700 }, brandData.site);
    rise(site.parentElement, { at: t0 + 1.4 });
  } else {
    // Format paysage (vidéo d'accueil)
    [0.5, 0.68, 0.86].forEach((d, i) => cue(t0 + d, 'tick', { n: i }));
    cue(t0 + 1.3, 'pop', { n: 2 });
    cue(t0 + 1.55, 'ding', { n: 2 });
    const row = abs(s, { left: '8rem', right: '8rem', top: '10rem', textAlign: 'center' });
    reveal(row, 'Commandez en *3 étapes*', { at: t0 + 0.1, stagger: 0.09, style: { fontSize: '6rem' } });
    const steps = abs(s, { left: '3rem', right: '3rem', top: '24rem', display: 'flex', justifyContent: 'center', gap: '1.6rem' });
    [['1', 'Choisissez'], ['2', 'Commandez sur WhatsApp'], ['3', 'Payez en MRU, recevez']].forEach(([n, label], i) => {
      const c = el('div', 'chip', steps, { fontSize: '1.9rem', padding: '.5em 1.1em .5em .5em', gap: '.7em' });
      el('span', 'logo-mark', c, { width: '1.9em', height: '1.9em', borderRadius: '50%', fontSize: '.9em' }, n);
      el('span', '', c, null, label);
      rise(c, { at: t0 + 0.5 + i * 0.18, dur: 0.6, y: '2rem' });
    });
    waButton(s, 'Écrire sur WhatsApp', { size: 3.4, at: t0 + 1.2, top: 33 });
    const info = el('div', 'muted', abs(s, { left: 0, right: 0, top: '46rem', textAlign: 'center' }), { fontSize: '2.2rem', fontWeight: 700 }, `${brandData.phone}  ·  ${brandData.site}`);
    rise(info.parentElement, { at: t0 + 1.5 });
  }
  return s;
}

/* ------------------------------------------------------------------ séquences verticales (9:16) */

function hookScene(stage, r, t0, t1, text, { sub = null, idx = 0 } = {}) {
  const s = scene(stage, t0, t1, { inDur: 0.25, outDur: 0.3 });
  cue(t0 - 0.1, 'whoosh', { dur: 0.45, gain: 0.55 });
  cue(t0 + 0.1, 'pop', { n: idx }); // la note monte à chaque accroche
  say(t0 + 0.2, plain(text), { max: t1 - t0 - 0.3 }); // après le « pop » d'ouverture : la 1re syllabe reste nette
  brandTag(s, t0 + 0.1);
  const holder = abs(s, { left: '9rem', right: '9rem', top: `${r.h * 0.36}rem`, textAlign: 'center' });
  reveal(holder, text, { at: t0 + 0.08, stagger: 0.09, dur: 0.7, style: { fontSize: '14rem', lineHeight: 1.0 } });
  if (sub) {
    const sb = el('div', 'muted', abs(s, { left: '9rem', right: '9rem', top: `${r.h * 0.36 + 34}rem`, textAlign: 'center' }), { fontSize: '4.6rem', fontWeight: 700 }, sub);
    rise(sb.parentElement, { at: t0 + 0.55 });
  }
  return s;
}

function brandScene(stage, r, t0, t1, { line = 'Modèles prêts à l’emploi' } = {}) {
  const s = scene(stage, t0, t1, { inDur: 0.3, outDur: 0.3 });
  cue(t0 - 1.2, 'riser', { dur: 1.2 });
  cue(t0, 'impact');
  cue(t0, 'crash', { gain: 0.8 });
  cue(t0 + 0.4, 'run', { count: 5, step: 0.07, oct: 1, gain: 0.8 }); // étincelles : le logo apparaît
  cue(t0 + 1.0, 'run', { count: 4, step: 0.12, oct: 0 }); // une note par pastille
  say(t0 + 0.35, BRAND_LINE, { max: t1 - t0 - 0.45 });
  const cy = r.h * 0.36;
  const logo = abs(s, { left: '50%', top: `${cy}rem`, width: 0, height: 0 });
  const mark = logoMark(logo, 26, { position: 'absolute', left: '-13rem', top: '-13rem' });
  an(mark, [{ opacity: 0, transform: 'scale(.55) rotate(-12deg)' }, { opacity: 1, transform: 'scale(1) rotate(0)' }], { at: t0 + 0.1, dur: 0.9, ease: 'back' });
  bob(mark, { amp: 0.8, dur: 2.2 });
  const wm = el('div', 'wordmark', abs(s, { left: 0, right: 0, top: `${cy + 20}rem`, textAlign: 'center' }), { fontSize: '14rem' }, 'M-Studio');
  rise(wm.parentElement, { at: t0 + 0.35, y: '3rem' });
  reveal(abs(s, { left: '8rem', right: '8rem', top: `${cy + 42}rem`, textAlign: 'center' }), line, { at: t0 + 0.65, stagger: 0.08, cls: 'h', style: { fontSize: '5.2rem', color: '#bfdbfe', fontWeight: 700, letterSpacing: '-.02em' } });
  const chips = abs(s, { left: '2rem', right: '2rem', top: `${cy + 62}rem`, display: 'flex', justifyContent: 'center', gap: '1.4rem' });
  ['PowerPoint', 'Excel', 'Word', 'Pages de garde'].forEach((c, i) => {
    const ch = chip(chips, c, { size: 2.9, blue: i % 2 === 0 });
    rise(ch, { at: t0 + 1.0 + i * 0.12, dur: 0.6, y: '2rem' });
  });
  return s;
}

function productBeat(stage, r, t0, t1, p, { index = 0, total = 1 } = {}) {
  const s = scene(stage, t0, t1, { inDur: 0.3, outDur: 0.35 });
  cue(t0 - 0.12, 'whoosh', { dur: 0.55, gain: index === 0 ? 0.35 : 0.7 });
  cue(t0 + 0.5, 'tick', { n: 1 });
  cue(t0 + 0.8, 'ding', { n: index }); // le prix s'affiche : une note de plus à chaque produit
  say(t0 + 0.2, productLine(p), { max: t1 - t0 - 0.25 });
  brandTag(s, t0 + 0.1);
  const cat = CAT[p.category] || { label: p.category };

  // L'ensemble (pastilles, capture, titre, prix, points) est centré verticalement, quelle que soit la forme de la capture.
  const box = { w: 88, h: r.h * 0.4 };
  const { h } = fitBox(ratioOf(p), box);
  const fs = p.short.length <= 22 ? 7.2 : p.short.length <= 34 ? 6.2 : 5.4;
  const capacity = 86 / (fs * 0.52);
  const titleH = (p.short.length > capacity ? 2 : 1) * fs * 1.1;
  const chipsH = 6.5;
  const priceH = 11;
  const group = chipsH + 5 + h + 8 + titleH + 4 + priceH + (total > 1 ? 9 + 1.6 : 0);
  let y = Math.max(24, r.h / 2 + 2 - group / 2);

  const row = abs(s, { left: 0, right: 0, top: `${y}rem`, display: 'flex', justifyContent: 'center', gap: '1.6rem' });
  chip(row, cat.label, { size: 3.6, blue: true });
  if (p.format) chip(row, p.format, { size: 3.6 });
  rise(row, { at: t0 + 0.1, dur: 0.6, y: '2rem' });
  y += chipsH + 5;

  card(s, p, { ...box, cx: 50, cy: y + h / 2 }, { at: t0 + 0.2, exitAt: t1 - 0.4, shine: t0 + 0.9, radius: 2.2, drift: { at: t0 + 0.2, dur: t1 - t0 - 0.2, to: 1.04 } });
  y += h + 8;

  const title = abs(s, { left: '6rem', right: '6rem', top: `${y}rem`, textAlign: 'center' });
  reveal(title, p.short, { at: t0 + 0.45, stagger: 0.05, dur: 0.7, style: { fontSize: `${fs}rem`, lineHeight: 1.1 } });
  y += titleH + 4;

  const pt = abs(s, { left: 0, right: 0, top: `${y}rem`, display: 'flex', justifyContent: 'center' });
  priceTag(pt, p, { size: 5.8, at: t0 + 0.8 });
  y += priceH + 9;

  if (total > 1) {
    const dots = abs(s, { left: 0, right: 0, top: `${y}rem`, display: 'flex', justifyContent: 'center', gap: '1.4rem' });
    for (let i = 0; i < total; i++) {
      el('i', '', dots, { width: i === index ? '5rem' : '1.6rem', height: '1.6rem', borderRadius: '9rem', background: i === index ? '#60a5fa' : 'rgba(255,255,255,.25)', display: 'block' });
    }
    rise(dots, { at: t0 + 0.9, dur: 0.5, y: '1rem' });
  }
  return s;
}

function trustScene(stage, r, t0, t1) {
  const s = scene(stage, t0, t1, { inDur: 0.3, outDur: 0.3 });
  cue(t0 - 0.12, 'whoosh', { dur: 0.5, gain: 0.6 });
  [0.7, 1.1, 1.5].forEach((d, i) => cue(t0 + d, 'chime', { n: i })); // une note par coche
  say(t0 + 0.45, TRUST_LINE, { max: t1 - t0 - 0.6 });
  brandTag(s, t0 + 0.1);
  const top = r.h * 0.18;
  reveal(abs(s, { left: '8rem', right: '8rem', top: `${top}rem`, textAlign: 'center' }), 'Pourquoi *M-Studio* ?', { at: t0 + 0.1, stagger: 0.1, style: { fontSize: '10.5rem' } });
  checkRow(s, '100 % modifiable', 'Textes, couleurs, images et polices', { at: t0 + 0.7, size: 6.4, top: top + 32 });
  checkRow(s, 'Envoi direct sur WhatsApp', 'Sans créer de compte', { at: t0 + 1.1, size: 6.4, top: top + 58 });
  checkRow(s, 'Paiement en MRU', 'Bankily · Masrivi · Sedad', { at: t0 + 1.5, size: 6.4, top: top + 84 });
  return s;
}

/* ------------------------------------------------------------------ scènes complètes */

function promo({ stage, W, H, data }) {
  const r = R(W, H);
  const tBrand = bt(9); // 3 accroches de 3 temps
  const tProd = bt(14); // marque : 5 temps
  const tTrust = tProd + 4 * bt(5); // 4 produits de 5 temps
  const tCta = tTrust + bt(6); // confiance : 6 temps (la voix énumère les trois garanties)
  const T = tCta + bt(10); // appel à l'action : 10 temps (6 s) : le temps d'entendre et de noter le numéro
  background(stage, { T });
  music({ bpm: BPM, sections: [{ t: 0, kind: 'lite' }, { t: tBrand, kind: 'full' }, { t: tCta, kind: 'outro' }] });
  hookScene(stage, r, 0, bt(3), 'Un exposé *demain* ?', { idx: 0 });
  hookScene(stage, r, bt(3), bt(6), CAT.Word.hook, { idx: 1 });
  hookScene(stage, r, bt(6), tBrand, 'Un budget à *suivre* ?', { idx: 2 });
  brandScene(stage, r, tBrand, tProd);
  const picks = [
    pick(data, 'PowerPoint', ['Soutenance'], 1)[0],
    pick(data, 'Excel', ['Budget'], 1)[0],
    pick(data, 'Word', ['Pack de 5 CV'], 1)[0],
    pick(data, 'Pages de garde', ['Pack de 5 Pages'], 1)[0],
  ].filter(Boolean);
  picks.forEach((p, i) => productBeat(stage, r, tProd + i * bt(5), tProd + (i + 1) * bt(5), p, { index: i, total: picks.length }));
  trustScene(stage, r, tTrust, tCta);
  ctaScene(stage, r, tCta, T, data.brand, { last: true });
  return T;
}

function category(name) {
  return ({ stage, W, H, data }) => {
    const r = R(W, H);
    const c = CAT[name];
    const items = pick(data, name, FEATURED[name], 3);
    const beat = bt(5); // chaque produit : 5 temps (3 s)
    const tHook = bt(4); // accroche : 1 mesure
    const tCta = tHook + items.length * beat;
    const T = tCta + bt(10);
    background(stage, { T });
    music({ bpm: BPM, sections: [{ t: 0, kind: 'lite' }, { t: tHook, kind: 'full' }, { t: tCta, kind: 'outro' }] });
    say(0.3, plain(c.hook), { max: tHook - 0.5 });
    cue(0, 'whoosh', { dur: 0.4, gain: 0.5 });
    cue(0.1, 'pop', { n: 0 });
    cue(0.85, 'tick', { n: 2 }); // le prix « dès … » apparaît
    cue(tHook - 1.2, 'riser', { dur: 1.2 });
    cue(tHook, 'impact', { gain: 0.75 });
    cue(tHook, 'crash', { gain: 0.5 });
    // accroche
    const s = scene(stage, 0, tHook, { inDur: 0.25, outDur: 0.3 });
    brandTag(s, 0.1);
    const top = r.h * 0.33;
    reveal(abs(s, { left: '9rem', right: '9rem', top: `${top}rem`, textAlign: 'center' }), c.hook, { at: 0.08, stagger: 0.09, style: { fontSize: '14rem', lineHeight: 1.0 } });
    const sb = el('div', 'muted', abs(s, { left: '9rem', right: '9rem', top: `${top + 36}rem`, textAlign: 'center' }), { fontSize: '4.8rem', fontWeight: 700 }, `Modèles ${c.label} prêts à l’emploi`);
    rise(sb.parentElement, { at: 0.55 });
    const from = abs(s, { left: 0, right: 0, top: `${top + 52}rem`, display: 'flex', justifyContent: 'center' });
    const fp = el('div', 'chip blue', from, { fontSize: '4rem' }, `dès ${fmt(minPrice(data, name, items))}`);
    rise(fp, { at: 0.8, dur: 0.6, y: '2rem' });
    items.forEach((p, i) => productBeat(stage, r, tHook + i * beat, tHook + (i + 1) * beat, p, { index: i, total: items.length, catLabel: c.label }));
    ctaScene(stage, r, tCta, T, data.brand, { last: true });
    return T;
  };
}

function showreel({ stage, W, H, data }) {
  const r = R(W, H); // 100 × 56,25
  const tIntro = bt(6); // intro : 6 temps (3,6 s)
  const beat = bt(5); // chaque catégorie : 5 temps
  const order = ['PowerPoint', 'Excel', 'Word', 'Pages de garde'];
  const tCta = tIntro + order.length * beat;
  const T = tCta + bt(10);
  background(stage, { T });
  music({ bpm: BPM, sections: [{ t: 0, kind: 'lite' }, { t: tIntro, kind: 'full' }, { t: tCta, kind: 'outro' }] });
  const B = data.brand;
  say(0.5, BRAND_LINE, { max: tIntro - 0.7 });
  cue(0.3, 'run', { count: 5, step: 0.07, oct: 1, gain: 0.8 }); // le logo apparaît
  cue(1.5, 'run', { count: 4, step: 0.12, oct: 0 }); // une note par pastille
  cue(tIntro - 1.2, 'riser', { dur: 1.2 });
  cue(tIntro, 'impact', { gain: 0.75 });
  cue(tIntro, 'crash', { gain: 0.5 });

  // 1) intro
  {
    const s = scene(stage, 0, tIntro, { inDur: 0.3, outDur: 0.4 });
    const bw = abs(s, { left: 0, right: 0, top: '11rem', display: 'flex', justifyContent: 'center' });
    brand(bw, { size: 10, text: 7.4, at: 0.25 });
    reveal(abs(s, { left: '12rem', right: '12rem', top: '27.5rem', textAlign: 'center' }), 'Des modèles prêts à l’emploi, *pensés pour convaincre.*', { at: 0.8, stagger: 0.06, style: { fontSize: '4.2rem' } });
    const chips = abs(s, { left: 0, right: 0, top: '44.5rem', display: 'flex', justifyContent: 'center', gap: '1.4rem' });
    ['PowerPoint', 'Excel', 'Word', 'Pages de garde'].forEach((c, i) => {
      const ch = chip(chips, c, { size: 2, blue: i % 2 === 0 });
      rise(ch, { at: 1.5 + i * 0.12, dur: 0.6, y: '1.6rem' });
    });
  }

  // 2) quatre catégories
  order.forEach((name, i) => {
    const t0 = tIntro + i * beat;
    const t1 = t0 + beat;
    cue(t0 - 0.12, 'whoosh', { dur: 0.55, gain: i === 0 ? 0.35 : 0.7 });
    cue(t0 + 0.3, 'tick', { n: 1 });
    cue(t0 + 0.95, 'ding', { n: i }); // le prix s'affiche
    const c = CAT[name];
    say(t0 + 0.3, c.said, { max: beat - 0.45 });
    const items = pick(data, name, FEATURED[name], 3);
    const s = scene(stage, t0, t1, { inDur: 0.4, outDur: 0.4 });
    const col = abs(s, { left: '7rem', top: '6rem', bottom: '6rem', width: '44rem', display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'flex-start', gap: '2.2rem' });
    const row = el('div', '', col, { display: 'flex', gap: '1.2rem' });
    chip(row, c.label, { size: 1.9, blue: true });
    chip(row, `dès ${fmt(minPrice(data, name, items))}`, { size: 1.9 });
    rise(row, { at: t0 + 0.1, dur: 0.6, y: '1.4rem' });
    const head = el('div', '', col);
    reveal(head, c.head, { at: t0 + 0.25, stagger: 0.07, style: { fontSize: '4.8rem' } });
    const sub = el('div', 'muted', col, { fontSize: '2.1rem', fontWeight: 600, lineHeight: 1.3 }, c.sub);
    rise(sub, { at: t0 + 0.7, dur: 0.7, y: '1.4rem' });
    const lead = items[0];
    if (lead) {
      const info = el('div', '', col, { marginTop: '1rem' });
      el('div', '', info, { fontSize: '2.1rem', fontWeight: 700, color: '#e2e8f0', marginBottom: '1rem' }, lead.short);
      priceTag(info, lead, { size: 2.6, at: t0 + 0.95 });
      rise(info, { at: t0 + 0.9, dur: 0.6, y: '1.2rem' });
    }
    // pile de cartes à droite
    const cx = 72;
    const cy = 28.5;
    if (items[1]) card(s, items[1], { w: 27, h: 20, cx, cy }, { at: t0 + 0.55, x: -9, y: -5, rot: -7, scale: 0.88, from: 'bottom', exitAt: t1 - 0.4, radius: 1.2, glow: false });
    if (items[2]) card(s, items[2], { w: 27, h: 20, cx, cy }, { at: t0 + 0.7, x: 9, y: 6, rot: 6, scale: 0.88, from: 'bottom', exitAt: t1 - 0.4, radius: 1.2, glow: false });
    if (items[0]) card(s, items[0], { w: 36, h: 26, cx, cy }, { at: t0 + 0.2, rot: -1.5, exitAt: t1 - 0.4, shine: t0 + 1.0, radius: 1.5 });
  });

  // 3) appel à l'action
  ctaScene(stage, r, tCta, T - 0.1, B, { last: false, vertical: false }); // fondu terminé 0,1 s avant la fin : la boucle est invisible
  return T;
}

/* Image de partage (réseaux sociaux / WhatsApp) : image fixe 1200 × 630. */
function og({ stage, W, H, data }) {
  void H;
  background(stage, { T: 20 });
  const items = [
    pick(data, 'PowerPoint', FEATURED.PowerPoint, 1)[0],
    pick(data, 'Excel', FEATURED.Excel, 1)[0],
    pick(data, 'Word', FEATURED.Word, 1)[0],
  ].filter(Boolean);
  const s = scene(stage, -2, 99, { inDur: 0.01, last: true });
  const lm = abs(s, { left: '6rem', top: '6rem', display: 'flex', alignItems: 'center', gap: '1.6rem' });
  logoMark(lm, 6.4);
  el('div', 'wordmark', lm, { fontSize: '4.6rem' }, 'M-Studio');
  reveal(abs(s, { left: '6rem', top: '16.5rem', width: '50rem' }), 'Modèles prêts à l’emploi, *pensés pour convaincre.*', { at: -1, stagger: 0, style: { fontSize: '5rem' } });
  const row = abs(s, { left: '6rem', top: '37.5rem', display: 'flex', gap: '1rem', width: '54rem' });
  ['PowerPoint', 'Excel', 'Word', 'Pages de garde'].forEach((c, i) => chip(row, c, { size: 1.6, blue: i % 2 === 0 }));
  el('div', 'wa-btn', abs(s, { left: '6rem', top: '44rem' }), { fontSize: '2rem' }, `${waIcon}<span>${data.brand.phone}</span>`);
  const cx = 76;
  const cy = 27;
  if (items[2]) card(s, items[2], { w: 26, h: 22, cx, cy }, { at: -1, x: 12, y: 5, rot: 7, scale: 0.9, from: 'none', radius: 1.2, glow: false });
  if (items[1]) card(s, items[1], { w: 26, h: 22, cx, cy }, { at: -1, x: -12, y: -6, rot: -7, scale: 0.9, from: 'none', radius: 1.2, glow: false });
  if (items[0]) card(s, items[0], { w: 36, h: 28, cx, cy }, { at: -1, rot: -1.5, from: 'none', radius: 1.5 });
  void W;
  return 8;
}

/* Icône d'application (iPhone/iPad) : « M » blanc sur fond bleu plein cadre. */
function icon({ stage }) {
  const wrap = el('div', 'fill', stage, { background: 'linear-gradient(145deg,#3b82f6,#1d4ed8)' });
  el('div', '', wrap, { position: 'absolute', inset: 0 }, '<svg viewBox="0 0 64 64" width="100%" height="100%"><path fill="#fff" d="M16 46V18h6l10 17 10-17h6v28h-6V29L32 46 22 29v17z" transform="translate(32 32) scale(1.18) translate(-32 -32)"/></svg>');
  return 1;
}

export const SCENES = { showreel, promo, powerpoint: category('PowerPoint'), excel: category('Excel'), word: category('Word'), 'pages-de-garde': category('Pages de garde'), og, icon };
