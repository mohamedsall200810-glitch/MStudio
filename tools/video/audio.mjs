/* Bande-son des vidéos : musique + effets synchronisés, SYNTHÉTISÉS par le code.
   Aucun échantillon, aucune musique tierce : tout est calculé ici → libre de droits (TikTok, Instagram, YouTube, WhatsApp…).

   • musique : tempo + sections (« lite » accroche, « full » corps, « outro » appel à l'action) → nappe, arpège, basse, batterie.
               Progression Do – Sol – La mineur – Fa, à chaque section la grille repart du premier temps.
   • effets  : repères (« cues ») posés par les scènes à l'instant exact de chaque animation. Leur hauteur suit l'accord en cours.
               types : whoosh · pop · tick · ding · chime · run · riser · impact · crash
   • voix    : lignes de voix off déjà synthétisées (voice.mjs) : égalisation, compression, puis la musique et les effets baissent
               automatiquement sous la parole (« ducking » + creux d'égalisation dans les médiums) et remontent entre les phrases.
   • mixage  : réverbération, écho, « sidechain » (la musique respire sur la grosse caisse), normalisation à ≈ −15 LUFS, limiteur.

   Utilisation : renderAudio({ duration, music, cues, voice }) → { L, R, stats } puis writeWav(fichier, L, R).
   En ligne de commande (réglage du son sans refaire la vidéo) :
     node tools/video/render.mjs promo --audio-only      # écrit tools/video/.tmp/audio/promo.{wav,json}
     node tools/video/audio.mjs tools/video/.tmp/audio/promo.json  # ré-synthétise promo.wav depuis le .json */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SR = 44100;
const TAU = Math.PI * 2;
const mtof = (m) => 440 * 2 ** ((m - 69) / 12);
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const fromDb = (d) => 10 ** (d / 20);
const toDb = (x) => 20 * Math.log10(Math.max(x, 1e-12));
const f32 = (n) => new Float32Array(n);
const bus = (n) => ({ l: f32(n), r: f32(n) });

/* Niveaux relatifs (avant normalisation finale) */
const MIX = { pad: 0.13, arp: 0.24, bass: 0.2, kick: 0.42, clap: 0.28, hat: 0.1, shaker: 0.05, echo: 0.55, reverb: 2.6 };
const LEVEL = { whoosh: 0.2, pop: 0.3, tick: 0.12, ding: 0.22, chime: 0.2, run: 0.15, riser: 0.22, impact: 0.6, crash: 0.22 };

/* Voix off : niveaux en dB, durées en secondes.
   duck / duckFx : baisse de la musique / des effets pendant la parole ; pocket : creux d'égalisation (médiums) laissé à la voix ;
   over : de combien la voix dépasse la musique abaissée (sonie mesurée pendant la parole) ; reverb : petite « pièce » autour de la voix ;
   clipLufs : sonie de chaque phrase avant mixage ; crest : écart maximal (dB) entre les crêtes et le niveau moyen de la parole ;
   lowpass : fréquence de coupure (Hz) du filtre qui retire le souffle aigu de la voix synthétique. */
export const VOICE = { duck: 8, duckFx: 6, pocket: -5, over: 10, reverb: 0.1, clipLufs: -20, crest: 9.5, lowpass: 5800, lead: 0.15, hold: 0.12, attack: 0.045, release: 0.18 };

/* ------------------------------------------------------------------ outils de synthèse */

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Filtre à variables d'état (stable quelle que soit la fréquence). Après run(x) : lp, bp (gain 1 au centre), hp. */
class SVF {
  constructor(fc = 1000, q = 0.707) {
    this.s1 = 0;
    this.s2 = 0;
    this.lp = 0;
    this.bp = 0;
    this.hp = 0;
    this.set(fc, q);
  }

  set(fc, q = 0.707) {
    const g = Math.tan((Math.PI * Math.min(fc, SR * 0.46)) / SR);
    this.k = 1 / q;
    this.a1 = 1 / (1 + g * (g + this.k));
    this.a2 = g * this.a1;
    this.a3 = g * this.a2;
  }

  run(x) {
    const v3 = x - this.s2;
    const v1 = this.a1 * this.s1 + this.a2 * v3;
    const v2 = this.s2 + this.a2 * this.s1 + this.a3 * v3;
    this.s1 = 2 * v1 - this.s1;
    this.s2 = 2 * v2 - this.s2;
    this.lp = v2;
    this.bp = this.k * v1;
    this.hp = x - this.k * v1 - v2;
    return v2;
  }
}

/** Correction « polyBLEP » : dent de scie sans repliement de fréquences. */
const blep = (t, dt) => {
  if (t < dt) {
    const x = t / dt;
    return x + x - x * x - 1;
  }
  if (t > 1 - dt) {
    const x = (t - 1) / dt;
    return x * x + x + x + 1;
  }
  return 0;
};

/** Réverbération de Schroeder/Moorer (« Freeverb ») : 8 filtres en peigne + 4 passe-tout par canal. */
class Reverb {
  constructor({ room = 0.86, damp = 0.25, spread = 23 } = {}) {
    const combs = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
    const aps = [556, 441, 341, 225];
    this.fb = room;
    this.d1 = damp;
    this.d2 = 1 - damp;
    const make = (o) => ({ c: combs.map((n) => ({ b: f32(n + o), i: 0, s: 0 })), a: aps.map((n) => ({ b: f32(n + o), i: 0 })) });
    this.L = make(0);
    this.R = make(spread);
  }

  channel(ch, x) {
    let out = 0;
    for (const c of ch.c) {
      const y = c.b[c.i];
      c.s = y * this.d2 + c.s * this.d1;
      c.b[c.i] = x + c.s * this.fb;
      if (++c.i >= c.b.length) c.i = 0;
      out += y;
    }
    for (const a of ch.a) {
      const y = a.b[a.i];
      const o = -out + y;
      a.b[a.i] = out + y * 0.5;
      if (++a.i >= a.b.length) a.i = 0;
      out = o;
    }
    return out;
  }
}

/* ------------------------------------------------------------------ harmonie et grille rythmique */

/* Do – Sol – La mineur – Fa : accords de nappe (rapprochés pour un enchaînement fluide), notes d'arpège, fondamentale de basse (MIDI). */
const CHORDS = {
  C: { root: 36, pad: [52, 55, 60, 64], arp: [72, 76, 79, 84] },
  G: { root: 43, pad: [50, 55, 59, 62], arp: [74, 79, 83, 86] },
  Am: { root: 45, pad: [52, 57, 60, 64], arp: [72, 76, 81, 84] },
  F: { root: 41, pad: [53, 57, 60, 65], arp: [72, 77, 81, 84] },
};
const CYCLE = ['C', 'G', 'Am', 'F'];
const ARP_FULL = [0, 1, 2, 1, 3, 2, 1, 2]; // note de l'arpège à chaque croche de la mesure
const BASS = { 0: 0, 3: 0, 6: 7 }; // basse en trésillo : fondamentale, fondamentale, quinte
const HAT_VEL = [0.55, 0.3, 0.45, 0.3, 0.55, 0.3, 0.45, 0.3];

