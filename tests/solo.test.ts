import { describe, expect, it } from 'vitest';
import { addExtra, createGame, DEFAULT_SETTINGS, nextTeam, resolveCard, sanitizeSettings, soloGains, startCard, toggleSong } from '../src/game/engine';
import { allowed, roleOf, startProblem, type Lobby } from '../src/net/protocol';

const settings = sanitizeSettings({ ...DEFAULT_SETTINGS, solo: true, perTurn: 1, teams: ['Ana', 'Bob', 'Cat'], colors: ['bleu', 'rouge', 'vert'] });
const newSolo = () => {
  const g = createGame(settings, ['m1', 'm2', 'm3', 'm4']);
  g.players = ['ana', 'bob', 'cat'];
  return g;
};
const lobby: Lobby = {
  gid: 'g', hostName: 'Ana', teams: [], colors: [], started: true, code: null, solo: true,
  players: ['ana', 'bob', 'cat'].map((id, i) => ({ id, name: id, team: null, seat: i, online: true })),
};
const ui = { awaitDraw: false, remainingMs: null };

describe('chacun pour soi : réglages', () => {
  it('accepte jusqu’à 8 joueurs, au moins 2', () => {
    const many = sanitizeSettings({ solo: true, teams: Array.from({ length: 10 }, (_, i) => `J${i}`) });
    expect(many.teams).toHaveLength(8);
    expect(many.colors).toHaveLength(8);
    expect(sanitizeSettings({ solo: true, teams: ['Seul'] }).teams).toEqual(['Seul', 'Joueur 2']);
    expect(sanitizeSettings({ teams: Array.from({ length: 6 }, (_, i) => `E${i}`) }).teams).toHaveLength(4);
  });
});

describe('chacun pour soi : points', () => {
  it('chaque chanson rapporte à celui qui l’a trouvée', () => {
    expect(soloGains(3, 0, [1, 2, 1], [2])).toEqual([0, 3, 2]);
  });
  it('personne ne trouve : un point pour celui qui a tiré', () => {
    expect(soloGains(3, 1, [], [])).toEqual([0, 1, 0]);
  });
  it('valide, annule et attribue pendant une carte', () => {
    const g = newSolo();
    startCard(g);
    toggleSong(g, 's1'); // sans joueur : refusé
    expect(g.found).toEqual([]);
    toggleSong(g, 's1', 0); // celui qui tire ne peut pas se l'attribuer
    expect(g.found).toEqual([]);
    toggleSong(g, 's1', 1); toggleSong(g, 's2', 2); toggleSong(g, 's1'); toggleSong(g, 's3', 2);
    expect(g.found).toEqual(['s2', 's3']);
    expect(g.foundBy).toEqual([2, 2]);
    addExtra(g, 1, 1); addExtra(g, 1, 2); addExtra(g, -1);
    expect(g.extra).toBe(1);
    resolveCard(g, 'done');
    expect(g.scores).toEqual([0, 1, 3]);
    expect(g.offList).toEqual([{ cardId: 'm1', n: 1 }]);
    expect(g.phase).toBe('summary');
    nextTeam(g);
    expect(g.team).toBe(1); // au joueur suivant de tirer
  });
  it('carte sans chanson trouvée', () => {
    const g = newSolo();
    startCard(g);
    resolveCard(g, 'timeout');
    expect(g.scores).toEqual([1, 0, 0]);
    expect(g.offList).toEqual([]);
  });
});

describe('chacun pour soi : réseau', () => {
  it('2 joueurs au moins pour lancer', () => {
    expect(startProblem({ ...lobby, players: lobby.players.slice(0, 1) })).toMatch(/au moins 2/);
    expect(startProblem(lobby)).toBeNull();
  });
  it('rôles et droits', () => {
    const g = newSolo();
    expect(roleOf(lobby, g, 'ana')).toBe('drawer');
    expect(roleOf(lobby, g, 'bob')).toBe('partner');
    expect(allowed({ t: 'draw' }, 'ana', lobby, g, ui)).toBe(true);
    expect(allowed({ t: 'draw' }, 'bob', lobby, g, ui)).toBe(false);
    startCard(g);
    expect(allowed({ t: 'toggle', song: 's1' }, 'ana', lobby, g, ui)).toBe(false); // il faut dire qui
    expect(allowed({ t: 'toggle', song: 's1', by: 0 }, 'ana', lobby, g, ui)).toBe(false);
    expect(allowed({ t: 'toggle', song: 's1', by: 2 }, 'ana', lobby, g, ui)).toBe(true);
    expect(allowed({ t: 'extra', d: 1, by: 9 }, 'ana', lobby, g, ui)).toBe(false);
    expect(allowed({ t: 'extra', d: 1, by: 1 }, 'ana', lobby, g, ui)).toBe(true);
    expect(allowed({ t: 'finish', pass: true }, 'ana', lobby, g, ui)).toBe(true);
    resolveCard(g, 'done');
    expect(allowed({ t: 'nextTeam' }, 'cat', lobby, g, ui)).toBe(false);
    expect(allowed({ t: 'nextTeam' }, 'bob', lobby, g, ui)).toBe(true);
  });
});

describe('chacun pour soi : joueurs partis', () => {
  it('ne comptent pas pour lancer', () => {
    const l: Lobby = { ...lobby, players: lobby.players.map((p, i) => ({ ...p, online: i === 0 })) };
    expect(startProblem(l)).toMatch(/au moins 2/);
  });
});
