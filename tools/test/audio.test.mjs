// Tests de la synthèse sonore des vidéos (tools/video/audio.mjs) : node --test tools/test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderAudio, measureLufs, voiceChain, SR } from '../video/audio.mjs';

const music = { bpm: 100, sections: [{ t: 0, kind: 'lite' }, { t: 2.4, kind: 'full' }, { t: 7.2, kind: 'outro' }] };
const cues = [
  { t: 0, type: 'whoosh' }, { t: 0.1, type: 'pop', n: 0 }, { t: 1.2, type: 'riser', dur: 1.2 }, { t: 2.4, type: 'impact' },
  { t: 2.4, type: 'crash' }, { t: 2.8, type: 'run', count: 4, step: 0.1 }, { t: 4.0, type: 'tick' }, { t: 4.3, type: 'ding', n: 1 },
  { t: 5.5, type: 'chime', n: 2 }, { t: 8.5, type: 'ding', n: 3 },
];
const spec = { duration: 12, music, cues };

test('audio : durée exacte, aucun échantillon invalide, plafond et sonie respectés', () => {
  const { L, R, stats } = renderAudio(spec);
  assert.equal(L.length, 12 * SR);
  assert.equal(R.length, 12 * SR);
  for (let i = 0; i < L.length; i++) assert.ok(Number.isFinite(L[i]) && Number.isFinite(R[i]), `échantillon invalide en ${i}`);
  assert.ok(stats.peakDb <= -2.3, `crête trop haute : ${stats.peakDb}`);
  assert.ok(Math.abs(stats.lufs + 15) < 0.6, `sonie hors cible : ${stats.lufs}`);
  assert.ok(Math.abs(stats.dc) < 1e-3, `composante continue : ${stats.dc}`);
  assert.ok(Math.abs(L[0]) < 1e-3 && Math.abs(L[L.length - 1]) < 1e-3, 'début et fin doivent être silencieux (fondus)');
});

test('audio : rendu déterministe (même entrée → mêmes octets)', () => {
  const a = renderAudio(spec);
  const b = renderAudio(spec);
  assert.equal(Buffer.compare(Buffer.from(a.L.buffer), Buffer.from(b.L.buffer)), 0);
  assert.equal(Buffer.compare(Buffer.from(a.R.buffer), Buffer.from(b.R.buffer)), 0);
});

test('audio : un repère sonore démarre à l’instant demandé (synchronisation image/son)', () => {
  const raw = { duration: 8, music, target: null };
  const without = renderAudio({ ...raw, cues: [] });
  const withHit = renderAudio({ ...raw, cues: [{ t: 5, type: 'crash' }] });
  let first = -1;
  for (let i = 0; i < without.L.length; i++) {
    if (Math.abs(withHit.L[i] - without.L[i]) > 1e-6) { first = i; break; }
  }
  assert.ok(first > 0, 'le repère doit ajouter du son');
  assert.ok(Math.abs(first / SR - 5) < 0.005, `le son démarre à ${(first / SR).toFixed(4)} s au lieu de 5 s`);
});

test('audio : tous les types de repères sont reconnus, un type inconnu est refusé', () => {
  for (const type of ['whoosh', 'pop', 'tick', 'ding', 'chime', 'run', 'riser', 'impact', 'crash']) {
    const { stats } = renderAudio({ duration: 4, music, cues: [{ t: 1, type }], target: null });
    assert.ok(Number.isFinite(stats.lufs), type);
  }
  assert.throws(() => renderAudio({ duration: 4, music, cues: [{ t: 1, type: 'boum' }] }), /inconnu/);
  assert.throws(() => renderAudio({ duration: 4, cues: [] }), /musical/);
});

test('mesure de sonie : un sinus stéréo de 1 kHz à −23 dBFS donne −23 LUFS (référence EBU R128)', () => {
  const n = 5 * SR;
  const a = 10 ** (-23 / 20);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = a * Math.sin((2 * Math.PI * 1000 * i) / SR);
  assert.ok(Math.abs(measureLufs(x, x) + 23) < 0.15, String(measureLufs(x, x)));
});

/* ------------------------------------------------------------------ voix off */

/** Fausse « parole » : voyelle à 190 Hz (harmoniques jusqu'à 3 kHz, phases pseudo-aléatoires fixes) modulée à 4 Hz comme des syllabes,
    plus une consonne explosive (rafale de 3 ms à 2 kHz, bien plus forte que la voyelle) toutes les 0,35 s ; échantillonnée à 22,05 kHz. */
function fakeSpeech(seconds, sr = 22050) {
  const n = Math.round(seconds * sr);
  const x = new Float32Array(n);
  let seed = 12345;
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const phase = Array.from({ length: 16 }, () => rnd() * 2 * Math.PI);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    let v = 0;
    for (let h = 1; h <= 15; h++) v += Math.sin(2 * Math.PI * 190 * h * t + phase[h]) / h;
    const burst = t % 0.35 < 0.003 ? 3 * Math.sin(2 * Math.PI * 2000 * t) : 0;
    x[i] = (0.3 * v * (0.55 + 0.45 * Math.sin(2 * Math.PI * 4 * t - 1.2)) + 0.3 * burst) * Math.min(1, t * 200) * Math.min(1, (seconds - t) * 200);
  }
  return x;
}
const speech = fakeSpeech(1.4);
const line = (t, text = 'essai') => ({ t, samples: speech, sampleRate: 22050, text });

