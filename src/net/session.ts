/**
 * Sessions réseau du multijoueur local : l'hôte (fait foi, garde le salon) et l'invité (suit l'hôte,
 * se reconnecte tout seul). La partie elle-même est jouée par l'app : ces classes ne transportent que
 * des actions, le salon et des instantanés.
 */
import type { Addr, FoundGame, Lan, PeerEvent } from './lan';
import { LIMITS } from '../game/engine';
import { joinTeam, PROTOCOL, type Action, type Down, type Lobby, type Snapshot, type Up } from './protocol';

const PING_MS = 2000;
const VERSION_MISMATCH = "Vos applications n'ont pas la même version : installez la dernière sur chaque téléphone.";
/** Sans nouvelles depuis ce temps, la connexion est tenue pour perdue. */
const SILENCE_MS = 7500;
const RETRY_MS = 2500;

export interface HostHooks {
  onLobby(lobby: Lobby): void;
  /** Un joueur demande une action : l'app vérifie qu'elle est permise, puis la diffuse. */
  onIntent(from: string, a: Action): void;
  /** État complet pour un joueur qui arrive ou revient en cours de partie. */
  snapshot(): Snapshot;
}

export class HostSession {
  seq = 0;
  private peers = new Map<string, string>();
  /** Écrans communs (plateau) : ils reçoivent tout, n'agissent sur rien. */
  private boards = new Set<string>();
  private seen = new Map<string, number>();
  private beat: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly lan: Lan,
    public lobby: Lobby,
    public readonly me: string,
    private readonly hooks: HostHooks,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** Ouvre la partie sur le réseau (aussi pour la reprendre après un redémarrage de l'app). */
  async open(): Promise<void> {
    const { code, url } = await this.lan.startServer(`Partie de ${this.lobby.hostName}`, this.lobby.gid, (ev) => this.onPeer(ev));
    this.lobby.code = code;
    this.lobby.url = url;
    if (this.beat) clearInterval(this.beat);
    this.beat = setInterval(() => this.heartbeat(), PING_MS);
    this.changed();
  }

  private send(peer: string, m: Down) { this.lan.send(peer, m); }
  private broadcast(m: Down) { this.lan.broadcast(m); }

  private heartbeat() {
    this.broadcast({ t: 'ping' });
    const t = this.now();
    for (const [peer, last] of this.seen) {
      if (t - last > SILENCE_MS) {
        this.lan.kick(peer);
        this.onPeer({ type: 'leave', peer });
      }
    }
  }

  onPeer(ev: PeerEvent): void {
    if (ev.type === 'join') { this.seen.set(ev.peer, this.now()); return; }
    if (ev.type === 'leave') {
      this.seen.delete(ev.peer);
      if (this.boards.delete(ev.peer)) { this.changed(); return; }
      const id = this.peers.get(ev.peer);
      this.peers.delete(ev.peer);
      const p = this.lobby.players.find((x) => x.id === id);
      if (p && ![...this.peers.values()].includes(p.id)) { p.online = false; this.changed(); }
      return;
    }
    this.seen.set(ev.peer, this.now());
    const m = ev.data as Up | null;
    if (!m || typeof m !== 'object') return;
    if (m.t === 'hello') { this.hello(ev.peer, m); return; }
    if (this.boards.has(ev.peer)) {
      if (m.t === 'resync') this.send(ev.peer, { t: 'sync', seq: this.seq, snap: this.hooks.snapshot() });
      return; // un plateau ne joue pas
    }
    const id = this.peers.get(ev.peer);
    if (!id) return;
    if (m.t === 'team') { if (joinTeam(this.lobby, id, m.team)) this.changed(); }
    else if (m.t === 'act') this.hooks.onIntent(id, m.a);
    else if (m.t === 'resync') this.send(ev.peer, { t: 'sync', seq: this.seq, snap: this.hooks.snapshot() });
  }

  private hello(peer: string, m: Extract<Up, { t: 'hello' }>) {
    if (m.v !== PROTOCOL) { this.send(peer, { t: 'refused', reason: VERSION_MISMATCH }); return; }
    if (m.gid && m.gid !== this.lobby.gid) { this.send(peer, { t: 'refused', reason: "Cette partie n'existe plus." }); return; }
    const id = String(m.id).slice(0, 40);
    if (m.role === 'board') { this.board(peer, id); return; }
    const name = String(m.name ?? '').trim().slice(0, 20) || 'Joueur';
    let p = this.lobby.players.find((x) => x.id === id);
    if (!p) {
      if (this.lobby.started) { this.send(peer, { t: 'refused', reason: 'La partie a déjà commencé.' }); return; }
      if (this.lobby.solo && this.lobby.players.filter((x) => x.online).length >= LIMITS.players.max) {
        this.send(peer, { t: 'refused', reason: `La partie est complète (${LIMITS.players.max} joueurs).` });
        return;
      }
      p = { id, name, team: null, seat: 0, online: true };
      this.lobby.players.push(p);
    }
    // Le même joueur sur une ancienne connexion (il revient après une coupure) : on garde la nouvelle.
    for (const [other, pid] of this.peers) if (pid === id && other !== peer) { this.peers.delete(other); this.seen.delete(other); this.lan.kick(other); }
    this.peers.set(peer, id);
    if (!this.lobby.started) p.name = name;
    p.online = true;
    this.send(peer, { t: 'welcome', you: id, v: PROTOCOL });
    this.changed();
    if (this.lobby.started) this.send(peer, { t: 'sync', seq: this.seq, snap: this.hooks.snapshot() });
  }

  /** Un écran commun arrive (ou revient) : le salon, et la partie si elle a commencé. */
  private board(peer: string, id: string) {
    if (this.peers.has(peer)) return; // déjà joueur sur cette connexion
    this.boards.add(peer);
    this.send(peer, { t: 'welcome', you: id, v: PROTOCOL });
    this.changed();
    if (this.lobby.started) this.send(peer, { t: 'sync', seq: this.seq, snap: this.hooks.snapshot() });
  }

  /** Le salon a changé : tout le monde le reçoit. */
  changed(): void {
    this.lobby.boards = this.boards.size;
    this.broadcast({ t: 'lobby', lobby: this.lobby });
    this.hooks.onLobby(this.lobby);
  }

  setMyTeam(team: number): void {
    if (joinTeam(this.lobby, this.me, team)) this.changed();
  }

  /** Diffuse une action acceptée (l'hôte l'applique lui-même de son côté). */
  dispatch(a: Action): void {
    this.seq += 1;
    this.broadcast({ t: 'act', seq: this.seq, a });
  }

  close(reason = "L'hôte a mis fin à la partie."): void {
    this.broadcast({ t: 'closed', reason });
    if (this.beat) clearInterval(this.beat);
    this.beat = null;
    this.lan.stopServer();
  }
}

export type GuestStatus = 'connecting' | 'online' | 'lost' | 'closed' | 'refused';

export interface GuestHooks {
  onLobby(lobby: Lobby): void;
  onAction(a: Action): void;
  onSync(snap: Snapshot): void;
  onStatus(status: GuestStatus, reason?: string): void;
}

export class GuestSession {
  status: GuestStatus = 'connecting';
  gid: string | null = null;
  private seq = 0;
  private lastSeen = 0;
  private watchdog: ReturnType<typeof setInterval> | null = null;
  private retry: ReturnType<typeof setInterval> | null = null;
  private stopDiscovery: (() => void) | null = null;
  private trying = false;
  private addr: Addr | null = null;

