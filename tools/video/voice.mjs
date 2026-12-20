/* Voix off : synthèse vocale française entièrement locale (aucun service en ligne, aucune clé d'API, aucun abonnement).

   • voix    : « siwis » (femme, français de France) du projet Piper, exécutée par sherpa-onnx-node.
               Licence CC BY 4.0 → mention obligatoire, voir VOICE_CREDIT (README + pied de page du site).
   • moteur  : sherpa-onnx-node, version FIGÉE à 1.13.8 : la 2.x a retiré le phonémiseur espeak-ng dont dépendent les voix Piper.
   • modèle  : ~67 Mo, téléchargé une seule fois dans tools/video/cache/tts/ (somme SHA-256 vérifiée).
   • cache   : chaque phrase synthétisée est conservée (tools/video/cache/voice/) : même texte + même vitesse = exactement le même
               son. Le rendu des vidéos est donc reproductible, et rapide quand rien ne change (le moteur n'est même pas chargé).

   Le texte est prononcé tel qu'il est écrit : nombres en toutes lettres (voir words.js), « WhatsApp » respelé, pas de sigle. */
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CACHE = path.join(HERE, 'cache');
const TTS_DIR = path.join(CACHE, 'tts');
const CLIP_DIR = path.join(CACHE, 'voice');

const MODEL = 'vits-piper-fr_FR-siwis-medium';
const MODEL_URL = `https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/${MODEL}.tar.bz2`;
const MODEL_SHA256 = '375909aa30842b3a4efa10b1beb1d761af792960ae6873b4d53889f96c66195b';
const MODEL_FILES = { model: 'fr_FR-siwis-medium.onnx', tokens: 'tokens.txt', data: 'espeak-ng-data' };

/** Mention de la voix (CC BY 4.0 : à conserver dans le README et sur le site). */
export const VOICE_CREDIT = 'Voix off : voix « siwis » (SIWIS, Université d’Édimbourg, licence CC BY 4.0) via Piper et sherpa-onnx.';

/** Vitesse maximale appliquée pour faire tenir une phrase dans sa fenêtre (au-delà, la voix devient fatigante à écouter). */
export const MAX_SPEED = 1.25;

/* ------------------------------------------------------------------ prononciation (fonctions pures, testées) */

/* La voix lit chaque mot « à la française » : on respèle ceux qu'elle déforme (vérifié avec le phonémiseur espeak-ng) :
   « ouguiyas » → /uɡjja/ (« ou-gya », 2 syllabes) mais « ou-gui-ya » → /uɡija/ ; « WhatsApp » passe en anglais, « Ouatsap » → /uatsap/.
   Mot impossible à prononcer → erreur explicite plutôt qu'une vidéo ratée. */
const RESPELL = [
  [/\bwhats[\s-]?app\b/gi, 'Ouatsap'],
  [/\bougui?ya?s?\b/gi, 'ou-gui-ya'],
  [/\b(MRU|UM)\b/g, 'ou-gui-ya'],
];
const FORBIDDEN = [
  [/power\s*point/i, 'la voix ne sait pas prononcer « PowerPoint » : dites « présentations »'],
];

/** Texte écrit → texte réellement envoyé à la synthèse (espaces normalisés, respellings). */
export function spoken(text) {
  let t = String(text).replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();
  for (const [re, why] of FORBIDDEN) if (re.test(t)) throw new Error(`Voix off — « ${text} » : ${why}.`);
  for (const [re, by] of RESPELL) t = t.replace(re, by);
  return t;
}

/**
 * Retire le silence avant et après la parole : l'échantillon 0 est le début de la voix, donc `say(t, …)` place la voix pile à t.
 * Seuil = −40 dB sous le pic ; petite marge avant (consonnes douces) et après (fin de mot), fondus courts contre les clics.
 */
export function trimSilence(samples, sampleRate, { thresholdDb = -40, pre = 0.012, post = 0.08 } = {}) {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
  if (peak < 1e-5) return new Float32Array(0);
  const thr = peak * 10 ** (thresholdDb / 20);
  let a = 0;
  while (a < samples.length && Math.abs(samples[a]) < thr) a++;
  let b = samples.length - 1;
  while (b > a && Math.abs(samples[b]) < thr) b--;
  a = Math.max(0, a - Math.round(pre * sampleRate));
  b = Math.min(samples.length - 1, b + Math.round(post * sampleRate));
  const out = Float32Array.from(samples.subarray(a, b + 1));
  const fi = Math.min(out.length >> 1, Math.round(0.006 * sampleRate));
  const fo = Math.min(out.length >> 1, Math.round(0.05 * sampleRate));
  for (let i = 0; i < fi; i++) out[i] *= i / fi;
  for (let i = 0; i < fo; i++) out[out.length - 1 - i] *= i / fo;
  return out;
}

/* Une prise (take) = un tirage aléatoire de la voix : la 1re est la valeur par défaut ; `say(…, { take: 2 })` en demande une autre
   si la 1re prononce mal un mot. Chaque prise est conservée dans le cache : le rendu reste identique d'une exécution à l'autre. */
const keyOf = (text, speed, max, take = 1) => createHash('sha1').update(`${MODEL}|0|${speed.toFixed(3)}|${max.toFixed(2)}|${text}${take > 1 ? `|prise ${take}` : ''}`).digest('hex').slice(0, 20);

