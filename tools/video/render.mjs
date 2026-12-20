// Génère les vidéos, affiches et images de partage du site (rendu image par image, 100 % reproductible) :
//   node tools/video/render.mjs [cible …] [--dev] [--no-poster] [--fps=30] [--jobs=3] [--frames=1.5,4,9]
//   (--frames : n'exporte que des images fixes aux instants donnés, dans tools/video/.tmp/frames, pour vérifier la mise en page)
// Cibles : showreel promo powerpoint excel word pages-de-garde og icon   (par défaut : toutes)
// Prérequis : ffmpeg, Playwright (Chromium), et `node tools/video/fetch-data.mjs` déjà exécuté.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { startServer } from '../test/serve.mjs';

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
  promo: { ...V, video: 'assets/video/promo.mp4', poster: { ...V.poster, file: 'assets/video/promo-poster.jpg', at: 7.05 } },
  powerpoint: { ...V, video: 'assets/video/powerpoint.mp4', poster: { ...V.poster, file: 'assets/video/powerpoint-poster.jpg', at: 3.7 } },
  excel: { ...V, video: 'assets/video/excel.mp4', poster: { ...V.poster, file: 'assets/video/excel-poster.jpg', at: 3.7 } },
  word: { ...V, video: 'assets/video/word.mp4', poster: { ...V.poster, file: 'assets/video/word-poster.jpg', at: 3.7 } },
  'pages-de-garde': { ...V, video: 'assets/video/pages-de-garde.mp4', poster: { ...V.poster, file: 'assets/video/pages-de-garde-poster.jpg', at: 3.7 } },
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
  return { page, duration: info.duration };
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
  for (let i = 0; i < JOBS; i++) {
    const r = await openScene(ctx, name, t);
    pages.push(r.page);
    duration = r.duration;
  }
  const total = Math.round(duration * FPS);
  const file = outPath(t.video);
  const [ow, oh] = t.out;
  const ff = spawn('ffmpeg', [
    '-y', '-v', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', 'pipe:0',
    // bruit fixe très léger : évite les paliers (« banding ») dans les dégradés sombres après compression
    '-vf', `scale=${ow}:${oh}:flags=lanczos,noise=alls=3:allf=u,format=yuv420p`,
    '-c:v', 'libx264', '-preset', 'slow', '-crf', String(t.crf), '-x264-params', 'aq-mode=3:aq-strength=1.0', '-profile:v', 'high', '-r', String(FPS), '-g', String(FPS * 2),
    '-movflags', '+faststart', '-an', file,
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
  console.log(`  ✓ ${t.video} — ${duration.toFixed(1)} s, ${(size / 1024 / 1024).toFixed(2)} Mo, ${ow}×${oh}`);
}

try {
  for (const name of todo) {
    const t = TARGETS[name];
    console.log(`▶ ${name}`);
    if (frameTimes.length) await snapshots(name, t);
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
