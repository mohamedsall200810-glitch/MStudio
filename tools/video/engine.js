/* Moteur d'animation déterministe : toutes les animations sont en pause et positionnées à un instant t précis.
   Chaque image de la vidéo = seek(t) + capture d'écran → rendu identique à chaque exécution. */

const anims = [];
const ticks = [];

export const EASE = {
  out: 'cubic-bezier(.16,1,.3,1)', // décélération douce (expo)
  out3: 'cubic-bezier(.215,.61,.355,1)',
  back: 'cubic-bezier(.34,1.56,.64,1)', // petit rebond
  inout: 'cubic-bezier(.65,0,.35,1)',
  in: 'cubic-bezier(.7,0,.84,0)',
  linear: 'linear',
};

export function el(tag, cls, parent, style, html, attrs) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (style) Object.assign(e.style, style);
  if (html != null) e.innerHTML = html;
  if (attrs) for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
}

/**
 * Anime `target` de `frames` à partir de la seconde `at`, pendant `dur` secondes.
 * fill 'both' : état initial tenu avant le début (entrées). 'forwards' : sans effet avant le début (sorties).
 */
export function an(target, frames, { at = 0, dur = 0.6, ease = 'out', loop = false, alt = false, fill = 'both' } = {}) {
  const a = target.animate(frames, {
    delay: at * 1000,
    duration: Math.max(1, dur * 1000),
    easing: EASE[ease] || ease,
    fill,
    iterations: loop ? Infinity : 1,
    direction: alt ? 'alternate' : 'normal',
  });
  a.pause();
  anims.push(a);
  return a;
}

/** Effet calculé à chaque instant (compteurs, texte tapé…). */
export const tick = (fn) => ticks.push(fn);

export function seek(t) {
  for (const a of anims) a.currentTime = t * 1000;
  for (const f of ticks) f(t);
}

export function reset(stage) {
  anims.length = 0;
  ticks.length = 0;
  cues.length = 0;
  voice.length = 0;
  musicPlan = null;
  stage.replaceChildren();
}

export async function ready(stage) {
  await Promise.all(['400', '600', '700', '800'].map((w) => document.fonts.load(`${w} 20px PJS`)));
  await document.fonts.ready;
  await Promise.all([...stage.querySelectorAll('img')].map((i) => i.decode().catch(() => {})));
}

/* ------------------------------------------------------------------ bande-son (repères) */

/* Les scènes posent des repères sonores à l'instant exact de chaque animation ; audio.mjs les transforme en effets
   synchronisés et compose la musique sur la même grille de temps (voir le détail des types dans audio.mjs). */
const cues = [];
const voice = [];
let musicPlan = null;

/** Repère sonore à l'instant `t` (secondes) : type = whoosh | pop | tick | ding | chime | run | riser | impact | crash. */
export const cue = (t, type, opts = {}) => { cues.push({ t: Math.max(0, Math.round(t * 1000) / 1000), type, ...opts }); };

/** Décrit la musique : tempo (bpm) et sections { t, kind: 'lite' | 'full' | 'outro' } alignées sur la grille des temps. */
export const music = (spec) => { musicPlan = spec; };

/**
 * Voix off : `text` est prononcé à partir de l'instant `t` (début de la parole, silence initial retiré par voice.mjs).
 * `max` = durée maximale disponible en secondes : la voix accélère légèrement pour y tenir (voice.mjs avertit si c'est
 * encore trop long). Le texte est écrit comme il se prononce (nombres en lettres, voir words.js).
 */
export const say = (t, text, { max = 4, speed = 1, take = 1 } = {}) => { voice.push({ t: Math.round(t * 1000) / 1000, text, max, speed, take }); };

/** Appelé par boot.js une fois la scène construite. */
export const getAudio = () => ({
  cues: cues.slice().sort((a, b) => a.t - b.t),
  voice: voice.slice().sort((a, b) => a.t - b.t),
  music: musicPlan,
});