  constructor(
    private readonly lan: Lan,
    public readonly me: { id: string; name: string },
    private readonly hooks: GuestHooks,
    private readonly now: () => number = () => Date.now(),
    /** `board` : écran commun (plateau), qui suit la partie sans y jouer. */
    private readonly role?: 'board',
  ) {}

  /** Première connexion : échoue (exception) si l'hôte ne répond pas. */
  async join(addr: Addr, gid?: string): Promise<void> {
    this.addr = addr;
    this.gid = gid ?? null;
    await this.connect();
    this.watchdog = setInterval(() => {
      if (this.status === 'online' && this.now() - this.lastSeen > SILENCE_MS) {
        this.lan.disconnect();
        this.lost();
      }
    }, 1000);
  }

  private async connect(): Promise<void> {
    await this.lan.connect(this.addr!, (ev) => {
      if (ev.type === 'close') this.lost();
      else this.onMessage(ev.data as Down | null);
    });
    this.lastSeen = this.now();
    this.write({ t: 'hello', id: this.me.id, name: this.me.name, v: PROTOCOL, ...(this.gid ? { gid: this.gid } : {}), ...(this.role ? { role: this.role } : {}) });
    this.setStatus('online');
  }

  private setStatus(s: GuestStatus, reason?: string) {
    if (this.status === s && !reason) return;
    this.status = s;
    this.hooks.onStatus(s, reason);
  }

  private onMessage(m: Down | null) {
    if (!m || typeof m !== 'object') return;
    this.lastSeen = this.now();
    switch (m.t) {
      case 'ping': this.write({ t: 'pong' }); break;
      // Hôte d'une autre version (une ancienne app n'envoie pas la sienne) : on ne joue pas ensemble.
      case 'welcome': if (m.v !== PROTOCOL) this.end('refused', VERSION_MISMATCH); break;
      case 'lobby': this.gid = m.lobby.gid; this.hooks.onLobby(m.lobby); break;
      case 'sync': this.seq = m.seq; this.hooks.onSync(m.snap); break;
      case 'act':
        if (m.seq === this.seq + 1) { this.seq = m.seq; this.hooks.onAction(m.a); }
        else if (m.seq > this.seq + 1) this.write({ t: 'resync' }); // un trou : on redemande tout
        break;
      case 'refused': this.end('refused', m.reason); break;
      case 'closed': this.end('closed', m.reason); break;
      default: break;
    }
  }

  /** L'hôte ne répond plus : on attend qu'il revienne (même adresse, ou retrouvé sur le réseau). */
  private lost() {
    if (this.status === 'lost' || this.status === 'closed' || this.status === 'refused') return;
    this.setStatus('lost');
    this.stopDiscovery = this.lan.discover((g: FoundGame) => {
      if (this.gid && g.gid === this.gid) this.addr = g.addr;
    }, () => undefined);
    this.retry = setInterval(() => {
      if (this.trying || this.status !== 'lost') return;
      this.trying = true;
      this.connect()
        .then(() => this.clearRetry())
        .catch(() => undefined)
        .finally(() => { this.trying = false; });
    }, RETRY_MS);
  }

  private clearRetry() {
    if (this.retry) clearInterval(this.retry);
    this.retry = null;
    this.stopDiscovery?.();
    this.stopDiscovery = null;
  }

  private end(s: 'closed' | 'refused', reason: string) {
    this.stop();
    this.lan.disconnect();
    this.setStatus(s, reason);
  }

  private stop() {
    this.clearRetry();
    if (this.watchdog) clearInterval(this.watchdog);
    this.watchdog = null;
  }

  write(m: Up): void { this.lan.write(m); }
  setTeam(team: number): void { this.write({ t: 'team', team }); }
  act(a: Action): void { this.write({ t: 'act', a }); }

  /** Le joueur quitte la partie. */
  leave(): void {
    this.stop();
    this.lan.disconnect();
    this.status = 'closed';
  }
}