/** Clé de cache d'une ligne { text, speed?, max?, take? } (fichiers tools/video/cache/voice/<clé>.bin + .json). */
export const lineKey = (line) => keyOf(spoken(line.text), line.speed ?? 1, line.max ?? 4, line.take ?? 1);
export const CLIP_DIRECTORY = CLIP_DIR;

/* ------------------------------------------------------------------ modèle et moteur */

/** Télécharge (une fois) et vérifie le modèle ; retourne les chemins utiles à sherpa-onnx. */
export function ensureModel(log = () => {}) {
  const dir = path.join(TTS_DIR, MODEL);
  const paths = { model: path.join(dir, MODEL_FILES.model), tokens: path.join(dir, MODEL_FILES.tokens), data: path.join(dir, MODEL_FILES.data) };
  if (Object.values(paths).every((p) => fs.existsSync(p))) return paths;

  fs.mkdirSync(TTS_DIR, { recursive: true });
  const archive = path.join(TTS_DIR, `${MODEL}.tar.bz2`);
  const sha = () => createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
  if (!fs.existsSync(archive) || sha() !== MODEL_SHA256) {
    log(`téléchargement de la voix (≈ 67 Mo, une seule fois) : ${MODEL_URL}`);
    execFileSync('curl', ['--fail', '--location', '--silent', '--show-error', '--retry', '4', '--retry-all-errors', '--output', archive, MODEL_URL], { stdio: 'inherit' });
  }
  if (sha() !== MODEL_SHA256) {
    fs.rmSync(archive, { force: true });
    throw new Error(`Voix off : le modèle téléchargé ne correspond pas à la somme SHA-256 attendue (${MODEL_SHA256}). Fichier supprimé ; réessayez, ou mettez à jour MODEL_SHA256 dans voice.mjs si le modèle a été republié volontairement.`);
  }
  execFileSync('tar', ['xjf', archive, '-C', TTS_DIR], { stdio: 'inherit' });
  if (!Object.values(paths).every((p) => fs.existsSync(p))) throw new Error(`Voix off : archive du modèle incomplète dans ${dir}.`);
  return paths;
}

let engine = null;
function loadEngine(log) {
  if (engine) return engine;
  let sherpa;
  try {
    sherpa = createRequire(import.meta.url)('sherpa-onnx-node');
  } catch (e) {
    throw new Error(`Voix off : module « sherpa-onnx-node » introuvable. Lancez « npm install » dans le dossier tools/ (ou ajoutez --no-voice pour fabriquer les vidéos sans voix).\n${e.message}`);
  }
  const p = ensureModel(log);
  engine = new sherpa.OfflineTts({
    model: { vits: { model: p.model, tokens: p.tokens, dataDir: p.data }, numThreads: 2, provider: 'cpu', debug: false },
    maxNumSentences: 1,
  });
  return engine;
}

/* ------------------------------------------------------------------ cache disque */

function readClip(key) {
  const f = path.join(CLIP_DIR, `${key}.bin`);
  if (!fs.existsSync(f)) return null;
  const buf = fs.readFileSync(f);
  const meta = JSON.parse(fs.readFileSync(path.join(CLIP_DIR, `${key}.json`), 'utf8'));
  const samples = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  return { ...meta, samples };
}

function writeClip(key, clip) {
  fs.mkdirSync(CLIP_DIR, { recursive: true });
  const { samples, ...meta } = clip;
  fs.writeFileSync(path.join(CLIP_DIR, `${key}.bin`), Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength));
  fs.writeFileSync(path.join(CLIP_DIR, `${key}.json`), JSON.stringify(meta));
}

/* ------------------------------------------------------------------ synthèse */

/**
 * Synthétise des lignes de voix { t, text, max, speed } (voir say() dans engine.js).
 * Chaque ligne est accélérée juste ce qu'il faut (≤ MAX_SPEED) pour tenir en `max` secondes.
 * @returns {Promise<{ t:number, text:string, spoken:string, samples:Float32Array, sampleRate:number, duration:number, speed:number, max:number, fits:boolean }[]>}
 */
export async function synthesize(lines, { log = () => {} } = {}) {
  const out = [];
  for (const line of lines) {
    const text = spoken(line.text);
    const base = line.speed ?? 1;
    const max = line.max ?? 4;
    const key = keyOf(text, base, max, line.take ?? 1);
    let clip = readClip(key);
    if (!clip) {
      const tts = loadEngine(log);
      let speed = base;
      let samples;
      let sampleRate;
      for (let attempt = 0; attempt < 4; attempt++) {
        const g = tts.generate({ text, sid: 0, speed });
        sampleRate = g.sampleRate;
        samples = trimSilence(g.samples, sampleRate);
        const dur = samples.length / sampleRate;
        if (dur <= max || speed >= MAX_SPEED - 1e-6) break;
        speed = Math.min(MAX_SPEED, speed * (dur / max) * 1.02); // la durée est inversement proportionnelle à la vitesse
      }
      clip = { text, sampleRate, speed, max, duration: samples.length / sampleRate, samples };
      writeClip(key, clip);
    }
    out.push({ ...clip, text: line.text, spoken: text, t: line.t, fits: clip.duration <= max + 0.02 });
  }
  return out;
}
