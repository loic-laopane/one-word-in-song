/** Couleurs d'équipe au choix. `text` : couleur lisible posée sur `hex` (en-tête des cartes). */
export interface TeamColor {
  id: string;
  /** Nom de la couleur, accordé avec « équipe » : « Équipe Bleue ». */
  team: string;
  label: string;
  hex: string;
  text: string;
}

export const TEAM_PALETTE: readonly TeamColor[] = [
  { id: 'bleu', team: 'Bleue', label: 'Bleu', hex: '#2f6fe0', text: '#fff' },
  { id: 'rouge', team: 'Rouge', label: 'Rouge', hex: '#dc3f3b', text: '#fff' },
  { id: 'vert', team: 'Verte', label: 'Vert', hex: '#139463', text: '#fff' },
  { id: 'jaune', team: 'Jaune', label: 'Jaune', hex: '#f2b01e', text: '#2a1f00' },
  { id: 'violet', team: 'Violette', label: 'Violet', hex: '#8a4fe0', text: '#fff' },
  { id: 'orange', team: 'Orange', label: 'Orange', hex: '#e56a10', text: '#fff' },
  { id: 'rose', team: 'Rose', label: 'Rose', hex: '#d94289', text: '#fff' },
  { id: 'turquoise', team: 'Turquoise', label: 'Turquoise', hex: '#0f97a8', text: '#fff' },
];

export function teamColor(id: string | undefined): TeamColor {
  return TEAM_PALETTE.find((c) => c.id === id) ?? TEAM_PALETTE[0];
}

/** Première couleur que n'utilise aucune des équipes données. */
export function freeColor(used: readonly string[]): string {
  return (TEAM_PALETTE.find((c) => !used.includes(c.id)) ?? TEAM_PALETTE[0]).id;
}

/** Une couleur valide et différente par équipe : on garde l'ordre donné, on complète avec les couleurs libres. */
export function sanitizeColors(input: unknown, count: number): string[] {
  const out: string[] = [];
  const list = Array.isArray(input) ? input : [];
  for (let i = 0; i < count; i++) {
    const id = String(list[i] ?? '');
    out.push(TEAM_PALETTE.some((c) => c.id === id) && !out.includes(id) ? id : '');
  }
  for (let i = 0; i < count; i++) if (!out[i]) out[i] = freeColor(out);
  return out;
}

/** Nom par défaut d'une équipe de cette couleur. */
export const defaultTeamName = (id: string) => `Équipe ${teamColor(id).team}`;