/**
 * Transforme le plan { bpm, sections:[{t, kind}] } en sections datées et en accords.
 * Chaque section repart du premier temps (le « drop » tombe toujours sur un 1) ; l'accord de la dernière mesure d'une accroche est
 * Sol (dominante) pour retomber sur Do ; la conclusion enchaîne Do – Fa – Do.
 */
function buildTimeline(music, duration) {
  const beat = 60 / music.bpm;
  const secs = music.sections.map((s, i, a) => ({ ...s, t1: i + 1 < a.length ? a[i + 1].t : duration }));
  const chords = [];
  for (const s of secs) {
    const nBeats = Math.max(1, Math.round((s.t1 - s.t) / beat));
    const first = chords.length;
    if (s.kind === 'outro') {
      let b = 0;
      for (const [name, len] of [['C', 4], ['F', 2], ['C', 99]]) {
        if (b >= nBeats) break;
        const l = Math.min(len, nBeats - b);
        chords.push({ t0: s.t + b * beat, t1: s.t + (b + l) * beat, name, kind: s.kind, first: b === 0 });
        b += l;
      }
    } else {
      const nBars = Math.ceil(nBeats / 4);
      for (let k = 0; k < nBars; k++) {
        const name = s.kind === 'lite' && nBars >= 2 && k === nBars - 1 ? 'G' : CYCLE[k % 4];
        chords.push({ t0: s.t + k * 4 * beat, t1: s.t + Math.min(nBeats, k * 4 + 4) * beat, name, kind: s.kind, first: k === 0 });
      }
    }
    chords[chords.length - 1].t1 = s.t1; // jamais de trou ni de recouvrement entre sections
    void first;
  }
  return { beat, secs, chords };
}

const chordAt = (tl, t) => tl.chords.find((c) => t >= c.t0 && t < c.t1) || (t < tl.chords[0].t0 ? tl.chords[0] : tl.chords[tl.chords.length - 1]);

/** Note (Hz) d'un effet : n-ième note de l'arpège de l'accord en cours, décalée de `oct` octaves. */
function toneAt(tl, t, n, oct = 0) {
  const a = CHORDS[chordAt(tl, t).name].arp;
  const k = ((n % 4) + 4) % 4;
  return mtof(a[k] + 12 * (Math.floor(n / 4) + oct));
}

/** Fréquence de coupure de la nappe : sourde pendant l'accroche, elle s'ouvre dans la seconde qui précède le « drop ». */
function padCutoff(tl, t) {
  const si = tl.secs.findIndex((s) => t >= s.t && t < s.t1);
  const s = tl.secs[si < 0 ? tl.secs.length - 1 : si];
  if (s.kind !== 'lite') return 1700;
  const next = tl.secs[tl.secs.indexOf(s) + 1];
  if (!next) return 700;
  const x = clamp((t - (next.t - 1.2)) / 1.2, 0, 1);
  return 700 + 1000 * x * x;
}

/* ------------------------------------------------------------------ voix musicales (écrites directement dans les bus) */

function padChord(ctx, tl, c) {
  const attack = c.first && c.kind !== 'lite' ? 0.12 : 0.45;
  const release = 0.9;
  const boost = c.kind === 'lite' ? 1.15 : 1; // l'accroche doit rester bien audible : c'est ce que l'on entend en premier
  for (const m of CHORDS[c.name].pad) {
    const f = mtof(m);
    const i0 = Math.round(c.t0 * SR);
    const hold = c.t1 - c.t0;
    const len = Math.round((hold + release) * SR);
    const det = 2 ** (7 / 1200);
    const dA = f / det / SR;
    const dB = (f * det) / SR;
    let pA = ctx.rng();
    let pB = ctx.rng();
    const fl = new SVF(1000, 0.8);
    const fr = new SVF(1000, 0.8);
    for (let i = 0; i < len; i++) {
      const j = i0 + i;
      if (j >= ctx.N) break;
      const tt = i / SR;
      let e = tt < attack ? 0.5 - 0.5 * Math.cos((Math.PI * tt) / attack) : 1;
      if (tt > hold) e *= 0.5 + 0.5 * Math.cos(Math.PI * Math.min(1, (tt - hold) / release));
      if ((i & 31) === 0) {
        const fc = padCutoff(tl, c.t0 + tt);
        fl.set(fc, 0.8);
        fr.set(fc, 0.8);
      }
      const sa = 2 * pA - 1 - blep(pA, dA);
      const sb = 2 * pB - 1 - blep(pB, dB);
      pA += dA;
      if (pA >= 1) pA -= 1;
      pB += dB;
      if (pB >= 1) pB -= 1;
      const l = fl.run(sa * 0.8 + sb * 0.2) * e * MIX.pad * boost;
      const r = fr.run(sb * 0.8 + sa * 0.2) * e * MIX.pad * boost;
      ctx.bed.l[j] += l;
      ctx.bed.r[j] += r;
      ctx.rv[j] += (l + r) * 0.5 * 0.12;
    }
  }
}

/** Note d'arpège : piano électrique (synthèse FM douce) envoyée dans l'écho et la réverbération. */
function pluck(ctx, t, midi, vel, pan, boost = 1) {
  const w = (TAU * mtof(midi)) / SR;
  const i0 = Math.round(t * SR);
  const n = Math.round(1.5 * SR);
  const a = ((pan + 1) * Math.PI) / 4;
  const gl = Math.cos(a);
  const gr = Math.sin(a);
  for (let i = 0; i < n; i++) {
    const j = i0 + i;
    if (j >= ctx.N) break;
    const tt = i / SR;
    const env = (1 - Math.exp(-tt / 0.0015)) * Math.exp(-tt / 0.42) * Math.min(1, (n - i) / (0.12 * SR));
    const idx = 0.25 + Math.exp(-tt / 0.16);
    const tine = 0.8 * Math.exp(-tt / 0.012) * Math.sin(w * 14 * i);
    const s = Math.sin(w * i + idx * Math.sin(w * i) + tine) * env * vel * MIX.arp * boost;
    ctx.bed.l[j] += s * gl;
    ctx.bed.r[j] += s * gr;
    ctx.dl[j] += s * 0.7;
    ctx.rv[j] += s * 0.18;
  }
}

