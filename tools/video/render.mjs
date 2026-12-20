// Génère les vidéos, affiches et images de partage du site (rendu image par image, 100 % reproductible) :
//   node tools/video/render.mjs [cible …] [--dev] [--no-poster] [--no-audio] [--no-voice] [--audio-only] [--remux] [--fps=30] [--jobs=3] [--frames=1.5,4,9]
//   (--frames : n'exporte que des images fixes aux instants donnés, dans tools/video/.tmp/frames, pour vérifier la mise en page)
//   (--audio-only : ne synthétise que la bande-son, dans tools/video/.tmp/audio/<cible>.wav + .json ; --no-audio : vidéo muette ;
//    --no-voice : musique et effets seulement, sans la voix off ;
//    --remux : refait la bande-son et remplace la piste son de la vidéo déjà générée, sans refaire les images)
// Cibles : showreel promo powerpoint excel word pages-de-garde og icon   (par défaut : toutes)
// Prérequis : ffmpeg, Playwright (Chromium), et `node tools/video/fetch-data.mjs` déjà exécuté.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { startServer } from '../test/serve.mjs';
import { renderAudio, writeWav } from './audio.mjs';
import { synthesize } from './voice.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const require = createRequire(import.meta.url);
function loadPlaywright() {
  for (const id of ['playwright', 'playwright-core', '/opt/node-tools/node_modules/playwright']) {
    try { return require(id); } catch { /* essaie le suivant */ }
  }
  throw new Error('Playwright est introuvable (npm i -D playwright && npx playwright install chromium).');
}

const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const opt = (n, d) => Number((args.find((a) => a.startsWith(`--${n}=`)) || '').split('=')[1]) || d;
const FPS = opt('fps', 30);
const JOBS = opt('jobs', Math.max(1, Math.min(3, os.cpus().length - 1)));

// Format vertical 9:16 (réseaux sociaux / WhatsApp) et horizontal 16:9 (vidéo d'accueil)
const V = { vw: 720, vh: 1280, dsf: 1.5, out: [720, 1280], crf: 24, poster: { size: [540, 960], q: 78 } };
const TARGETS = {
  showreel: { vw: 1280, vh: 720, dsf: 1, out: [960, 540], crf: 25, video: 'assets/video/showreel.mp4', poster: { file: 'assets/video/showreel-poster.jpg', at: 5.1, size: [960, 540], q: 78 } },
  promo: { ...V, video: 'assets/video/promo.mp4', poster: { ...V.poster, file: 'assets/video/promo-poster.jpg', at: 7.35 } },
  powerpoint: { ...V, video: 'assets/video/powerpoint.mp4', poster: { ...V.poster, file: 'assets/video/powerpoint-poster.jpg', at: 4.4 } },
  excel: { ...V, video: 'assets/video/excel.mp4', poster: { ...V.poster, file: 'assets/video/excel-poster.jpg', at: 4.4 } },
  word: { ...V, video: 'assets/video/word.mp4', poster: { ...V.poster, file: 'assets/video/word-poster.jpg', at: 4.4 } },
  'pages-de-garde': { ...V, video: 'assets/video/pages-de-garde.mp4', poster: { ...V.poster, file: 'assets/video/pages-de-garde-poster.jpg', at: 4.4 } },
  og: { vw: 1200, vh: 630, dsf: 1, still: { file: 'assets/img/og-image.jpg', at: 6, q: 88 } },
  icon: { vw: 180, vh: 180, dsf: 1, still: { file: 'assets/img/apple-touch-icon.png', at: 0, png: true } },
};

const frameTimes = ((args.find((a) => a.startsWith('--frames=')) || '').split('=')[1] || '').split(',').filter(Boolean).map(Number);
const names = args.filter((a) => !a.startsWith('--'));
const todo = names.length ? names : Object.keys(TARGETS);
for (const n of todo) if (!TARGETS[n]) throw new Error(`Cible inconnue : ${n} (choix : ${Object.keys(TARGETS).join(', ')})`);

const dataFile = path.join(ROOT, 'tools/video/cache/data.json');
if (!fs.existsSync(dataFile)) throw new Error('Lancez d’abord : node tools/video/fetch-data.mjs');
const data = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
const missing = data.products.filter((p) => !p.img).length;
const dev = flag('dev') || missing > 0;
const OUT = dev ? path.join(ROOT, 'tools/video/.tmp/out') : ROOT;
if (missing > 0) console.warn(`⚠ ${missing} capture(s) manquante(s) : rendu en mode APERÇU → ${path.relative(ROOT, OUT)} (rien n'est écrit dans assets/).`);
const outPath = (rel) => {
  const f = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  return f;
};

