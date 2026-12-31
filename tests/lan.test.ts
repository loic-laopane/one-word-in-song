import { describe, expect, it, vi, afterEach } from 'vitest';
import { createGame, DEFAULT_SETTINGS, resolveCard, startCard, nextTeam } from '../src/game/engine';
import { decodeCode, encodeCode } from '../src/net/code';
import type { Addr, GuestEvent, Lan, PeerEvent } from '../src/net/lan';
import { allowed, drawerOf, joinTeam, roleOf, startProblem, type Lobby, type Snapshot } from '../src/net/protocol';
import { GuestSession, HostSession } from '../src/net/session';

const lobbyOf = (): Lobby => ({
  gid: 'g1', hostName: 'Ana', teams: ['Bleue', 'Rouge'], colors: ['bleu', 'rouge'], started: false, code: null,
  players: [{ id: 'ana', name: 'Ana', team: null, seat: 0, online: true, host: true }],
});

describe('code de partie', () => {
  it('aller-retour sur un réseau /24', () => {
    expect(encodeCode('192.168.1.42', 47820)).toBe('420');
    expect(encodeCode('10.0.0.254', 47823)).toBe('2543');
    expect(decodeCode('420', '192.168.1.7')).toEqual({ host: '192.168.1.42', port: 47820 });
    expect(decodeCode('2543', '10.0.0.3')).toEqual({ host: '10.0.0.254', port: 47823 });
  });
  it('refuse les codes impossibles', () => {
    expect(decodeCode('5', '192.168.1.7')).toBeNull();
    expect(decodeCode('2559', '192.168.1.7')).toBeNull();
    expect(decodeCode('420', null)).toBeNull();
    expect(encodeCode('192.168.1.42', 47900)).toBeNull();
  });
});

describe('salon et rôles', () => {
  const lobby = lobbyOf();
  lobby.players.push(
    { id: 'bob', name: 'Bob', team: null, seat: 0, online: true },
    { id: 'cat', name: 'Cat', team: null, seat: 0, online: true },
    { id: 'dan', name: 'Dan', team: null, seat: 0, online: true },
  );
  it('il faut que tout le monde ait choisi, et 2 joueurs par équipe', () => {
    expect(startProblem(lobby)).toMatch(/pas choisi/);
    joinTeam(lobby, 'ana', 0); joinTeam(lobby, 'bob', 0); joinTeam(lobby, 'cat', 1);
    expect(startProblem(lobby)).toMatch(/pas choisi/);
    joinTeam(lobby, 'dan', 0);
    expect(startProblem(lobby)).toMatch(/au moins 2 joueurs dans Rouge/);
    joinTeam(lobby, 'dan', 1);
    expect(startProblem(lobby)).toBeNull();
  });
  it('celui qui tire change à chaque tour', () => {
    expect(drawerOf(lobby, 0, 1)?.id).toBe('ana');
    expect(drawerOf(lobby, 0, 2)?.id).toBe('bob');
    expect(drawerOf(lobby, 0, 3)?.id).toBe('ana');
    expect(drawerOf(lobby, 1, 1)?.id).toBe('cat');
    const g = createGame(DEFAULT_SETTINGS, ['a', 'b', 'c', 'd']);
    expect(roleOf(lobby, g, 'ana')).toBe('drawer');
    expect(roleOf(lobby, g, 'bob')).toBe('partner');
    expect(roleOf(lobby, g, 'cat')).toBe('spectator');
  });
  it('seul celui qui tire joue la carte, seule l’équipe suivante lance son tour', () => {
    const g = createGame({ ...DEFAULT_SETTINGS, perTurn: 1 }, ['a', 'b', 'c', 'd']);
    const ui = { awaitDraw: false, remainingMs: null };
    expect(allowed({ t: 'draw' }, 'ana', lobby, g, ui)).toBe(true);
    expect(allowed({ t: 'draw' }, 'bob', lobby, g, ui)).toBe(false);
    startCard(g);
    expect(allowed({ t: 'toggle', song: 's001' }, 'ana', lobby, g, ui)).toBe(true);
    expect(allowed({ t: 'toggle', song: 's001' }, 'bob', lobby, g, ui)).toBe(false);
    expect(allowed({ t: 'extra', d: 1 }, 'ana', lobby, g, ui)).toBe(true);
    expect(allowed({ t: 'extra', d: -1 }, 'ana', lobby, g, ui)).toBe(false);
    expect(allowed({ t: 'finish' }, 'cat', lobby, g, ui)).toBe(false);
    expect(allowed({ t: 'finish' }, 'ana', lobby, g, ui)).toBe(true);
    expect(allowed({ t: 'timeout' }, 'ana', lobby, g, ui)).toBe(false);
    resolveCard(g, 'done');
    expect(g.phase).toBe('summary');
    expect(allowed({ t: 'nextTeam' }, 'ana', lobby, g, ui)).toBe(false);
    expect(allowed({ t: 'nextTeam' }, 'dan', lobby, g, ui)).toBe(true);
    nextTeam(g);
    expect(roleOf(lobby, g, 'cat')).toBe('drawer');
    expect(roleOf(lobby, g, 'ana')).toBe('spectator');
  });
  it('on ne change plus d’équipe une fois la partie lancée', () => {
    const l = lobbyOf();
    l.started = true;
    expect(joinTeam(l, 'ana', 1)).toBe(false);
  });
});