/* ------------------------------------------------------------------ composants visuels */

export const WA_PATH =
  'M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z';
export const waIcon = `<svg viewBox="0 0 24 24"><path d="${WA_PATH}"/></svg>`;
export const checkIcon = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

/**
 * Fond animé : dégradé, halos bleus qui dérivent lentement, quadrillage discret, vignette.
 * `T` = durée de la vidéo : les halos reviennent exactement à leur position de départ à T (boucle sans raccord).
 */
export function background(stage, { T = 18 } = {}) {
  const bg = el('div', 'fill', stage);
  const o1 = el('div', 'orb', bg, {
    width: '80rem', height: '80rem', left: '-28rem', top: '-30rem',
    background: 'radial-gradient(circle closest-side, rgba(37,99,235,.55), rgba(37,99,235,0))',
  });
  const o2 = el('div', 'orb', bg, {
    width: '70rem', height: '70rem', right: '-26rem', bottom: '-24rem',
    background: 'radial-gradient(circle closest-side, rgba(99,102,241,.42), rgba(99,102,241,0))',
  });
  an(o1, [{ transform: 'translate3d(0,0,0) scale(1)' }, { transform: 'translate3d(9rem,7rem,0) scale(1.18)' }], { dur: T / 2, ease: 'inout', loop: true, alt: true });
  an(o2, [{ transform: 'translate3d(0,0,0) scale(1.1)' }, { transform: 'translate3d(-8rem,-6rem,0) scale(.92)' }], { dur: T / 2, ease: 'inout', loop: true, alt: true });
  el('div', 'gridlines', bg);
  el('div', 'vignette', stage);
}

/** Conteneur de scène : fondu à l'entrée et à la sortie (les éléments internes s'animent selon l'horloge globale). */
export function scene(stage, t0, t1, { inDur = 0.45, outDur = 0.4, last = false } = {}) {
  const s = el('div', 'scene', stage);
  an(s, [{ opacity: 0 }, { opacity: 1 }], { at: t0, dur: inDur, ease: 'linear' });
  if (!last) an(s, [{ opacity: 1 }, { opacity: 0 }], { at: t1 - outDur, dur: outDur, ease: 'linear', fill: 'forwards' });
  return s;
}

/** Découpe un texte en mots ; *astérisques* = mots en couleur ; « ? ! : ; » » restent collés au mot précédent. */
function words(text) {
  let hl = false;
  return text
    .replace(/ ([?!:;»])/g, '\u00a0$1')
    .split(' ')
    .map((tok) => {
      let out = '';
      let mark = null;
      for (const ch of tok) {
        if (ch === '*') hl = !hl;
        else {
          if (mark === null) mark = hl;
          out += ch;
        }
      }
      return { text: out, hl: Boolean(mark) };
    });
}

/**
 * Texte révélé mot par mot (flou + montée). Retourne la ligne (div). `style` s'applique au conteneur.
 */
export function reveal(parent, text, { at = 0, stagger = 0.07, dur = 0.75, rise = '.5em', cls = 'h', style = {}, blur = true } = {}) {
  const line = el('div', cls, parent, style);
  words(text).forEach((w, i) => {
    const s = el('span', `w${w.hl ? ' hl' : ''}`, line);
    // le point final de cette police laisse un trou après la dernière lettre : on le rapproche
    if (w.text.length > 1 && w.text.endsWith('.')) {
      s.append(w.text.slice(0, -1));
      el('span', '', s, { marginLeft: '-.1em' }, '.');
    } else s.textContent = w.text;
    an(
      s,
      [
        { opacity: 0, transform: `translateY(${rise})`, filter: blur ? 'blur(.5rem)' : 'none' },
        { opacity: 1, transform: 'translateY(0)', filter: 'blur(0)' },
      ],
      { at: at + i * stagger, dur, ease: 'out' },
    );
    line.append(' ');
  });
  return line;
}