function bassNote(ctx, t, dur, midi, vel) {
  const w = (TAU * mtof(midi)) / SR;
  const i0 = Math.round(t * SR);
  const len = Math.round((dur + 0.12) * SR);
  let ph = 0;
  for (let i = 0; i < len; i++) {
    const j = i0 + i;
    if (j >= ctx.N) break;
    const tt = i / SR;
    let env = Math.min(1, tt / 0.008);
    env *= tt < dur ? Math.exp(-tt / 0.9) : Math.exp(-dur / 0.9) * Math.exp(-(tt - dur) / 0.04);
    ph += w;
    const raw = Math.sin(ph) * 0.6 + Math.sin(2 * ph + 0.4) * 0.5 + Math.sin(3 * ph + 0.9) * 0.28 + Math.sin(4 * ph + 1.3) * 0.1;
    const s = Math.tanh(1.6 * raw) * env * vel * MIX.bass;
    ctx.bed.l[j] += s;
    ctx.bed.r[j] += s;
  }
}

function kick(ctx, t, vel) {
  const i0 = Math.round(t * SR);
  const n = Math.round(0.42 * SR);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const j = i0 + i;
    if (j >= ctx.N) break;
    const tt = i / SR;
    ph += (TAU * (58 + 130 * Math.exp(-tt / 0.028))) / SR;
    let s = Math.sin(ph) * Math.exp(-tt / 0.1) * (1 - Math.exp(-tt / 0.0008));
    s += (ctx.rng() * 2 - 1) * Math.exp(-tt / 0.0025) * 0.22;
    s = Math.tanh(s * 1.8) * 0.9 * vel * MIX.kick * Math.min(1, (n - i) / (0.02 * SR));
    ctx.drums.l[j] += s;
    ctx.drums.r[j] += s;
  }
}

function clap(ctx, t, vel) {
  const i0 = Math.round(t * SR);
  const n = Math.round(0.32 * SR);
  const bp = new SVF(1500, 1.1);
  const hp = new SVF(500, 0.7);
  for (let i = 0; i < n; i++) {
    const j = i0 + i;
    if (j >= ctx.N) break;
    const tt = i / SR;
    let env = 0;
    for (const o of [0, 0.011, 0.022]) if (tt >= o) env += Math.exp(-(tt - o) / 0.003) * 0.7;
    if (tt >= 0.032) env += Math.exp(-(tt - 0.032) / 0.07) * 0.8;
    hp.run(ctx.rng() * 2 - 1);
    bp.run(hp.hp);
    const s = bp.bp * env * vel * MIX.clap * Math.min(1, (n - i) / (0.03 * SR));
    ctx.drums.l[j] += s;
    ctx.drums.r[j] += s;
    ctx.rv[j] += s * 0.25;
  }
}

function hat(ctx, t, vel, open, pan) {
  const i0 = Math.round(t * SR);
  const n = Math.round((open ? 0.38 : 0.07) * SR);
  const tau = open ? 0.09 : 0.012;
  const a = ((pan + 1) * Math.PI) / 4;
  const gl = Math.cos(a);
  const gr = Math.sin(a);
  const f = new SVF(7500, 0.8);
  for (let i = 0; i < n; i++) {
    const j = i0 + i;
    if (j >= ctx.N) break;
    const tt = i / SR;
    f.run(ctx.rng() * 2 - 1);
    const s = f.hp * Math.exp(-tt / tau) * (1 - Math.exp(-tt / 0.0006)) * vel * MIX.hat * (open ? 0.8 : 1) * Math.min(1, (n - i) / (0.015 * SR));
    ctx.drums.l[j] += s * gl;
    ctx.drums.r[j] += s * gr;
  }
}

function shaker(ctx, t, vel, pan) {
  const i0 = Math.round(t * SR);
  const n = Math.round(0.05 * SR);
  const a = ((pan + 1) * Math.PI) / 4;
  const f = new SVF(8500, 0.8);
  for (let i = 0; i < n; i++) {
    const j = i0 + i;
    if (j >= ctx.N) break;
    const tt = i / SR;
    f.run(ctx.rng() * 2 - 1);
    const s = f.hp * Math.exp(-tt / 0.009) * (1 - Math.exp(-tt / 0.002)) * vel * MIX.shaker;
    ctx.drums.l[j] += s * Math.cos(a);
    ctx.drums.r[j] += s * Math.sin(a);
  }
}

/** Écrit toute la musique : nappes (par accord) puis motifs rythmiques (grille ancrée au début de chaque section). */
function renderMusic(ctx, tl) {
  const { beat, secs, chords } = tl;
  const half = beat / 2;
  for (const c of chords) padChord(ctx, tl, c);
  secs.forEach((s, si) => {
    const next = secs[si + 1];
    const rollFrom = next ? next.t - 1.2 : Infinity; // roulement de charleston avant le drop
    const nE = Math.floor((s.t1 - s.t) / half + 1e-6);
    for (let e = 0; e < nE; e++) {
      const t = s.t + e * half;
      const idx = e % 8;
      const bar = Math.floor(e / 8);
      const C = CHORDS[chordAt(tl, t).name];
      const side = e % 2 ? 0.35 : -0.35;
      if (s.kind === 'lite') {
        pluck(ctx, t, C.arp[ARP_FULL[idx]], idx === 0 ? 0.95 : idx % 2 ? 0.4 : 0.6, side, 0.9);
        if (idx % 2 === 0 && t < rollFrom - 1e-6) hat(ctx, t, 0.4, false, side * 0.6);
        continue;
      }
      pluck(ctx, t, C.arp[ARP_FULL[idx]], idx === 0 ? 1 : idx === 4 ? 0.85 : idx % 2 ? 0.5 : 0.7, side);
      const bn = BASS[idx];
      if (bn !== undefined) bassNote(ctx, t, (idx === 6 ? 2 : 3) * half * 0.94, C.root + bn, idx === 0 ? 1 : 0.85);
      if (s.kind === 'full' || bar === 0) {
        if (idx % 2 === 0) {
          kick(ctx, t, idx === 0 ? 1 : 0.85);
          ctx.kicks.push(t);
        }
        if (idx === 2 || idx === 6) clap(ctx, t, 1);
        hat(ctx, t, idx === 7 ? 0.6 : HAT_VEL[idx], idx === 7, idx % 2 ? 0.25 : -0.25);
        if (idx !== 7) shaker(ctx, t + half / 2, idx % 2 ? 0.8 : 0.5, idx % 2 ? -0.3 : 0.3);
      }
    }
    if (next) {
      for (let k = 0; k < 8; k++) {
        const t = rollFrom + (k * beat) / 4;
        if (t >= s.t) hat(ctx, t, 0.25 + 0.6 * (k / 7), false, k % 2 ? 0.25 : -0.25);
      }
    }
  });
}