/* Réseau en mémoire : un hôte, des invités. */
function fakeNet() {
  let onPeer: ((ev: PeerEvent) => void) | null = null;
  const clients = new Map<string, (ev: GuestEvent) => void>();
  let n = 0;
  let up = true;
  const deliver = (fn: () => void) => queueMicrotask(fn);
  const hostLan: Lan = {
    kind: 'web',
    async startServer(_name, _gid, cb) { onPeer = cb; up = true; return { code: '1234', addr: { host: 'h', port: 1 }, url: null }; },
    send: (peer, msg) => { const c = clients.get(peer); const copy = JSON.parse(JSON.stringify(msg)); if (c) deliver(() => c({ type: 'message', data: copy })); },
    broadcast: (msg) => clients.forEach((c) => { const copy = JSON.parse(JSON.stringify(msg)); deliver(() => c({ type: 'message', data: copy })); }),
    kick: (peer) => { const c = clients.get(peer); clients.delete(peer); if (c) deliver(() => c({ type: 'close' })); },
    stopServer: () => { up = false; onPeer = null; const all = [...clients.values()]; clients.clear(); all.forEach((c) => deliver(() => c({ type: 'close' }))); },
    discover: () => () => undefined,
    resolveCode: async () => null,
    connect: async () => undefined, write: () => undefined, disconnect: () => undefined,
  };
  const guestLan = (): Lan => {
    let me: string | null = null;
    return {
      ...hostLan,
      async connect(_addr: Addr, cb) {
        if (!up || !onPeer) throw new Error('down');
        me = `p${++n}`;
        clients.set(me, cb);
        const peer = me;
        onPeer({ type: 'join', peer });
      },
      write(msg) { const peer = me; const copy = JSON.parse(JSON.stringify(msg)); if (peer && onPeer) { const p = onPeer; deliver(() => p({ type: 'message', peer, data: copy })); } },
      disconnect() { if (me && clients.delete(me)) { const peer = me; onPeer?.({ type: 'leave', peer }); } me = null; },
    };
  };
  return { hostLan, guestLan, down: () => hostLan.stopServer() };
}

const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