/** Apparition simple (monte + fondu) d'un élément. */
export function rise(target, { at = 0, dur = 0.7, y = '2.4rem', scale = 1, ease = 'out' } = {}) {
  return an(
    target,
    [
      { opacity: 0, transform: `translateY(${y}) scale(${scale})` },
      { opacity: 1, transform: 'translateY(0) scale(1)' },
    ],
    { at, dur, ease },
  );
}

export function logoMark(parent, size, style = {}) {
  return el('div', 'logo-mark', parent, { width: `${size}rem`, height: `${size}rem`, borderRadius: `${size * 0.27}rem`, fontSize: `${size * 0.62}rem`, ...style }, 'M');
}

export function brand(parent, { size = 6, text = 4.6, at = 0, style = {} } = {}) {
  const row = el('div', '', parent, { display: 'flex', alignItems: 'center', gap: `${size * 0.4}rem`, ...style });
  logoMark(row, size);
  el('div', 'wordmark', row, { fontSize: `${text}rem` }, 'M-Studio');
  rise(row, { at, dur: 0.8, y: '1.6rem' });
  return row;
}

const fmtMru = (n) => `${Number(n).toLocaleString('fr-FR').replace(/[\u202f\u00a0]/g, ' ')} MRU`;
export const hasPromo = (p) => p.promoPrice && p.promoPrice > 0 && p.promoPrice < p.price;

export function priceTag(parent, p, { size = 3, at = 0 } = {}) {
  const wrap = el('div', 'price', parent, { fontSize: `${size}rem` });
  if (hasPromo(p)) {
    el('span', 'old', wrap, null, fmtMru(p.price));
    el('span', 'now', wrap, null, fmtMru(p.promoPrice));
    el('span', 'off', wrap, null, `-${Math.round((1 - p.promoPrice / p.price) * 100)}%`);
  } else {
    el('span', 'only', wrap, null, fmtMru(p.price));
  }
  rise(wrap, { at, dur: 0.7, y: '1.4rem', scale: 0.96 });
  return wrap;
}

const PALETTE = { PowerPoint: ['#7c2d12', '#ea580c'], Excel: ['#14532d', '#16a34a'], Word: ['#1e3a8a', '#2563eb'], 'Pages de garde': ['#334155', '#64748b'] };

/** Dimensions (rem) d'une image de format `ratio` (largeur/hauteur) qui tient dans `box` sans déformation. */
export function fitBox(ratio, box) {
  let w = box.w;
  let h = w / ratio;
  if (h > box.h) { h = box.h; w = h * ratio; }
  return { w, h };
}

export const ratioOf = (p) => (p.w && p.h ? p.w / p.h : 16 / 10);

/**
 * Carte « diapositive » : vraie capture du produit (jamais rognée ni déformée), ou diapositive de remplacement
 * si elle manque. Dimensionnée pour tenir dans `box` (rem). Retourne { card, w, h }.
 */
export function slideCard(parent, p, box, { radius = 1.8, shine = null } = {}) {
  const { w, h } = fitBox(ratioOf(p), box);
  const card = el('div', 'card', parent, { width: `${w}rem`, height: `${h}rem`, borderRadius: `${radius}rem` });
  if (p.img) {
    el('img', '', card, null, null, { src: p.img, alt: '' });
  } else {
    const [a, b] = PALETTE[p.category] || PALETTE.PowerPoint;
    card.style.background = `linear-gradient(135deg, ${a}, ${b})`;
    el('div', 'fake', card, null, `<div class="t"></div><div class="l" style="width:80%"></div><div class="l" style="width:55%"></div><div class="b"><i></i><i></i></div>`);
  }
  if (shine != null) {
    const s = el('div', 'shine', card);
    an(s, [{ transform: 'translateX(-70%)' }, { transform: 'translateX(70%)' }], { at: shine, dur: 1.3, ease: 'inout' });
  }
  return { card, w, h };
}