/** La musique « respire » : elle baisse d'un coup à chaque grosse caisse puis remonte (effet « sidechain »). */
function duck(ctx, depth = 0.5, tau = 0.2) {
  const g = f32(ctx.N).fill(1);
  const len = Math.round(tau * 5 * SR);
  for (const t of ctx.kicks) {
    const i0 = Math.round(t * SR);
    for (let i = 0; i < len; i++) {
      const j = i0 + i;
      if (j >= ctx.N) break;
      const tt = i / SR;
      const d = 1 - depth * (1 - Math.exp(-tt / 0.003)) * Math.exp(-tt / tau);
      if (d < g[j]) g[j] = d;
    }
  }
  for (let i = 0; i < ctx.N; i++) {
    ctx.bed.l[i] *= g[i];
    ctx.bed.r[i] *= g[i];
  }
}

/** Écho « ping-pong » (une croche pointée), alimenté par l'arpège. */
function pingPong(src, N, time, fb = 0.38, a = 0.45) {
  const D = Math.round(time * SR);
  const bl = f32(D);
  const br = f32(D);
  const L = f32(N);
  const R = f32(N);
  let lpl = 0;
  let lpr = 0;
  let w = 0;
  for (let i = 0; i < N; i++) {
    const dl = bl[w];
    const dr = br[w];
    L[i] = dl;
    R[i] = dr;
    lpl += a * (dl - lpl);
    lpr += a * (dr - lpr);
    bl[w] = src[i] + fb * lpr;
    br[w] = fb * lpl;
    if (++w >= D) w = 0;
  }
  return [L, R];
}

function reverbBus(src, N) {
  const rv = new Reverb();
  const hp = new SVF(260, 0.7);
  const lp = new SVF(9000, 0.7);
  const L = f32(N);
  const R = f32(N);
  for (let i = 0; i < N; i++) {
    hp.run(src[i]);
    lp.run(hp.hp);
    const x = lp.lp * 0.015;
    L[i] = rv.channel(rv.L, x);
    R[i] = rv.channel(rv.R, x);
  }
  return [L, R];
}

/* ------------------------------------------------------------------ effets sonores (générés puis normalisés à un niveau cible) */

function genWhoosh(rng, dur, up, peakAt) {
  const n = Math.round(dur * SR);
  const L = f32(n);
  const R = f32(n);
  const fl = new SVF(500, 1.4);
  const fr = new SVF(500, 1.4);
  const p = Math.log(0.5) / Math.log(peakAt);
  for (let i = 0; i < n; i++) {
    const x = i / n;
    if ((i & 15) === 0) {
      const fc = up ? 250 * 24 ** x : 6000 * (1 / 24) ** x;
      fl.set(fc, 1.4);
      fr.set(fc * 1.05, 1.4);
    }
    const env = Math.sin(Math.PI * x ** p);
    fl.run(rng() * 2 - 1);
    fr.run(rng() * 2 - 1);
    L[i] = fl.bp * env;
    R[i] = fr.bp * env;
  }
  return [L, R];
}

function genPop(f) {
  const n = Math.round(0.3 * SR);
  const L = f32(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const tt = i / SR;
    ph += (TAU * f * (1 - 0.45 * Math.exp(-tt / 0.018))) / SR;
    L[i] = (Math.sin(ph) + 0.22 * Math.sin(2 * ph)) * (1 - Math.exp(-tt / 0.002)) * Math.exp(-tt / 0.07);
  }
  return [L, L];
}

function genTick(rng, f) {
  const n = Math.round(0.06 * SR);
  const L = f32(n);
  const bp = new SVF(4500, 2);
  for (let i = 0; i < n; i++) {
    const tt = i / SR;
    bp.run(rng() * 2 - 1);
    L[i] = (bp.bp * Math.exp(-tt / 0.004) * 0.7 + Math.sin(TAU * f * tt) * Math.exp(-tt / 0.012) * 0.6) * (1 - Math.exp(-tt / 0.0004));
  }
  return [L, L];
}

const BELL = [[1, 1, 1], [2, 0.28, 0.55], [2.76, 0.22, 0.32], [4.17, 0.1, 0.2], [5.4, 0.06, 0.12]]; // [rapport, amplitude, durée relative]
function genBell(f, decay) {
  const n = Math.round(Math.min(3.2, decay * 3.4) * SR);
  const L = f32(n);
  for (const [ratio, amp, dr] of BELL) {
    const fr = f * ratio;
    if (fr > 16000) continue;
    const w = (TAU * fr) / SR;
    for (let i = 0; i < n; i++) {
      const tt = i / SR;
      L[i] += Math.sin(w * i) * amp * (1 - Math.exp(-tt / 0.0015)) * Math.exp(-tt / (decay * dr));
    }
  }
  return [L, L];
}

function genImpact(rng) {
  const n = Math.round(1.7 * SR);
  const L = f32(n);
  const R = f32(n);
  const fl = new SVF(2000, 0.8);
  const fr = new SVF(2000, 0.8);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const tt = i / SR;
    ph += (TAU * (38 + 80 * Math.exp(-tt / 0.1))) / SR;
    const sub = Math.sin(ph) * Math.exp(-tt / 0.45);
    if ((i & 15) === 0) {
      const fc = 220 + 2400 * Math.exp(-tt / 0.2);
      fl.set(fc, 0.8);
      fr.set(fc, 0.8);
    }
    fl.run(rng() * 2 - 1);
    fr.run(rng() * 2 - 1);
    const env = Math.exp(-tt / 0.3) * 0.55;
    const click = Math.exp(-tt / 0.003) * 0.4;
    L[i] = sub + fl.lp * env + (rng() * 2 - 1) * click;
    R[i] = sub + fr.lp * env + (rng() * 2 - 1) * click;
  }
  return [L, R];
}

function genRiser(rng, dur) {
  const n = Math.round(dur * SR);
  const L = f32(n);
  const R = f32(n);
  const fl = new SVF(300, 1.5);
  const fr = new SVF(300, 1.5);
  let ph = 0;
  const cut = Math.round(0.03 * SR); // coupure nette juste avant l'impact qui suit
  for (let i = 0; i < n; i++) {
    const x = i / n;
    if ((i & 15) === 0) {
      const fc = 300 * 30 ** x;
      fl.set(fc, 1.5);
      fr.set(fc * 1.04, 1.5);
    }
    ph += (TAU * 220 * 8 ** x) / SR;
    const env = x ** 2.2 * (i > n - cut ? (n - i) / cut : 1);
    fl.run(rng() * 2 - 1);
    fr.run(rng() * 2 - 1);
    const tone = Math.sin(ph) * 0.12;
    L[i] = (fl.bp + tone) * env;
    R[i] = (fr.bp + tone) * env;
  }
  return [L, R];
}

