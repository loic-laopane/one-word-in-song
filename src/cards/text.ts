/** Minuscule, sans accents ni ligatures, pour comparer des mots. */
export function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

/** Découpe en mots (les apostrophes et traits d'union séparent : « d'artifice » → d, artifice). */
export function words(s: string): string[] {
  return normalize(s).split(/[^a-z0-9]+/).filter(Boolean);
}
