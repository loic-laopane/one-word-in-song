import { describe, expect, it } from 'vitest';
import { createGame, DEFAULT_SETTINGS, endBuzz, startCountdown, judgeBuzz, resolveCard, sanitizeSettings, startBuzz, startCard } from '../src/game/engine';
import { allowed, type Lobby, type UiSync } from '../src/net/protocol';

const solo = sanitizeSettings({ ...DEFAULT_SETTINGS, solo: true, perTurn: 1, teams: ['Ana', 'Bob', 'Cat'], colors: ['bleu', 'rouge', 'vert'] });
const newSolo = () => {
  const g = createGame(solo, ['m1', 'm2', 'm3']);
  g.players = ['ana', 'bob', 'cat'];
  startCard(g);
  return g;
};
const lobby: Lobby = {
  gid: 'g', hostName: 'Ana', teams: [], colors: [], started: true, code: null, solo: true,
  players: ['ana', 'bob', 'cat'].map((id, i) => ({ id, name: id, team: null, seat: i, online: true })),
};
const ui: UiSync = { awaitDraw: false, remainingMs: null };

describe('buzzer : réglages', () => {
  it('activé par défaut, temps de réponse borné', () => {
    expect(sanitizeSettings({}).buzzer).toBe(true);
    expect(sanitizeSettings({ buzzer: false }).buzzer).toBe(false);
    expect(sanitizeSettings({}).answerSeconds).toBe(10);
    expect(sanitizeSettings({ answerSeconds: 2 }).answerSeconds).toBe(5);
    expect(sanitizeSettings({ answerSeconds: 99 }).answerSeconds).toBe(30);
    expect(sanitizeSettings({ answerSeconds: 13 }).answerSeconds).toBe(15);
    expect(sanitizeSettings({}).autoResume).toBe(true);
    expect(sanitizeSettings({ autoResume: false }).autoResume).toBe(false);
    expect(sanitizeSettings({}).resumeSeconds).toBe(3);
    expect(sanitizeSettings({ resumeSeconds: 0 }).resumeSeconds).toBe(1);
    expect(sanitizeSettings({ resumeSeconds: 42 }).resumeSeconds).toBe(10);
  });
});

describe('buzzer : déroulé', () => {
  it('le premier qui buzze a la main, les autres attendent', () => {
    const g = newSolo();
    expect(startBuzz(g, 'bob')).toBe(true);
    expect(startBuzz(g, 'cat')).toBe(false);
    expect(g.buzz).toEqual({ by: 'bob', state: 'answer' });
  });
  it('bonne réponse : la chanson et ses points vont à celui qui a buzzé', () => {
    const g = newSolo();
    startBuzz(g, 'cat');
    judgeBuzz(g, true, { song: 's1' });
    expect(g.found).toEqual(['s1']);
    expect(g.foundBy).toEqual([2]);
    expect(g.buzz).toMatchObject({ by: 'cat', state: 'ok', song: 's1', points: 2 });
    endBuzz(g);
    expect(g.buzz).toBeNull();
    startBuzz(g, 'bob');
    judgeBuzz(g, true, { extra: true });
    expect(g.extraBy).toEqual([1]);
    expect(g.buzz).toMatchObject({ state: 'ok', extra: true, points: 1 });
    resolveCard(g, 'done');
    expect(g.scores).toEqual([0, 1, 2]);
    expect(g.buzz).toBeNull();
  });
  it('mauvaise réponse : pénalité, levée si un autre buzze', () => {
    const g = newSolo();
    startBuzz(g, 'bob');
    judgeBuzz(g, false);
    expect(g.buzz).toMatchObject({ state: 'wrong' });
    expect(g.lock).toBe('bob');
    endBuzz(g);
    startBuzz(g, 'bob'); // pénalité finie (l'hôte refuse avant) : il peut rebuzzer
    expect(g.lock).toBeNull();
    judgeBuzz(g, false, { timeout: true });
    expect(g.buzz).toMatchObject({ state: 'wrong', timeout: true });
    endBuzz(g);
    startBuzz(g, 'cat');
    expect(g.lock).toBeNull();
  });
  it('par équipes : les points vont à l’équipe', () => {
    const g = createGame(sanitizeSettings(DEFAULT_SETTINGS), ['m1']);
    startCard(g);
    startBuzz(g, 'x');
    judgeBuzz(g, true, { song: 's2' });
    expect(g.found).toEqual(['s2']);
    expect(g.buzz?.points).toBe(2);
  });
});