test('voix : la parole démarre à l’instant demandé (±5 ms) et la musique baisse dessous', () => {
  const raw = { duration: 10, music, cues: [], target: null };
  const plain = renderAudio(raw);
  const withVoice = renderAudio({ ...raw, voice: [line(3)], debug: true });
  let first = -1;
  for (let i = 0; i < withVoice.stems.voice.length; i++) if (Math.abs(withVoice.stems.voice[i]) > 1e-5) { first = i; break; }
  assert.ok(Math.abs(first / SR - 3) < 0.005, `la voix démarre à ${(first / SR).toFixed(4)} s au lieu de 3 s`);
  // sonie de la musique seule pendant la parole : avec la voix, elle doit être nettement plus basse (ducking + creux d'égalisation)
  const a = Math.round(3 * SR);
  const b = Math.round(4.4 * SR);
  const before = measureLufs(plain.L.slice(a, b), plain.R.slice(a, b));
  const during = withVoice.stats.voice.musicLufsDuringSpeech;
  assert.ok(before - during > 5 && before - during < 12, `la musique baisse de ${(before - during).toFixed(1)} dB sous la voix`);
  // avant la parole la musique n'est pas touchée ; bien après, il ne reste que la queue de réverbération de la voix
  for (const [t0, t1, tol] of [[0.2, 2.0, 1e-6], [8.0, 9.5, 3e-5]]) {
    let diff = 0;
    for (let i = Math.round(t0 * SR); i < Math.round(t1 * SR); i++) diff = Math.max(diff, Math.abs(withVoice.L[i] - plain.L[i]));
    assert.ok(diff < tol, `la musique est modifiée hors de la parole (${t0}–${t1} s) : ${diff}`);
  }
});

test('voix : sonie finale ≈ −15 LUFS, crête sous le plafond, voix plus forte que la musique, rendu déterministe', () => {
  const o = { duration: 10, music, cues, voice: [line(1), line(3.5), line(6)] };
  const a = renderAudio(o);
  assert.ok(Math.abs(a.stats.lufs + 15) < 0.6, `sonie : ${a.stats.lufs}`);
  assert.ok(a.stats.peakDb <= -2.3, `crête : ${a.stats.peakDb}`);
  assert.equal(a.stats.voice.lines, 3);
  assert.ok(a.stats.voice.finalSpeechLufs > a.stats.lufs - 3, `voix trop discrète : ${a.stats.voice.finalSpeechLufs} LUFS pendant la parole`);
  assert.equal(Buffer.compare(Buffer.from(a.L.buffer), Buffer.from(renderAudio(o).L.buffer)), 0);
});

test('voix : une phrase qui déborde de la vidéo ou qui en chevauche une autre est refusée', () => {
  const base = { duration: 5, music, cues: [] };
  assert.throws(() => renderAudio({ ...base, voice: [line(4.2, 'trop tard')] }), /trop longue/);
  assert.throws(() => renderAudio({ ...base, voice: [line(1), line(1.8, 'chevauche')] }), /chevauchent/);
});

test('voix : le traitement resserre les crêtes (consonnes explosives) et supprime le souffle aigu', () => {
  const crestOf = (x) => {
    let peak = 0;
    let sum = 0;
    for (const v of x) { peak = Math.max(peak, Math.abs(v)); sum += v * v; }
    return 20 * Math.log10(peak) - 10 * Math.log10(sum / x.length);
  };
  // parole + souffle aigu à 9,5 kHz (comme le vocodeur de la voix synthétique)
  const noisy = Float32Array.from(speech, (v, i) => v + 0.05 * Math.sin(2 * Math.PI * 9500 * (i / 22050)));
  const y = voiceChain(noisy, 22050);
  const before = crestOf(speech);
  const after = crestOf(y);
  assert.ok(before > 14, `le signal d'essai doit être pointu : ${before.toFixed(1)} dB`);
  assert.ok(after < 12.5 && before - after > 2.5, `facteur de crête : ${before.toFixed(1)} → ${after.toFixed(1)} dB`);
  // énergie à 9,5 kHz par rapport à celle de la voix (Goertzel) : le filtre passe-bas doit l'abaisser d'au moins 25 dB
  const goertzel = (x, f, sr) => {
    const w = (2 * Math.PI * f) / sr;
    let s1 = 0;
    let s2 = 0;
    for (const v of x) { const q = v + 2 * Math.cos(w) * s1 - s2; s2 = s1; s1 = q; }
    return Math.sqrt(s1 * s1 + s2 * s2 - 2 * Math.cos(w) * s1 * s2) / x.length;
  };
  const ratioIn = goertzel(noisy, 9500, 22050) / goertzel(noisy, 190, 22050);
  const ratioOut = goertzel(y, 9500, SR) / goertzel(y, 190, SR);
  assert.ok(ratioOut < ratioIn / 10 ** (25 / 20), `souffle à 9,5 kHz : ${(20 * Math.log10(ratioIn)).toFixed(1)} → ${(20 * Math.log10(ratioOut)).toFixed(1)} dB re voix`);
});
