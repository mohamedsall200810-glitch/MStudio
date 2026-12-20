// Tests de la voix off (tools/video/voice.mjs) : fonctions pures uniquement, sans modèle ni moteur de synthèse.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spoken, trimSilence, lineKey } from '../video/voice.mjs';

test('voix : prononciation — WhatsApp et ouguiya sont respelés, les espaces et apostrophes normalisés', () => {
  assert.equal(spoken('Commandez sur WhatsApp !'), 'Commandez sur Ouatsap !');
  assert.equal(spoken('whatsapp'), 'Ouatsap');
  assert.equal(spoken('Whats App'), 'Ouatsap');
  assert.equal(spoken('à quarante ouguiyas.'), 'à quarante ou-gui-ya.');
  assert.equal(spoken('un ouguiya'), 'un ou-gui-ya');
  assert.equal(spoken('40 MRU'), '40 ou-gui-ya');
  assert.equal(spoken('ou-gui-ya'), 'ou-gui-ya');
  assert.equal(spoken("  des   modèles prêts à l’emploi "), "des modèles prêts à l'emploi");
});

test('voix : un mot que la voix ne sait pas dire est refusé avec une explication', () => {
  assert.throws(() => spoken('Un PowerPoint ?'), /PowerPoint/);
  assert.throws(() => spoken('Un power point'), /PowerPoint/);
});

test('voix : le silence autour de la parole est retiré (début = première syllabe), avec fondus courts', () => {
  const sr = 22050;
  const x = new Float32Array(Math.round(2.2 * sr));
  for (let i = Math.round(0.5 * sr); i < Math.round(1.5 * sr); i++) x[i] = 0.5 * Math.sin((2 * Math.PI * 300 * i) / sr);
  for (let i = 0; i < x.length; i++) x[i] += 1e-4 * Math.sin(i * 0.37); // souffle de fond
  const y = trimSilence(x, sr);
  const dur = y.length / sr;
  assert.ok(dur > 1.0 && dur < 1.0 + 0.012 + 0.08 + 0.02, `durée ${dur}`);
  assert.ok(Math.abs(y[0]) < 1e-3 && Math.abs(y[y.length - 1]) < 1e-3, 'fondus aux extrémités');
  let peak = 0;
  for (const v of y) peak = Math.max(peak, Math.abs(v));
  assert.ok(peak > 0.49, 'le milieu de la parole est intact');
  assert.equal(trimSilence(new Float32Array(1000), sr).length, 0, 'un clip silencieux donne un clip vide');
});

test('voix : la clé de cache dépend du texte prononcé, de la vitesse, de la fenêtre et de la prise', () => {
  const l = { text: 'Un budget à suivre ?', max: 1.5 };
  assert.equal(lineKey(l), lineKey({ ...l }));
  assert.equal(lineKey({ text: 'Sur WhatsApp', max: 2 }), lineKey({ text: 'Sur Ouatsap', max: 2 }), 'même prononciation → même clip');
  const keys = new Set([lineKey(l), lineKey({ ...l, text: 'Un budget à suivre.' }), lineKey({ ...l, speed: 1.1 }), lineKey({ ...l, max: 2 }), lineKey({ ...l, take: 2 }), lineKey({ ...l, take: 3 })]);
  assert.equal(keys.size, 6);
  assert.equal(lineKey({ ...l, take: 1 }), lineKey(l), 'la prise 1 est la valeur par défaut');
});
