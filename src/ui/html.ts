const MAP: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Échappe un texte avant de l'insérer dans du HTML. */
export const esc = (s: unknown): string => String(s).replace(/[&<>"']/g, (c) => MAP[c]);

export const plural = (n: number, word: string): string => `${n} ${word}${n > 1 ? 's' : ''}`;