function genCrash(rng) {
  const n = Math.round(2.2 * SR);
  const L = f32(n);
  const R = f32(n);
  const hl = new SVF(3800, 0.7);
  const hr = new SVF(3800, 0.7);
  const parts = [3180, 4730, 6330, 8910].map((f) => ({ w: (TAU * f) / SR, p: rng() * TAU }));
  for (let i = 0; i < n; i++) {
    const tt = i / SR;
    hl.run(rng() * 2 - 1);
    hr.run(rng() * 2 - 1);
    const env = (1 - Math.exp(-tt / 0.001)) * Math.exp(-tt / 0.55);
    let metal = 0;
    for (const p of parts) metal += Math.sin(p.w * i + p.p);
    metal *= 0.06 * Math.exp(-tt / 0.3);
    L[i] = hl.hp * env + metal;
    R[i] = hr.hp * env + metal;
  }
  return [L, R];
}

/** Normalise un effet à `peak` puis l'ajoute au bus d'effets à l'instant t (+ envoi réverbération). */
function place(ctx, t, [L, R], peak, { rv = 0.2, gain = 1 } = {}) {
  let m = 0;
  for (let i = 0; i < L.length; i++) m = Math.max(m, Math.abs(L[i]), Math.abs(R[i]));
  if (m < 1e-9) return;
  const g = (peak * gain) / m;
  const i0 = Math.round(t * SR);
  const fade = Math.min(L.length >> 1, Math.round(0.04 * SR));
  for (let i = 0; i < L.length; i++) {
    const j = i0 + i;
    if (j < 0) continue;
    if (j >= ctx.N) break;
    const k = L.length - i < fade ? (L.length - i) / fade : 1;
    const l = L[i] * g * k;
    const r = R[i] * g * k;
    ctx.fx.l[j] += l;
    ctx.fx.r[j] += r;
    ctx.rv[j] += (l + r) * 0.5 * rv;
  }
}

function renderCues(ctx, tl, cues) {
  for (const c of cues) {
    const t = c.t;
    const gain = c.gain ?? 1;
    const n = c.n ?? 0;
    switch (c.type) {
      case 'whoosh': place(ctx, t, genWhoosh(ctx.rng, c.dur ?? 0.55, c.dir !== 'down', c.peak ?? 0.5), LEVEL.whoosh, { gain, rv: 0.2 }); break;
      case 'pop': place(ctx, t, genPop(toneAt(tl, t, n, c.oct ?? 0)), LEVEL.pop, { gain, rv: 0.25 }); break;
      case 'tick': place(ctx, t, genTick(ctx.rng, toneAt(tl, t, n, c.oct ?? 2)), LEVEL.tick, { gain, rv: 0.1 }); break;
      case 'ding': place(ctx, t, genBell(toneAt(tl, t, n, c.oct ?? 1), 1.0), LEVEL.ding, { gain, rv: 0.35 }); break;
      case 'chime': place(ctx, t, genBell(toneAt(tl, t, n, c.oct ?? 1), 1.5), LEVEL.chime, { gain, rv: 0.5 }); break;
      case 'run': {
        const count = c.count ?? 4;
        for (let k = 0; k < count; k++) {
          const tk = t + k * (c.step ?? 0.12);
          place(ctx, tk, genBell(toneAt(tl, tk, n + k, c.oct ?? 1), 0.45), LEVEL.run, { gain, rv: 0.4 });
        }
        break;
      }
      case 'riser': place(ctx, t, genRiser(ctx.rng, c.dur ?? 1.2), LEVEL.riser, { gain, rv: 0.15 }); break;
      case 'impact': place(ctx, t, genImpact(ctx.rng), LEVEL.impact, { gain, rv: 0.3 }); break;
      case 'crash': place(ctx, t, genCrash(ctx.rng), LEVEL.crash, { gain, rv: 0.2 }); break;
      default: throw new Error(`Type de repère sonore inconnu : ${c.type}`);
    }
  }
}

/* ------------------------------------------------------------------ mesure (LUFS, BS.1770), limiteur, fichier WAV */

function biquad(x, b, a) {
  const y = f32(x.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b[0] * x[i] + b[1] * x1 + b[2] * x2 - a[1] * y1 - a[2] * y2;
    x2 = x1;
    x1 = x[i];
    y2 = y1;
    y1 = v;
    y[i] = v;
  }
  return y;
}

/** Étagère aiguë (formules RBJ) : coefficients { b, a } normalisés. */
function highShelf(fc, gainDb, Q, fs) {
  const A = 10 ** (gainDb / 40);
  const w0 = (2 * Math.PI * fc) / fs;
  const alpha = Math.sin(w0) / (2 * Q);
  const c = Math.cos(w0);
  const sA = Math.sqrt(A);
  const a0 = A + 1 - (A - 1) * c + 2 * sA * alpha;
  return {
    b: [(A * (A + 1 + (A - 1) * c + 2 * sA * alpha)) / a0, (-2 * A * (A - 1 + (A + 1) * c)) / a0, (A * (A + 1 + (A - 1) * c - 2 * sA * alpha)) / a0],
    a: [1, (2 * (A - 1 - (A + 1) * c)) / a0, (A + 1 - (A - 1) * c - 2 * sA * alpha) / a0],
  };
}

