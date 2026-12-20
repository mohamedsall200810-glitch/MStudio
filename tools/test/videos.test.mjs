// Vidéos publiées (assets/video/*.mp4) : format, son présent et niveau correct, fichiers bien référencés par index.html.
// Lancement : node --test tools/test/    (les contrôles ffmpeg sont sautés si ffmpeg/ffprobe ne sont pas installés)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIR = path.join(ROOT, 'assets', 'video');
const NAMES = ['showreel', 'promo', 'powerpoint', 'excel', 'word', 'pages-de-garde'];
const hasTool = (name) => spawnSync(name, ['-version'], { stdio: 'ignore' }).status === 0;
const skip = hasTool('ffprobe') && hasTool('ffmpeg') ? false : 'ffmpeg / ffprobe absents';

const probe = (file) => JSON.parse(spawnSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file], { encoding: 'utf8' }).stdout);

/** Loudness EBU R128 du son d'un fichier : { lufs, peak } (le résumé de ffmpeg, pas les lignes par image). */
function loudness(file) {
  const run = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-vn', '-af', 'ebur128=peak=true', '-f', 'null', '-'], { encoding: 'utf8' });
  const summary = run.stderr.slice(run.stderr.lastIndexOf('Summary:'));
  const lufs = /I:\s+(-?[\d.]+) LUFS/.exec(summary)?.[1];
  const peak = /Peak:\s+(-?[\d.]+) dBFS/.exec(summary)?.[1];
  assert.ok(lufs !== undefined && peak !== undefined, `mesure illisible : ${summary.slice(0, 300)}`);
  return { lufs: Number(lufs), peak: Number(peak) };
}

for (const name of NAMES) {
  const file = path.join(DIR, `${name}.mp4`);

  test(`${name} : fichier, affiche et démarrage rapide (moov au début)`, () => {
    assert.ok(fs.existsSync(file), `${name}.mp4 manquant`);
    assert.ok(fs.existsSync(path.join(DIR, `${name}-poster.jpg`)), `${name}-poster.jpg manquant`);
    const size = fs.statSync(file).size;
    assert.ok(size > 200_000 && size < 5_000_000, `taille inattendue : ${size} octets`);
    const head = fs.readFileSync(file).subarray(0, 4096).toString('latin1');
    assert.ok(head.includes('moov'), 'faststart manquant : la lecture ne pourrait pas commencer avant la fin du téléchargement');
  });

  test(`${name} : image H.264 + son AAC stéréo, mêmes durées`, { skip }, () => {
    const info = probe(file);
    const video = info.streams.find((s) => s.codec_type === 'video');
    const audio = info.streams.find((s) => s.codec_type === 'audio');
    assert.equal(video?.codec_name, 'h264');
    assert.equal(video.pix_fmt, 'yuv420p', 'yuv420p est le seul format lu partout (iPhone, WhatsApp…)');
    assert.equal(audio?.codec_name, 'aac', 'vidéo sans son');
    assert.equal(audio.channels, 2);
    assert.equal(Number(audio.sample_rate), 44100);
    const seconds = Number(info.format.duration);
    assert.ok(seconds > 10 && seconds < 40, `durée inattendue : ${seconds} s`);
    assert.ok(Math.abs(Number(video.duration) - Number(audio.duration)) < 0.15, `image ${video.duration} s ≠ son ${audio.duration} s`);
  });

  test(`${name} : son audible à ≈ −15 LUFS, crêtes sous −1 dBFS`, { skip }, () => {
    const { lufs, peak } = loudness(file);
    assert.ok(lufs > -17 && lufs < -13, `niveau ${lufs} LUFS`);
    assert.ok(peak < -1, `crête ${peak} dBFS (risque de saturation après ré-encodage par WhatsApp ou TikTok)`);
  });
}

test('index.html : chaque vidéo ou affiche référencée existe, avec le même ?v= partout', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const refs = [...html.matchAll(/\/assets\/video\/([\w.-]+)\?v=(\d+)/g)];
  assert.ok(refs.length >= NAMES.length * 2, 'références vidéo introuvables dans index.html');
  for (const [, file] of refs) assert.ok(fs.existsSync(path.join(DIR, file)), `${file} est référencé mais absent`);
  const versions = new Set(refs.map((match) => match[2]));
  assert.equal(versions.size, 1, `plusieurs versions de cache mélangées : ${[...versions].join(', ')}`);
  for (const name of NAMES) assert.ok(refs.some((match) => match[1] === `${name}.mp4`), `${name}.mp4 n'est pas utilisé par la page`);
});