describe('buzzer : règles de l’hôte', () => {
  it('seuls ceux qui cherchent buzzent, un à la fois, pas pendant la reprise ni la pénalité', () => {
    const g = newSolo();
    expect(allowed({ t: 'buzz' }, 'ana', lobby, g, ui)).toBe(false); // celui qui tire
    expect(allowed({ t: 'buzz' }, 'bob', lobby, g, ui)).toBe(true);
    expect(allowed({ t: 'buzz' }, 'bob', lobby, g, { ...ui, resumeMs: 1200 })).toBe(false);
    g.lock = 'bob';
    expect(allowed({ t: 'buzz' }, 'bob', lobby, g, { ...ui, lockMs: 4000 })).toBe(false);
    expect(allowed({ t: 'buzz' }, 'cat', lobby, g, { ...ui, lockMs: 4000 })).toBe(true);
    expect(allowed({ t: 'buzz' }, 'bob', lobby, g, ui)).toBe(true); // pénalité finie
    startBuzz(g, 'cat');
    expect(allowed({ t: 'buzz' }, 'bob', lobby, g, ui)).toBe(false);
    const off = newSolo();
    off.settings.buzzer = false;
    expect(allowed({ t: 'buzz' }, 'bob', lobby, off, ui)).toBe(false);
  });
  it('pendant une réponse, celui qui tire ne fait que juger', () => {
    const g = newSolo();
    expect(allowed({ t: 'judge', ok: false }, 'ana', lobby, g, ui)).toBe(false); // personne n'a buzzé
    expect(allowed({ t: 'countdown' }, 'ana', lobby, g, ui)).toBe(false);
    startBuzz(g, 'bob');
    expect(allowed({ t: 'toggle', song: 's1', by: 1 }, 'ana', lobby, g, ui)).toBe(false);
    expect(allowed({ t: 'extra', d: 1, by: 1 }, 'ana', lobby, g, ui)).toBe(false);
    expect(allowed({ t: 'judge', ok: true, song: 's1' }, 'bob', lobby, g, ui)).toBe(false);
    expect(allowed({ t: 'judge', ok: false, timeout: true }, 'ana', lobby, g, ui)).toBe(false); // l'hôte seul
    expect(allowed({ t: 'judge', ok: true }, 'ana', lobby, g, ui)).toBe(false); // bonne réponse, mais laquelle ?
    expect(allowed({ t: 'judge', ok: true, song: 's1' }, 'ana', lobby, g, ui)).toBe(true);
    judgeBuzz(g, true, { song: 's1' });
    expect(allowed({ t: 'buzz' }, 'cat', lobby, g, ui)).toBe(false); // verdict affiché : on attend la reprise
    expect(allowed({ t: 'resume' }, 'ana', lobby, g, ui)).toBe(false); // le top de reprise vient de l'hôte seul
    // Après le verdict, celui qui tire lance le décompte pour tous (une fois).
    expect(allowed({ t: 'countdown' }, 'bob', lobby, g, ui)).toBe(false);
    expect(allowed({ t: 'countdown' }, 'ana', lobby, g, ui)).toBe(true);
    // Celui qui tire est parti : l'hôte peut relancer à sa place.
    const away: Lobby = { ...lobby, players: lobby.players.map((p, i) => ({ ...p, host: i === 1, online: i !== 0 })) };
    expect(allowed({ t: 'countdown' }, 'bob', away, g, ui)).toBe(true);
    expect(allowed({ t: 'countdown' }, 'cat', away, g, ui)).toBe(false);
    expect(startCountdown(g)).toBe(true);
    expect(startCountdown(g)).toBe(false);
    expect(allowed({ t: 'countdown' }, 'ana', lobby, g, ui)).toBe(false);
    expect(allowed({ t: 'buzz' }, 'cat', lobby, g, ui)).toBe(false);
    endBuzz(g);
    expect(g.buzz).toBeNull();
    expect(allowed({ t: 'finish' }, 'ana', lobby, g, ui)).toBe(true);
  });
  it('on ne termine pas la carte pendant une réponse', () => {
    const g = newSolo();
    startBuzz(g, 'bob');
    expect(allowed({ t: 'finish', pass: true }, 'ana', lobby, g, ui)).toBe(false);
  });
});