/** Pondération K de la recommandation BS.1770 (coefficients recalculés pour la fréquence d'échantillonnage, comme libebur128). */
function kWeighting(fs) {
  const f0 = 1681.974450955533;
  const G = 3.999843853973347;
  const Q = 0.7071752369554196;
  const K = Math.tan((Math.PI * f0) / fs);
  const Vh = 10 ** (G / 20);
  const Vb = Vh ** 0.4996667741545416;
  const a0 = 1 + K / Q + K * K;
  const shelf = {
    b: [(Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0],
    a: [1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0],
  };
  const Kh = Math.tan((Math.PI * 38.13547087613982) / fs);
  const Qh = 0.5003270373253953;
  const a0h = 1 + Kh / Qh + Kh * Kh;
  const high = { b: [1, -2, 1], a: [1, (2 * (Kh * Kh - 1)) / a0h, (1 - Kh / Qh + Kh * Kh) / a0h] };
  return [shelf, high];
}

/** Sonie intégrée (LUFS) d'un signal stéréo, mesurée comme ffmpeg/ebur128 : filtre K, blocs de 400 ms, double seuillage. */
export function measureLufs(L, R) {
  const [s, h] = kWeighting(SR);
  const kl = biquad(biquad(L, s.b, s.a), h.b, h.a);
  const kr = biquad(biquad(R, s.b, s.a), h.b, h.a);
  const win = Math.round(0.4 * SR);
  const step = Math.round(0.1 * SR);
  const blocks = [];
  for (let i = 0; i + win <= L.length; i += step) {
    let zl = 0;
    let zr = 0;
    for (let k = i; k < i + win; k++) {
      zl += kl[k] * kl[k];
      zr += kr[k] * kr[k];
    }
    blocks.push((zl + zr) / win);
  }
  const loud = (z) => -0.691 + 10 * Math.log10(Math.max(z, 1e-12));
  const mean = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
  const g1 = blocks.filter((z) => loud(z) > -70);
  if (!g1.length) return -Infinity;
  const gate = loud(mean(g1)) - 10;
  const g2 = g1.filter((z) => loud(z) > gate);
  return loud(mean(g2.length ? g2 : g1));
}

/** Minimum glissant sur [i−W, i+W] (file à double entrée). */
function slidingMin(x, W) {
  const N = x.length;
  const out = f32(N);
  const dq = new Int32Array(N + 1);
  let head = 0;
  let tail = 0;
  let nextIdx = 0;
  for (let i = 0; i < N; i++) {
    const hi = Math.min(N - 1, i + W);
    while (nextIdx <= hi) {
      while (tail > head && x[dq[tail - 1]] >= x[nextIdx]) tail--;
      dq[tail++] = nextIdx++;
    }
    while (dq[head] < i - W) head++;
    out[i] = x[dq[head]];
  }
  return out;
}

/** Limiteur « look-ahead » hors ligne : jamais au-dessus de `ceil`, attaque anticipée et relâchement progressif. */
function limit(L, R, ceil, look = 0.004, release = 0.12) {
  const N = L.length;
  const W = Math.round(look * SR);
  const need = f32(N);
  for (let i = 0; i < N; i++) {
    const p = Math.max(Math.abs(L[i]), Math.abs(R[i]));
    need[i] = p > ceil ? ceil / p : 1;
  }
  const gmin = slidingMin(need, W);
  const pre = new Float64Array(N + 1);
  for (let i = 0; i < N; i++) pre[i + 1] = pre[i] + gmin[i];
  const rc = 1 - Math.exp(-1 / (release * SR));
  const oL = f32(N);
  const oR = f32(N);
  let g = 1;
  let minG = 1;
  let sumRed = 0;
  for (let i = 0; i < N; i++) {
    const a = Math.max(0, i - W);
    const b = Math.min(N - 1, i + W);
    const target = (pre[b + 1] - pre[a] + (a === 0 ? (W - i) * gmin[0] : 0) + (b === N - 1 ? (i + W - (N - 1)) * gmin[N - 1] : 0)) / (2 * W + 1);
    g = target < g ? target : g + (target - g) * rc;
    if (g > target) g = target;
    oL[i] = L[i] * g;
    oR[i] = R[i] * g;
    if (g < minG) minG = g;
    sumRed += 1 - g;
  }
  limit.last = { maxReductionDb: -toDb(minG), meanReductionDb: -toDb(1 - sumRed / N) };
  return [oL, oR];
}

export function writeWav(file, L, R) {
  const n = L.length;
  const buf = Buffer.alloc(44 + n * 4);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * 4, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    buf.writeInt16LE(Math.round(clamp(L[i], -1, 1) * 32767), 44 + i * 4);
    buf.writeInt16LE(Math.round(clamp(R[i], -1, 1) * 32767), 46 + i * 4);
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buf);
}

/* ------------------------------------------------------------------ voix off */

/** Égaliseur « cloche » (formules RBJ). */
function peaking(fc, gainDb, Q, fs) {
  const A = 10 ** (gainDb / 40);
  const w0 = (2 * Math.PI * fc) / fs;
  const alpha = Math.sin(w0) / (2 * Q);
  const c = Math.cos(w0);
  const a0 = 1 + alpha / A;
  return { b: [(1 + alpha * A) / a0, (-2 * c) / a0, (1 - alpha * A) / a0], a: [1, (-2 * c) / a0, (1 - alpha / A) / a0] };
}

/** Rééchantillonnage par sinus cardinal fenêtré (Blackman, 24 points de chaque côté) : 22,05 kHz → 44,1 kHz sans repliement. */
function resample(x, from, to, half = 24) {
  if (from === to) return Float32Array.from(x);
  const ratio = to / from;
  const n = Math.round(x.length * ratio);
  const fc = Math.min(1, ratio) * 0.98; // coupure en fraction de la fréquence de Nyquist d'entrée
  const kernels = new Map();
  const kernel = (frac) => {
    const key = frac.toFixed(5);
    let k = kernels.get(key);
    if (!k) {
      k = f32(2 * half);
      for (let j = 0; j < 2 * half; j++) {
        const u = frac - (j - half + 1); // distance (en échantillons d'entrée) au point k = i0 − half + 1 + j
        const z = u / half;
        const w = Math.abs(z) < 1 ? 0.42 + 0.5 * Math.cos(Math.PI * z) + 0.08 * Math.cos(2 * Math.PI * z) : 0;
        const a = Math.PI * fc * u;
        k[j] = (Math.abs(u) < 1e-9 ? fc : Math.sin(a) / (Math.PI * u)) * w;
      }
      kernels.set(key, k);
    }
    return k;
  };
  const y = f32(n);
  for (let i = 0; i < n; i++) {
    const p = i / ratio;
    const i0 = Math.floor(p);
    const k = kernel(p - i0);
    let acc = 0;
    for (let j = 0; j < 2 * half; j++) {
      const idx = i0 - half + 1 + j;
      if (idx >= 0 && idx < x.length) acc += x[idx] * k[j];
    }
    y[i] = acc;
  }
  return y;
}

/** Compresseur : détecteur de crête lissé (dB), genou doux. Resserre la dynamique de la voix pour qu'elle reste lisible sous la musique. */
function compress(x, { thr = -19, ratio = 3, knee = 8, attack = 0.003, release = 0.11 } = {}) {
  const y = f32(x.length);
  const ca = Math.exp(-1 / (attack * SR));
  const cr = Math.exp(-1 / (release * SR));
  let env = -120;
  for (let i = 0; i < x.length; i++) {
    const lv = toDb(Math.abs(x[i]));
    env = lv > env ? ca * env + (1 - ca) * lv : cr * env + (1 - cr) * lv;
    const over = env - thr;
    let gr = 0;
    if (over > knee / 2) gr = over * (1 - 1 / ratio);
    else if (over > -knee / 2) gr = ((over + knee / 2) ** 2 / (2 * knee)) * (1 - 1 / ratio);
    y[i] = x[i] * fromDb(-gr);
  }
  return y;
}

/** Niveau efficace (dBFS) de la parole seule : trames de 50 ms à moins de 25 dB de la plus forte (les pauses ne comptent pas). */
function activeRmsDb(x) {
  const w = Math.round(0.05 * SR);
  const fr = [];
  for (let i = 0; i + w <= x.length; i += w) {
    let z = 0;
    for (let k = i; k < i + w; k++) z += x[k] * x[k];
    fr.push(z / w);
  }
  if (!fr.length) return -120;
  const keep = fr.filter((v) => v > Math.max(...fr) * 10 ** -2.5);
  return 10 * Math.log10(Math.max(keep.reduce((a, b) => a + b, 0) / keep.length, 1e-12));
}