const { chromium } = loadPlaywright();
const server = await startServer(ROOT, 0);
const base = `http://127.0.0.1:${server.address().port}/tools/video/engine.html`;
const browser = await chromium.launch();

async function openScene(ctx, scene, t) {
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.error('  [page]', e.message));
  page.on('console', (m) => m.type() === 'error' && console.error('  [console]', m.text()));
  await page.goto(base);
  await page.waitForFunction(() => typeof window.__build === 'function');
  const info = await page.evaluate((a) => window.__build(a), { scene, W: t.vw, H: t.vh, data });
  return { page, duration: info.duration, audio: { cues: info.cues, music: info.music, voice: info.voice || [] } };
}

/** Synthétise la bande-son d'une cible (voix, repères et musique posés par les scènes) → .wav (et .json pour la régler sans refaire l'image). */
async function makeAudio(name, duration, audio) {
  const lines = flag('no-voice') ? [] : audio.voice;
  const clips = lines.length ? await synthesize(lines, { log: (m) => console.log(`  ${m}`) }) : [];
  for (const c of clips) {
    if (!c.fits) console.warn(`  ⚠ voix plus longue que sa fenêtre (${c.duration.toFixed(2)} s pour ${c.max.toFixed(2)} s, vitesse ×${c.speed.toFixed(2)}) : « ${c.spoken} »`);
  }
  const { L, R, stats } = renderAudio({ duration, music: audio.music, cues: audio.cues, voice: clips });
  const file = path.join(ROOT, 'tools/video/.tmp/audio', `${name}.wav`);
  writeWav(file, L, R);
  fs.writeFileSync(file.replace(/\.wav$/, '.json'), JSON.stringify({ duration, ...audio, voice: lines }, null, 1));
  const v = stats.voice ? `, voix ${stats.voice.lines} phrases (${stats.voice.finalSpeechLufs.toFixed(1)} LUFS pendant la parole, vitesse max ×${Math.max(...clips.map((c) => c.speed)).toFixed(2)})` : ', sans voix';
  console.log(`  ♪ ${path.relative(ROOT, file)} — ${stats.lufs.toFixed(1)} LUFS, crête ${stats.peakDb.toFixed(1)} dBFS${v}`);
  return file;
}

async function still(name, t, spec, scene = name) {
  const ctx = await browser.newContext({ viewport: { width: spec.size ? spec.size[0] : t.vw, height: spec.size ? spec.size[1] : t.vh }, deviceScaleFactor: spec.size ? 1 : t.dsf });
  const sized = spec.size ? { ...t, vw: spec.size[0], vh: spec.size[1] } : t;
  const { page } = await openScene(ctx, scene, sized);
  await page.evaluate((at) => window.__seek(at), spec.at);
  const buf = await page.screenshot(spec.png ? { type: 'png' } : { type: 'jpeg', quality: spec.q || 85 });
  fs.writeFileSync(outPath(spec.file), buf);
  await ctx.close();
  console.log(`  ✓ ${spec.file} (${(buf.length / 1024).toFixed(0)} Ko)`);
}

/** Remplace la piste son d'une vidéo existante (les images ne sont ni recalculées ni recompressées). */
async function remux(name, t) {
  const ctx = await browser.newContext({ viewport: { width: t.vw, height: t.vh }, deviceScaleFactor: 1 });
  const r = await openScene(ctx, name, t);
  await ctx.close();
  const wav = await makeAudio(name, r.duration, r.audio);
  const file = outPath(t.video);
  if (!fs.existsSync(file)) throw new Error(`${t.video} n'existe pas encore : générez d'abord la vidéo (sans --remux).`);
  const tmp = file.replace(/\.mp4$/, '.remux.mp4');
  await new Promise((res, rej) => {
    const ff = spawn('ffmpeg', [
      '-y', '-v', 'error', '-i', file, '-i', wav, '-map', '0:v', '-map', '1:a', '-c:v', 'copy',
      '-c:a', 'aac', '-b:a', '96k', '-ar', '44100', '-ac', '2', '-t', String(r.duration), '-movflags', '+faststart', tmp,
    ], { stdio: ['ignore', 'inherit', 'inherit'] });
    ff.on('close', (c) => (c === 0 ? res() : rej(new Error(`ffmpeg a échoué (${c})`))));
    ff.on('error', rej);
  });
  fs.renameSync(tmp, file);
  console.log(`  ✓ ${t.video} — piste son remplacée (${(fs.statSync(file).size / 1024 / 1024).toFixed(2)} Mo)`);
}

