/* Nombres et numéros de téléphone en toutes lettres (français), pour la voix off : « 100 » → « cent », « 49 51 65 54 » → pairs de chiffres.
   Module sans dépendance : utilisé par les scènes (navigateur) et par les tests (Node). */

const UNITS = ['zéro', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize'];
const TENS = ['', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante'];

function below100(n) {
  if (n < 17) return UNITS[n];
  if (n < 20) return `dix-${UNITS[n - 10]}`;
  if (n < 70) {
    const t = TENS[Math.floor(n / 10)];
    const u = n % 10;
    return u === 0 ? t : u === 1 ? `${t} et un` : `${t}-${UNITS[u]}`;
  }
  if (n < 80) {
    const r = n - 60; // 70 → soixante-dix, 71 → soixante et onze, 77 → soixante-dix-sept
    return r === 11 ? 'soixante et onze' : `soixante-${below100(r)}`;
  }
  const r = n - 80; // 80 → quatre-vingts, 81 → quatre-vingt-un, 91 → quatre-vingt-onze
  return r === 0 ? 'quatre-vingts' : `quatre-vingt-${below100(r)}`;
}

/** Entier en toutes lettres (jusqu'à 999 999). */
export function frNumber(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return '';
  if (n < 0) return `moins ${frNumber(-n)}`;
  if (n < 100) return below100(n);
  if (n < 1000) {
    const h = Math.floor(n / 100);
    const r = n % 100;
    const head = h === 1 ? 'cent' : `${UNITS[h]} cent${r === 0 ? 's' : ''}`;
    return r === 0 ? head : `${head} ${below100(r)}`;
  }
  if (n < 1e6) {
    const th = Math.floor(n / 1000);
    const r = n % 1000;
    const head = th === 1 ? 'mille' : `${frNumber(th).replace(/quatre-vingts$/, 'quatre-vingt')} mille`;
    return r === 0 ? head : `${head} ${frNumber(r)}`;
  }
  return String(n);
}

/** « 40 » → « quarante ouguiyas » (monnaie du pays : le MRU). */
export const ouguiyas = (n) => `${frNumber(n)} ouguiya${Math.round(n) > 1 ? 's' : ''}`;

/** « +222 49 51 65 54 » → « quarante-neuf, cinquante et un, soixante-cinq, cinquante-quatre » (indicatif du pays omis). */
export function phoneWords(phone) {
  let digits = String(phone).replace(/\D/g, '');
  if (digits.length > 8 && digits.startsWith('222')) digits = digits.slice(3);
  const pairs = digits.match(/\d{1,2}/g) || [];
  return pairs.map((p) => (p.length === 2 && p[0] === '0' ? `zéro ${UNITS[Number(p[1])]}` : frNumber(Number(p)))).join(', ');
}