/** Ramène un clip mono à une sonie donnée (LUFS, mesurée comme un signal stéréo identique des deux côtés). */
function normalizeClip(x, lufs) {
  const l = measureLufs(x, x);
  if (!Number.isFinite(l)) return x;
  const g = fromDb(lufs - l);
  for (let i = 0; i < x.length; i++) x[i] *= g;
  return x;
}

/** Traitement d'une phrase : rééchantillonnage, coupe-bas, couleur (moins de « boîte », plus de présence), compression, limiteur de crêtes. */
export function voiceChain(samples, sampleRate) {
  let x = resample(samples, sampleRate, SR);
  const h1 = new SVF(90, 0.707);
  const h2 = new SVF(90, 0.707);
  for (let i = 0; i < x.length; i++) {
    h1.run(x[i]);
    h2.run(h1.hp);
    x[i] = h2.hp;
  }
  for (const f of [peaking(260, -2, 0.9, SR), peaking(3000, 3, 0.9, SR)]) x = biquad(x, f.b, f.a);
  // la voix synthétique contient un souffle de vocodeur entre 6 et 10 kHz, 10 à 14 dB au-dessus d’une voix naturelle : passe-bas d’ordre 6 (Butterworth)
  for (const q of [0.5176, 0.7071, 1.9319]) {
    const lp = new SVF(VOICE.lowpass, q);
    for (let i = 0; i < x.length; i++) x[i] = lp.run(x[i]);
  }
  normalizeClip(x, VOICE.clipLufs);
  x = compress(x);
  normalizeClip(x, VOICE.clipLufs);
  // limiteur de crêtes : les consonnes explosives (p, t, k) dépassent la voix de 15 dB et feraient « pomper » le limiteur général
  const [y] = limit(x, x, fromDb(activeRmsDb(x) + VOICE.crest), 0.003, 0.05);
  return normalizeClip(y, VOICE.clipLufs);
}

/** Pose toutes les phrases sur une piste mono. Refuse les phrases qui débordent de la vidéo ou se chevauchent. */
function prepareVoice(clips, N, duration) {
  const dry = f32(N);
  const ranges = [];
  let prevEnd = -Infinity;
  for (const c of clips.slice().sort((a, b) => a.t - b.t)) {
    const x = voiceChain(c.samples, c.sampleRate);
    const dur = x.length / SR;
    const label = `« ${c.text ?? ''} »`;
    if (c.t + dur > duration + 0.02) throw new Error(`Voix off trop longue : ${label} se termine à ${(c.t + dur).toFixed(2)} s, la vidéo dure ${duration.toFixed(2)} s.`);
    if (c.t < prevEnd - 0.05) throw new Error(`Deux paroles se chevauchent à ${c.t.toFixed(2)} s : ${label}.`);
    prevEnd = c.t + dur;
    const i0 = Math.round(c.t * SR);
    for (let i = 0; i < x.length && i0 + i < N; i++) dry[i0 + i] += x[i];
    ranges.push([c.t, c.t + dur]);
  }
  return { dry, ranges };
}

/** Courbe 0 → 1 « la voix parle (ou va parler) » : monte un peu avant la phrase, redescend doucement après. */
function speechGate(ranges, N) {
  const raw = new Uint8Array(N);
  for (const [a, b] of ranges) raw.fill(1, Math.max(0, Math.round((a - VOICE.lead) * SR)), Math.min(N, Math.round((b + VOICE.hold) * SR)));
  const ca = 1 - Math.exp(-1 / (VOICE.attack * SR));
  const cr = 1 - Math.exp(-1 / (VOICE.release * SR));
  const g = f32(N);
  let y = 0;
  for (let i = 0; i < N; i++) {
    y += (raw[i] - y) * (raw[i] > y ? ca : cr);
    g[i] = y;
  }
  return g;
}

/** Sonie (LUFS, pondération K) mesurée uniquement pendant les paroles. */
function speechLoudness(L, R, ranges) {
  const [s, h] = kWeighting(SR);
  const kl = biquad(biquad(L, s.b, s.a), h.b, h.a);
  const kr = biquad(biquad(R, s.b, s.a), h.b, h.a);
  let z = 0;
  let n = 0;
  for (const [a, b] of ranges) {
    const i1 = Math.min(L.length, Math.round(b * SR));
    for (let i = Math.max(0, Math.round(a * SR)); i < i1; i++) {
      z += kl[i] * kl[i] + kr[i] * kr[i];
      n++;
    }
  }
  return -0.691 + 10 * Math.log10(Math.max(z / Math.max(n, 1), 1e-12));
}

/* ------------------------------------------------------------------ assemblage */

/**
 * Synthétise la bande-son d'une vidéo de `duration` secondes.
 * @param {{ duration:number, music:{bpm:number, sections:{t:number, kind:'lite'|'full'|'outro'}[]}, cues:{t:number, type:string}[],
 *           voice?:{t:number, samples:Float32Array, sampleRate:number, text?:string}[],
 *           seed?:number, target?:number, ceiling?:number, fadeOut?:number, debug?:boolean }} o
 *   voice : phrases déjà synthétisées (voice.mjs), la parole démarre exactement à `t`.
 * @returns {{ L:Float32Array, R:Float32Array, stats:object }}
 */
