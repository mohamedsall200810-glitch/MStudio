// Nombres en toutes lettres pour la voix off : node --test tools/test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { frNumber, ouguiyas, phoneWords } from '../video/words.js';

test('frNumber : unités, dizaines et exceptions françaises', () => {
  const cases = {
    0: 'zéro', 1: 'un', 16: 'seize', 17: 'dix-sept', 20: 'vingt', 21: 'vingt et un', 22: 'vingt-deux', 30: 'trente', 40: 'quarante',
    51: 'cinquante et un', 54: 'cinquante-quatre', 65: 'soixante-cinq', 70: 'soixante-dix', 71: 'soixante et onze', 72: 'soixante-douze',
    77: 'soixante-dix-sept', 80: 'quatre-vingts', 81: 'quatre-vingt-un', 90: 'quatre-vingt-dix', 91: 'quatre-vingt-onze', 99: 'quatre-vingt-dix-neuf',
  };
  for (const [n, words] of Object.entries(cases)) assert.equal(frNumber(Number(n)), words, `n = ${n}`);
});

test('frNumber : centaines et milliers (accords de « cent » et « vingt »)', () => {
  const cases = {
    100: 'cent', 101: 'cent un', 120: 'cent vingt', 180: 'cent quatre-vingts', 200: 'deux cents', 201: 'deux cent un', 350: 'trois cent cinquante',
    1000: 'mille', 1500: 'mille cinq cents', 2000: 'deux mille', 2024: 'deux mille vingt-quatre', 80000: 'quatre-vingt mille',
  };
  for (const [n, words] of Object.entries(cases)) assert.equal(frNumber(Number(n)), words, `n = ${n}`);
});

test('ouguiyas : pluriel et numéro de téléphone', () => {
  assert.equal(ouguiyas(1), 'un ouguiya');
  assert.equal(ouguiyas(40), 'quarante ouguiyas');
  assert.equal(ouguiyas(100), 'cent ouguiyas');
  assert.equal(phoneWords('+222 49 51 65 54'), 'quarante-neuf, cinquante et un, soixante-cinq, cinquante-quatre');
  assert.equal(phoneWords('22249516554'), 'quarante-neuf, cinquante et un, soixante-cinq, cinquante-quatre');
  assert.equal(phoneWords('+222 06 70 80 90'), 'zéro six, soixante-dix, quatre-vingts, quatre-vingt-dix');
});
