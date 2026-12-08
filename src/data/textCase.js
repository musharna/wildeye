/**
 * Labels are written in sentence case (grill_wildeye_visual_update_2026-10-20, Q10): the first letter
 * capitalised and the rest left as the source wrote it, so "Aedes albopictus", "West Nile virus" and
 * "SE Pacific" keep their case. Never upper-case a whole label: it hides a binomial's genus/species
 * case and maps µ to M in unit strings.
 * @param {string} s
 * @returns {string}
 */
export const sentenceCase = (s) => {
  const t = String(s ?? '');
  return t ? t[0].toUpperCase() + t.slice(1) : t;
};

/** Words a Title Case name keeps lowercase unless they come first ("Chicken of the Woods"). */
const SMALL_WORDS = new Set(['of', 'the', 'and', 'in', 'on', 'a']);

/**
 * The one rule for a species COMMON name on screen, wherever it shows (the species panel and its pill, the What lives here card, layer
 * popups, chips and legends): Title Case. The first letter of each space-separated word is capital, except SMALL_WORDS after the first;
 * letters after a hyphen stay as the source gives them ("Red-tailed Hawk", "Tree-of-Heaven"), and no letter the source capitalized is
 * lowered, so proper nouns stay. Every other label (a disease, a group such as "whales & dolphins", a gear type) keeps sentenceCase, and
 * a scientific name is never passed here. When `sci` is given and the name is that scientific name (a source with no common name puts the
 * binomial in the name field: xeno-canto's "Eumodicogryllus bordigalensis" in the sightings file), the name comes back as given. Null
 * stays null.
 * @param {string|null|undefined} name
 * @param {string|null} [sci] the record's scientific name, where the source gives one
 * @returns {string|null}
 */
export function titleCaseName(name, sci = null) {
  if (typeof name !== 'string') return name ?? null;
  if (typeof sci === 'string' && sci.trim() && name.trim().toLowerCase() === sci.trim().toLowerCase()) return name;
  return name.split(' ').map((word, i) => (i > 0 && SMALL_WORDS.has(word) ? word : word.replace(/^\p{Ll}/u, (first) => first.toUpperCase()))).join(' ');
}