describe('sessions', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('salon partagé, actions ordonnées, instantané pour qui revient', async () => {
    const net = fakeNet();
    const intents: string[] = [];
    const host: HostSession = new HostSession(net.hostLan, lobbyOf(), 'ana', {
      onLobby: () => undefined,
      onIntent: (from, a) => intents.push(`${from}:${a.t}`),
      snapshot: (): Snapshot => ({ lobby: host.lobby, game: null, ui: { awaitDraw: false, remainingMs: null } }),
    });
    await host.open();
    const seen: string[] = [];
    let lobbySeen: Lobby | null = null;
    const bob = new GuestSession(net.guestLan(), { id: 'bob', name: 'Bob' }, {
      onLobby: (l) => { lobbySeen = l; }, onAction: (a) => seen.push(a.t), onSync: () => seen.push('sync'), onStatus: () => undefined,
    });
    await bob.join({ host: 'h', port: 1 });
    await flush();
    expect(lobbySeen!.players.map((p) => p.name)).toEqual(['Ana', 'Bob']);
    bob.setTeam(1);
    await flush();
    expect(host.lobby.players[1].team).toBe(1);
    bob.act({ t: 'draw' });
    await flush();
    expect(intents).toEqual(['bob:draw']);
    host.dispatch({ t: 'draw' });
    host.dispatch({ t: 'finish' });
    await flush();
    expect(seen).toEqual(['draw', 'finish']);
    // Partie lancée : un inconnu est refusé, un joueur connu revient et reçoit l'instantané.
    host.lobby.started = true;
    let refused = '';
    const eve = new GuestSession(net.guestLan(), { id: 'eve', name: 'Eve' }, {
      onLobby: () => undefined, onAction: () => undefined, onSync: () => undefined, onStatus: (s, r) => { if (s === 'refused') refused = r ?? ''; },
    });
    await eve.join({ host: 'h', port: 1 });
    await flush();
    expect(refused).toMatch(/déjà commencé/);
    const bob2 = new GuestSession(net.guestLan(), { id: 'bob', name: 'Bob' }, {
      onLobby: () => undefined, onAction: () => undefined, onSync: () => seen.push('sync2'), onStatus: () => undefined,
    });
    await bob2.join({ host: 'h', port: 1 });
    await flush();
    expect(seen).toContain('sync2');
    expect(host.lobby.players.filter((p) => p.id === 'bob')).toHaveLength(1);
    bob.leave(); bob2.leave(); host.close();
  });

  it('un plateau suit la partie sans être un joueur', async () => {
    const net = fakeNet();
    const intents: string[] = [];
    const host: HostSession = new HostSession(net.hostLan, lobbyOf(), 'ana', {
      onLobby: () => undefined,
      onIntent: (from, a) => intents.push(`${from}:${a.t}`),
      snapshot: (): Snapshot => ({ lobby: host.lobby, game: null, ui: { awaitDraw: false, remainingMs: null } }),
    });
    await host.open();
    const seen: string[] = [];
    let lobbySeen: Lobby | null = null;
    const board = new GuestSession(net.guestLan(), { id: 'tv', name: 'Plateau' }, {
      onLobby: (l) => { lobbySeen = l; }, onAction: (a) => seen.push(a.t), onSync: () => seen.push('sync'), onStatus: () => undefined,
    }, () => Date.now(), 'board');
    await board.join({ host: 'h', port: 1 });
    await flush();
    // Pas dans les joueurs, mais compté comme écran connecté.
    expect(host.lobby.players.map((p) => p.id)).toEqual(['ana']);
    expect(lobbySeen!.boards).toBe(1);
    // Il reçoit les actions, mais les siennes sont ignorées (même une fois la partie lancée).
    host.dispatch({ t: 'draw' });
    board.act({ t: 'finish' });
    board.setTeam(0);
    await flush();
    expect(seen).toEqual(['draw']);
    expect(intents).toEqual([]);
    expect(host.lobby.players[0].team).toBeNull();
    // Partie lancée : un plateau peut encore arriver, il reçoit l'instantané.
    host.lobby.started = true;
    const board2 = new GuestSession(net.guestLan(), { id: 'tv2', name: 'Plateau' }, {
      onLobby: () => undefined, onAction: () => undefined, onSync: () => seen.push('sync2'), onStatus: () => undefined,
    }, () => Date.now(), 'board');
    await board2.join({ host: 'h', port: 1 });
    await flush();
    expect(seen).toContain('sync2');
    expect(host.lobby.boards).toBe(2);
    board.leave();
    await flush();
    expect(host.lobby.boards).toBe(1);
    board2.leave(); host.close();
  });

  it('refuse un téléphone qui n’a pas la même version', async () => {
    const net = fakeNet();
    const host: HostSession = new HostSession(net.hostLan, lobbyOf(), 'ana', {
      onLobby: () => undefined, onIntent: () => undefined,
      snapshot: (): Snapshot => ({ lobby: host.lobby, game: null, ui: { awaitDraw: false, remainingMs: null } }),
    });
    await host.open();
    let refused = '';
    // Ancienne application : son « hello » n'a pas de version.
    const lan = net.guestLan();
    await lan.connect({ host: 'h', port: 1 }, (ev) => {
      const d = ev.type === 'message' ? ev.data as { t: string; reason?: string } : null;
      if (d?.t === 'refused') refused = d.reason ?? '';
    });
    lan.write({ t: 'hello', id: 'old', name: 'Old' });
    await flush();
    expect(refused).toMatch(/même version/);
    expect(host.lobby.players.map((p) => p.id)).not.toContain('old');
    host.close();
  });

  it('quitte un hôte qui n’a pas la même version', async () => {
    const net = fakeNet();
    const host: HostSession = new HostSession(net.hostLan, lobbyOf(), 'ana', {
      onLobby: () => undefined, onIntent: () => undefined,
      snapshot: (): Snapshot => ({ lobby: host.lobby, game: null, ui: { awaitDraw: false, remainingMs: null } }),
    });
    await host.open();
    // Ancien hôte : son « welcome » n'a pas de version.
    const send = net.hostLan.send;
    net.hostLan.send = (peer, msg) => send(peer, (msg as { t: string }).t === 'welcome' ? { t: 'welcome', you: 'bob' } : msg);
    let refused = '';
    const bob = new GuestSession(net.guestLan(), { id: 'bob', name: 'Bob' }, {
      onLobby: () => undefined, onAction: () => undefined, onSync: () => undefined, onStatus: (s, r) => { if (s === 'refused') refused = r ?? ''; },
    });
    await bob.join({ host: 'h', port: 1 });
    await flush();
    expect(refused).toMatch(/même version/);
    host.close();
  });

  it("l'invité attend l'hôte coupé puis se reconnecte tout seul", async () => {
    vi.useFakeTimers();
    const net = fakeNet();
    const host: HostSession = new HostSession(net.hostLan, lobbyOf(), 'ana', {
      onLobby: () => undefined, onIntent: () => undefined,
      snapshot: (): Snapshot => ({ lobby: host.lobby, game: null, ui: { awaitDraw: false, remainingMs: null } }),
    });
    await host.open();
    const statuses: string[] = [];
    const bob = new GuestSession(net.guestLan(), { id: 'bob', name: 'Bob' }, {
      onLobby: () => undefined, onAction: () => undefined, onSync: () => undefined, onStatus: (s) => statuses.push(s),
    });
    await bob.join({ host: 'h', port: 1 });
    await flush();
    net.down(); // l'hôte perd le réseau
    await flush();
    expect(statuses[statuses.length - 1]).toBe('lost');
    await vi.advanceTimersByTimeAsync(6000);
    expect(statuses[statuses.length - 1]).toBe('lost'); // toujours en attente
    await host.open(); // il revient
    await vi.advanceTimersByTimeAsync(3000);
    expect(statuses[statuses.length - 1]).toBe('online');
    expect(host.lobby.players.find((p) => p.id === 'bob')?.online).toBe(true);
    bob.leave(); host.close();
  });
});
