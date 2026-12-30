import { describe, expect, it } from 'vitest';
import { addExtra, cardPoints, createGame, DEFAULT_SETTINGS, leaders, livePoints, nextTeam, resolveCard, sanitizeSettings, startCard, toggleSong } from '../src/game/engine';

const base = { ...DEFAULT_SETTINGS, teams: ['A', 'B'], perTurn: 2 };
const deckOf = (n: number) => Array.from({ length: n }, (_, i) => `m${i + 1}`);

describe('réglages', () => {
  it('a les réglages par défaut attendus', () => {
    const s = sanitizeSettings(null);
    expect(s.seconds).toBe(60);
    expect(s.perTurn).toBe(2);
    expect(s.deckSize).toBe(12);
  });
  it('borne les valeurs', () => {
    const s = sanitizeSettings({ teams: ['x'], perTurn: 99, seconds: 3, deckSize: 0 });
    expect(s.teams).toHaveLength(2);
    expect(s.perTurn).toBe(10);
    expect(s.seconds).toBe(20);
    expect(s.deckSize).toBe(2);
  });
});

describe('barème', () => {
  it('2 points pour la première proposition, puis 1 point par chanson', () => {
    expect(cardPoints(0, 0)).toBe(0);
    expect(cardPoints(1, 0)).toBe(2);
    expect(cardPoints(3, 0)).toBe(4);
    expect(cardPoints(0, 2)).toBe(2); // hors liste seulement : 1 point chacune
    expect(cardPoints(2, 1)).toBe(4);
  });
});

describe('partie', () => {
  it('valide les chansons, compte les points et alterne les équipes', () => {
    const g = createGame(base, deckOf(6));
    expect(startCard(g)).toBe('m1');
    toggleSong(g, 's1'); toggleSong(g, 's2'); toggleSong(g, 's2'); // s2 annulée
    addExtra(g, 1); addExtra(g, 1); addExtra(g, -1);
    expect(livePoints(g)).toBe(3);
    resolveCard(g, 'done');
    expect(g.phase).toBe('result');
    expect(g.turn[0]).toEqual({ cardId: 'm1', outcome: 'done', found: ['s1'], extra: 1, points: 3 });
    startCard(g);
    expect(g.found).toEqual([]);
    resolveCard(g, 'timeout');
    expect(g.phase).toBe('summary');
    expect(g.scores).toEqual([3, 0]);
    nextTeam(g);
    expect(g.team).toBe(1);
    startCard(g); toggleSong(g, 's9'); resolveCard(g, 'timeout');
    startCard(g); resolveCard(g, 'done');
    nextTeam(g);
    expect(g.team).toBe(0);
    expect(g.round).toBe(2);
    expect(leaders(g)).toEqual([0]);
  });

  it('compte les cartes jouées par équipe (défausses du plateau)', () => {
    const g = createGame({ ...DEFAULT_SETTINGS, perTurn: 2 }, ['a', 'b', 'c', 'd', 'e']);
    expect(g.played).toEqual([0, 0]);
    startCard(g); resolveCard(g, 'done');
    resolveCard(g, 'done'); // double appui : ignoré
    startCard(g); resolveCard(g, 'timeout');
    nextTeam(g);
    startCard(g); resolveCard(g, 'done');
    expect(g.played).toEqual([2, 1]);
  });

  it("ignore les gestes hors d'une carte et finit quand le paquet est vide", () => {
    const g = createGame(base, deckOf(1));
    toggleSong(g, 's1'); addExtra(g, 1);
    expect(g.found).toEqual([]);
    startCard(g); resolveCard(g, 'done');
    expect(g.phase).toBe('summary');
    nextTeam(g);
    expect(g.phase).toBe('end');
  });
});
