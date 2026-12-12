import { describe, expect, it } from 'vitest';
import { defaultTeamName, freeColor, sanitizeColors, TEAM_PALETTE } from '../src/game/colors';
import { sanitizeSettings } from '../src/game/engine';

describe('couleurs des équipes', () => {
  it('donne une couleur différente à chaque équipe', () => {
    expect(sanitizeColors(['rouge', 'rouge', 'inconnue'], 3)).toEqual(['rouge', 'bleu', 'vert']);
  });
  it('complète les anciens réglages sans couleur', () => {
    expect(sanitizeSettings({ teams: ['A', 'B', 'C'] }).colors).toEqual(['bleu', 'rouge', 'vert']);
  });
  it('suit le nombre d\'équipes', () => {
    expect(sanitizeSettings({ teams: ['A', 'B'], colors: ['jaune', 'rose', 'vert'] }).colors).toEqual(['jaune', 'rose']);
  });
  it('propose une couleur libre', () => {
    expect(freeColor(['bleu', 'rouge'])).toBe('vert');
    expect(TEAM_PALETTE.length).toBeGreaterThanOrEqual(4);
  });
  it('accorde le nom par défaut', () => {
    expect(defaultTeamName('vert')).toBe('Équipe Verte');
  });
});