export function renderAudio({ duration, music, cues = [], voice = [], seed = 7, target = -15, ceiling = -2.5, fadeOut = 1.2, debug = false }) {
  if (!music || !music.sections?.length) throw new Error('Plan musical manquant (music({ bpm, sections }) dans la scène).');
  const N = Math.round(duration * SR);
  const ctx = { N, rng: mulberry32(seed), bed: bus(N), drums: bus(N), fx: bus(N), rv: f32(N), dl: f32(N), kicks: [] };
  const tl = buildTimeline(music, duration);
  renderMusic(ctx, tl);
  duck(ctx);
  const [eL, eR] = pingPong(ctx.dl, N, tl.beat * 0.75);
  const echo = bus(N);
  for (let i = 0; i < N; i++) {
    echo.l[i] = eL[i] * MIX.echo;
    echo.r[i] = eR[i] * MIX.echo;
    ctx.rv[i] += (eL[i] + eR[i]) * 0.5 * 0.2;
  }
  renderCues(ctx, tl, cues);
  const [wL, wR] = reverbBus(ctx.rv, N);

  // la musique baisse sous la parole (les effets, un peu moins : ils portent les temps forts de l'image)
  const vox = voice.length ? prepareVoice(voice, N, duration) : null;
  const gate = vox ? speechGate(vox.ranges, N) : null;
  const dM = fromDb(-VOICE.duck) - 1;
  const dF = fromDb(-VOICE.duckFx) - 1;
  const L = f32(N);
  const R = f32(N);
  for (let i = 0; i < N; i++) {
    const gm = gate ? 1 + dM * gate[i] : 1;
    const gf = gate ? 1 + dF * gate[i] : 1;
    L[i] = (ctx.bed.l[i] + ctx.drums.l[i] + echo.l[i] + wL[i] * MIX.reverb) * gm + ctx.fx.l[i] * gf;
    R[i] = (ctx.bed.r[i] + ctx.drums.r[i] + echo.r[i] + wR[i] * MIX.reverb) * gm + ctx.fx.r[i] * gf;
  }
  // coupe les infra-graves (inaudibles sur téléphone, ils ne font que manger de la marge) et toute composante continue
  const hl = new SVF(28, 0.7);
  const hr = new SVF(28, 0.7);
  for (let i = 0; i < N; i++) {
    hl.run(L[i]);
    hr.run(R[i]);
    L[i] = hl.hp;
    R[i] = hr.hp;
  }

  // léger renfort des aigus : les haut-parleurs de téléphone en manquent
  const sh = highShelf(3200, 3, 0.7, SR);
  const L2 = biquad(L, sh.b, sh.a);
  const R2 = biquad(R, sh.b, sh.a);
  L.set(L2);
  R.set(R2);

  // sous la parole, creux dans les médiums de la musique (la zone d'intelligibilité de la voix)
  if (gate) {
    const pk = peaking(2200, VOICE.pocket, 0.8, SR);
    const cL = biquad(L, pk.b, pk.a);
    const cR = biquad(R, pk.b, pk.a);
    for (let i = 0; i < N; i++) {
      L[i] += (cL[i] - L[i]) * gate[i];
      R[i] += (cR[i] - R[i]) * gate[i];
    }
  }

  // fondu de sortie de la musique (la voix, elle, va toujours au bout de sa phrase)
  const fo = Math.round(Math.min(fadeOut, duration / 2) * SR);
  for (let i = 0; i < fo; i++) {
    const g = 0.5 + 0.5 * Math.cos((Math.PI * i) / fo);
    L[N - fo + i] *= g;
    R[N - fo + i] *= g;
  }

  // la voix, centrée, 8,5 dB au-dessus de la musique abaissée (mesure pendant la parole)
  let voiceStats = null;
  if (vox) {
    const musicLufs = speechLoudness(L, R, vox.ranges);
    const dryLufs = speechLoudness(vox.dry, vox.dry, vox.ranges);
    const g = fromDb(musicLufs + VOICE.over - dryLufs);
    const [vrL, vrR] = reverbBus(vox.dry, N);
    for (let i = 0; i < N; i++) {
      L[i] += (vox.dry[i] + vrL[i] * VOICE.reverb) * g;
      R[i] += (vox.dry[i] + vrR[i] * VOICE.reverb) * g;
    }
    voiceStats = { lines: vox.ranges.length, musicLufsDuringSpeech: musicLufs, voiceGainDb: toDb(g), spokenSeconds: vox.ranges.reduce((a, [x, y]) => a + y - x, 0) };
  }

  // normalisation à la sonie cible, puis limiteur (target: null = signal brut, utile aux tests)
  const ceilLin = fromDb(ceiling);
  let gain = 1;
  let out = [L, R];
  let lufs = measureLufs(L, R);
  if (target !== null) {
    for (let it = 0; it < 5; it++) {
      gain *= fromDb(target - lufs);
      out = limit(L.map((v) => v * gain), R.map((v) => v * gain), ceilLin);
      lufs = measureLufs(out[0], out[1]);
      if (Math.abs(lufs - target) < 0.2) break; // le limiteur « mange » une partie du gain : on insiste d'autant
    }
  }
  const [oL, oR] = out;

  // fondu d'entrée de 4 ms (pas de clic) et de 25 ms à la toute fin (la voix s'est éteinte d'elle-même)
  const fi = Math.round(0.004 * SR);
  for (let i = 0; i < fi; i++) {
    const g = i / fi;
    oL[i] *= g;
    oR[i] *= g;
  }
  const fe = Math.round(0.025 * SR);
  for (let i = 0; i < fe; i++) {
    const g = i / fe;
    oL[N - 1 - i] *= g;
    oR[N - 1 - i] *= g;
  }

  let peak = 0;
  let dc = 0;
  let side = 0;
  let mid = 0;
  for (let i = 0; i < N; i++) {
    peak = Math.max(peak, Math.abs(oL[i]), Math.abs(oR[i]));
    dc += oL[i] + oR[i];
    mid += ((oL[i] + oR[i]) / 2) ** 2;
    side += ((oL[i] - oR[i]) / 2) ** 2;
  }
  const rms = (b) => {
    let s = 0;
    for (let i = 0; i < N; i++) s += b.l[i] * b.l[i] + b.r[i] * b.r[i];
    return toDb(Math.sqrt(s / (2 * N)));
  };
  const stats = {
    lufs: measureLufs(oL, oR),
    peakDb: toDb(peak),
    dc: dc / (2 * N),
    sideToMidDb: toDb(Math.sqrt(side / Math.max(mid, 1e-12))),
    gainDb: toDb(gain),
    limiter: target === null ? null : limit.last,
    stemsDb: { bed: rms(ctx.bed), drums: rms(ctx.drums), fx: rms(ctx.fx) },
    voice: voiceStats,
  };
  if (voiceStats && target !== null) {
    // sonie de la voix et de la musique pendant la parole, telle qu'elle sort réellement (après gain et limiteur)
    stats.voice.finalSpeechLufs = speechLoudness(oL, oR, vox.ranges);
  }
  return { L: oL, R: oR, stats, ...(debug && vox ? { stems: { voice: vox.dry, ranges: vox.ranges } } : {}) };
}

/* ------------------------------------------------------------------ ligne de commande */

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const jsonFile = process.argv[2];
  if (!jsonFile) {
    console.error('Usage : node tools/video/audio.mjs tools/video/.tmp/audio/<nom>.json [--no-voice]');
    process.exit(1);
  }
  const spec = JSON.parse(fs.readFileSync(jsonFile, 'utf8'));
  const lines = process.argv.includes('--no-voice') ? [] : spec.voice || [];
  if (lines.length) {
    const { synthesize } = await import('./voice.mjs');
    spec.voice = await synthesize(lines, { log: console.log });
  } else {
    spec.voice = [];
  }
  const { L, R, stats } = renderAudio(spec);
  const wav = jsonFile.replace(/\.json$/, '.wav');
  writeWav(wav, L, R);
  console.log(path.relative(process.cwd(), wav), JSON.stringify(stats, (k, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)));
}
