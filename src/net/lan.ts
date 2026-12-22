/**
 * Transport du multijoueur en réseau local.
 * - Sur le téléphone : plugin natif « Lan » (TCP + découverte DNS-SD), voir LanPlugin.java.
 * - Navigateur d'un joueur sans l'app : la page vient du téléphone hôte (http://IP:port/), qui sert
 *   aussi une WebSocket ; on ne peut que rejoindre sa partie.
 * - Ailleurs dans le navigateur : simulation entre onglets du même navigateur (BroadcastChannel), pour
 *   développer et tester sans téléphone.
 * Les messages sont des objets JSON ; le transport ne les interprète pas.
 */
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { BASE_PORT, decodeCode, encodeCode } from './code';

export interface Addr { host: string; port: number }
export interface FoundGame { key: string; name: string; gid: string; addr: Addr }
export type PeerEvent =
  | { type: 'join'; peer: string }
  | { type: 'leave'; peer: string }
  | { type: 'message'; peer: string; data: unknown };
export type GuestEvent = { type: 'message'; data: unknown } | { type: 'close' };

export interface Lan {
  readonly kind: 'native' | 'web' | 'browser';
  /**
   * Ouvre la partie sur le réseau. `code` : à saisir par les autres si la découverte échoue ;
   * `url` : adresse à ouvrir dans un navigateur pour jouer sans l'app.
   */
  startServer(name: string, gid: string, onPeer: (ev: PeerEvent) => void): Promise<{ code: string | null; addr: Addr; url: string | null }>;
  send(peer: string, msg: unknown): void;
  broadcast(msg: unknown): void;
  kick(peer: string): void;
  stopServer(): void;
  /** Cherche les parties ouvertes ; renvoie la fonction qui arrête la recherche. */
  discover(onFound: (g: FoundGame) => void, onLost: (key: string) => void): () => void;
  /** Adresse d'une partie à partir de son code. */
  resolveCode(code: string): Promise<Addr | null>;
  connect(addr: Addr, onEvent: (ev: GuestEvent) => void): Promise<void>;
  write(msg: unknown): void;
  disconnect(): void;
}

const parse = (raw: unknown): unknown => {
  if (typeof raw !== 'string') return raw;
  try { return JSON.parse(raw); } catch { return null; }
};

/* ------------------------------ Téléphone ------------------------------ */

