// L'espace fine insécable est le séparateur de milliers du français. Le groupement est écrit ici
// plutôt que confié à `toLocaleString`, dont le séparateur varie selon les données ICU du moteur.
const THOUSANDS_SEPARATOR = ' ';

export function formatCount(value: number): string {
  const digits = String(Math.trunc(value));
  return digits.replace(/\B(?=(\d{3})+(?!\d))/gu, THOUSANDS_SEPARATOR);
}
