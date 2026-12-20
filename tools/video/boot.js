import { reset, ready, seek, getAudio } from './engine.js';
import { SCENES } from './scenes.js';

// Appelé par render.mjs : construit la scène demandée avec les données du catalogue.
window.__build = async ({ scene, W, H, data, params = {} }) => {
  const stage = document.getElementById('stage');
  document.documentElement.style.fontSize = `${W / 100}px`; // 1rem = 1 % de la largeur : tout est proportionnel
  reset(stage);
  const duration = SCENES[scene]({ stage, W, H, data, params });
  await ready(stage);
  seek(0);
  return { duration, ...getAudio() };
};
window.__seek = seek;