interface LanPlugin {
  info(): Promise<{ ip: string | null }>;
  startServer(o: { name: string; gid: string }): Promise<{ port: number; ip: string | null }>;
  send(o: { peer: string; data: string }): Promise<void>;
  broadcast(o: { data: string }): Promise<void>;
  kick(o: { peer: string }): Promise<void>;
  stopServer(): Promise<void>;
  startDiscovery(): Promise<void>;
  stopDiscovery(): Promise<void>;
  connect(o: Addr): Promise<void>;
  write(o: { data: string }): Promise<void>;
  disconnect(): Promise<void>;
  addListener(event: 'peer', fn: (ev: { type: 'join' | 'leave' | 'message'; peer: string; data?: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'guest', fn: (ev: { type: 'message' | 'close'; data?: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'found', fn: (ev: { key: string; name: string; gid: string; host: string; port: number }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'lost', fn: (ev: { key: string }) => void): Promise<PluginListenerHandle>;
}

function nativeLan(): Lan {
  const P = registerPlugin<LanPlugin>('Lan');
  const quiet = (p: Promise<unknown>) => { p.catch(() => undefined); };
  let peerHandle: Promise<PluginListenerHandle> | null = null;
  let guestHandle: Promise<PluginListenerHandle> | null = null;
  const drop = (h: Promise<PluginListenerHandle> | null) => { if (h) quiet(h.then((x) => x.remove())); };
  return {
    kind: 'native',
    async startServer(name, gid, onPeer) {
      drop(peerHandle);
      peerHandle = P.addListener('peer', (ev) => {
        if (ev.type === 'message') onPeer({ type: 'message', peer: ev.peer, data: parse(ev.data) });
        else onPeer(ev.type === 'join' ? { type: 'join', peer: ev.peer } : { type: 'leave', peer: ev.peer });
      });
      const r = await P.startServer({ name, gid });
      return { code: encodeCode(r.ip, r.port), addr: { host: r.ip ?? '127.0.0.1', port: r.port }, url: r.ip ? `http://${r.ip}:${r.port}/` : null };
    },
    send: (peer, msg) => quiet(P.send({ peer, data: JSON.stringify(msg) })),
    broadcast: (msg) => quiet(P.broadcast({ data: JSON.stringify(msg) })),
    kick: (peer) => quiet(P.kick({ peer })),
    stopServer() { drop(peerHandle); peerHandle = null; quiet(P.stopServer()); },
    discover(onFound, onLost) {
      const hs = [
        P.addListener('found', (ev) => onFound({ key: ev.key, name: ev.name, gid: ev.gid, addr: { host: ev.host, port: ev.port } })),
        P.addListener('lost', (ev) => onLost(ev.key)),
      ];
      quiet(P.startDiscovery());
      return () => { hs.forEach(drop); quiet(P.stopDiscovery()); };
    },
    async resolveCode(code) {
      const { ip } = await P.info().catch(() => ({ ip: null }));
      return decodeCode(code, ip);
    },
    async connect(addr, onEvent) {
      drop(guestHandle);
      guestHandle = P.addListener('guest', (ev) => {
        if (ev.type === 'message') onEvent({ type: 'message', data: parse(ev.data) });
        else onEvent({ type: 'close' });
      });
      await P.connect(addr);
    },
    write: (msg) => quiet(P.write({ data: JSON.stringify(msg) })),
    disconnect() { drop(guestHandle); guestHandle = null; quiet(P.disconnect()); },
  };
}

/* ------------------------------ Navigateur (onglets) ------------------------------ */

type WebMsg =
  | { k: 'announce'; code: string; gid: string; name: string }
  | { k: 'gone'; code: string }
  | { k: 'hello'; code: string; from: string }
  | { k: 'welcome'; to: string }
  | { k: 'up'; code: string; from: string; data: unknown }
  | { k: 'down'; to: string; data: unknown }
  | { k: 'bye'; code: string; from: string }
  | { k: 'kick'; to: string };

function webLan(): Lan {
  const ch = typeof BroadcastChannel === 'function' ? new BroadcastChannel('owis-lan') : null;
  const listeners = new Set<(m: WebMsg) => void>();
  ch?.addEventListener('message', (e) => listeners.forEach((fn) => fn(e.data as WebMsg)));
  const post = (m: WebMsg) => ch?.postMessage(JSON.parse(JSON.stringify(m)));
  const listen = (fn: (m: WebMsg) => void) => { listeners.add(fn); return () => listeners.delete(fn); };
  const rid = () => Math.random().toString(36).slice(2, 10);

  let server: { code: string; stop: () => void; peers: Set<string> } | null = null;
  let client: { id: string; code: string; stop: () => void } | null = null;
  return {
    kind: 'web',
    async startServer(name, gid, onPeer) {
      server?.stop();
      const code = String(1000 + Math.floor(Math.random() * 9000));
      const peers = new Set<string>();
      const announce = () => post({ k: 'announce', code, gid, name });
      const timer = setInterval(announce, 800);
      announce();
      const unlisten = listen((m) => {
        if (m.k === 'hello' && m.code === code) {
          peers.add(m.from);
          post({ k: 'welcome', to: m.from });
          onPeer({ type: 'join', peer: m.from });
        } else if (m.k === 'up' && m.code === code && peers.has(m.from)) {
          onPeer({ type: 'message', peer: m.from, data: m.data });
        } else if (m.k === 'bye' && m.code === code && peers.delete(m.from)) {
          onPeer({ type: 'leave', peer: m.from });
        }
      });
      const unload = () => post({ k: 'gone', code });
      window.addEventListener('pagehide', unload);
      server = {
        code, peers,
        stop: () => { clearInterval(timer); unlisten(); window.removeEventListener('pagehide', unload); post({ k: 'gone', code }); },
      };
      return { code, addr: { host: 'web', port: Number(code) }, url: null };
    },
    send: (peer, data) => post({ k: 'down', to: peer, data }),
    broadcast: (data) => server?.peers.forEach((to) => post({ k: 'down', to, data })),
    kick(peer) { server?.peers.delete(peer); post({ k: 'kick', to: peer }); },
    stopServer() { server?.stop(); server = null; },
    discover(onFound, onLost) {
      return listen((m) => {
        if (m.k === 'announce') onFound({ key: m.code, name: m.name, gid: m.gid, addr: { host: 'web', port: Number(m.code) } });
        if (m.k === 'gone') onLost(m.code);
      });
    },
    resolveCode: async (code) => (/^\d{4}$/.test(code.trim()) ? { host: 'web', port: Number(code.trim()) } : null),
    connect(addr, onEvent) {
      client?.stop();
      const id = rid();
      const code = String(addr.port);
      return new Promise<void>((resolve, reject) => {
        let open = false;
        const unlisten = listen((m) => {
          if (m.k === 'welcome' && m.to === id) { open = true; clearTimeout(fail); resolve(); }
          else if (m.k === 'down' && m.to === id && open) onEvent({ type: 'message', data: m.data });
          else if (((m.k === 'gone' && m.code === code) || (m.k === 'kick' && m.to === id)) && open) {
            open = false;
            client?.stop();
            client = null;
            onEvent({ type: 'close' });
          }
        });
        const fail = setTimeout(() => { unlisten(); reject(new Error('Connexion impossible')); }, 2500);
        const bye = () => post({ k: 'bye', code, from: id });
        window.addEventListener('pagehide', bye);
        client = { id, code, stop: () => { unlisten(); window.removeEventListener('pagehide', bye); } };
        post({ k: 'hello', code, from: id });
      });
    },
    write(data) { if (client) post({ k: 'up', code: client.code, from: client.id, data }); },
    disconnect() {
      if (!client) return;
      post({ k: 'bye', code: client.code, from: client.id });
      client.stop();
      client = null;
    },
  };
}

/* ------------------------------ Navigateur d'un invité ------------------------------ */

/** Page servie par un téléphone hôte (navigateur d'un joueur sans l'app) : on ne peut que rejoindre sa partie. */
export function servedByHost(): boolean {
  if (Capacitor.isNativePlatform() || typeof location === 'undefined' || location.protocol !== 'http:') return false;
  const port = Number(location.port);
  return port >= BASE_PORT && port < BASE_PORT + 10;
}

/** Adresse du téléphone hôte qui a servi la page. */
export function hostAddr(): Addr {
  return { host: location.hostname, port: Number(location.port) };
}

function browserLan(): Lan {
  let sock: WebSocket | null = null;
  const unsupported = () => Promise.reject(new Error('Créer une partie demande l’app'));
  return {
    kind: 'browser',
    startServer: unsupported,
    send: () => undefined,
    broadcast: () => undefined,
    kick: () => undefined,
    stopServer: () => undefined,
    discover: () => () => undefined,
    resolveCode: async () => null,
    connect(addr, onEvent) {
      this.disconnect();
      return new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(`ws://${addr.host}:${addr.port}/ws`);
        let open = false;
        const fail = setTimeout(() => ws.close(), 4000);
        ws.onopen = () => { open = true; clearTimeout(fail); sock = ws; resolve(); };
        ws.onmessage = (e) => { if (sock === ws) onEvent({ type: 'message', data: parse(e.data) }); };
        ws.onclose = () => {
          clearTimeout(fail);
          if (!open) { reject(new Error('Connexion impossible')); return; }
          if (sock === ws) { sock = null; onEvent({ type: 'close' }); } // pas d'événement pour un départ voulu
        };
      });
    },
    write(msg) { if (sock?.readyState === WebSocket.OPEN) sock.send(JSON.stringify(msg)); },
    disconnect() {
      const s = sock;
      sock = null;
      s?.close();
    },
  };
}

let lan: Lan | null = null;
/** Le transport de la plateforme (un seul par app). */
export function getLan(): Lan {
  lan = lan ?? (Capacitor.isNativePlatform() ? nativeLan() : servedByHost() ? browserLan() : webLan());
  return lan;
}