async function snapshots(name, t) {
  const ctx = await browser.newContext({ viewport: { width: t.vw, height: t.vh }, deviceScaleFactor: t.dsf === 1.5 ? 1 : t.dsf });
  const { page } = await openScene(ctx, name, t);
  for (const at of frameTimes) {
    await page.evaluate((s) => window.__seek(s), at);
    const f = path.join(ROOT, 'tools/video/.tmp/frames', `${name}-${at}.png`);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, await page.screenshot({ type: 'png' }));
    console.log(`  ✓ ${path.relative(ROOT, f)}`);
  }
  await ctx.close();
}

async function video(name, t) {
  const ctx = await browser.newContext({ viewport: { width: t.vw, height: t.vh }, deviceScaleFactor: t.dsf });
  const pages = [];
  let duration = 0;
  let audio = null;
  for (let i = 0; i < JOBS; i++) {
    const r = await openScene(ctx, name, t);
    pages.push(r.page);
    duration = r.duration;
    audio = r.audio;
  }
  const total = Math.round(duration * FPS);
  const file = outPath(t.video);
  const [ow, oh] = t.out;
  const wav = flag('no-audio') ? null : await makeAudio(name, duration, audio);
  const ff = spawn('ffmpeg', [
    '-y', '-v', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', 'pipe:0',
    ...(wav ? ['-i', wav] : []),
    // bruit fixe très léger : évite les paliers (« banding ») dans les dégradés sombres après compression
    '-vf', `scale=${ow}:${oh}:flags=lanczos,noise=alls=3:allf=u,format=yuv420p`,
    '-c:v', 'libx264', '-preset', 'slow', '-crf', String(t.crf), '-x264-params', 'aq-mode=3:aq-strength=1.0', '-profile:v', 'high', '-r', String(FPS), '-g', String(FPS * 2),
    ...(wav ? ['-map', '0:v', '-map', '1:a', '-c:a', 'aac', '-b:a', '96k', '-ar', '44100', '-ac', '2'] : ['-an']),
    '-t', String(duration), '-movflags', '+faststart', file,
  ], { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise((res, rej) => { ff.on('close', (c) => (c === 0 ? res() : rej(new Error(`ffmpeg a échoué (${c})`)))); ff.on('error', rej); });
  ff.stdin.on('error', () => {});

  const frames = new Map();
  let next = 0;
  let written = 0;
  let lastLog = 0;
  const started = Date.now();
  async function flush() {
    while (frames.has(written)) {
      const buf = frames.get(written);
      frames.delete(written);
      written++;
      if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
    }
  }
  await Promise.all(pages.map(async (page) => {
    for (;;) {
      const i = next++;
      if (i >= total) return;
      while (i - written > 3 * JOBS + 6) await new Promise((r) => setTimeout(r, 5));
      await page.evaluate((s) => window.__seek(s), i / FPS);
      frames.set(i, await page.screenshot({ type: 'jpeg', quality: 92 }));
      await flush();
      if (written - lastLog >= Math.ceil(total / 5)) { lastLog = written; console.log(`    ${Math.round((100 * written) / total)} %  (${((Date.now() - started) / 1000).toFixed(0)} s)`); }
    }
  }));
  await flush();
  ff.stdin.end();
  await done;
  await ctx.close();
  const size = fs.statSync(file).size;
  console.log(`  ✓ ${t.video} — ${duration.toFixed(1)} s, ${(size / 1024 / 1024).toFixed(2)} Mo, ${ow}×${oh}${wav ? ', son AAC stéréo' : ', sans son'}`);
}

try {
  for (const name of todo) {
    const t = TARGETS[name];
    console.log(`▶ ${name}`);
    if (flag('audio-only')) {
      if (t.video) {
        const ctx = await browser.newContext({ viewport: { width: t.vw, height: t.vh }, deviceScaleFactor: 1 });
        const r = await openScene(ctx, name, t);
        await makeAudio(name, r.duration, r.audio);
        await ctx.close();
      }
    } else if (flag('remux')) {
      if (t.video) await remux(name, t);
    } else if (frameTimes.length) await snapshots(name, t);
    else if (t.still) await still(name, t, t.still);
    else {
      await video(name, t);
      if (!flag('no-poster') && t.poster) await still(name, t, t.poster);
    }
  }
} finally {
  await browser.close();
  server.close();
}
