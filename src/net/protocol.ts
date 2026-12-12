/**
 * Multijoueur en réseau local : règles et messages, sans réseau ni affichage (testable).
 *
 * Principe : l'hôte fait foi. Chaque téléphone garde une copie de la partie et rejoue, dans le même
 * ordre, les actions que l'hôte diffuse (tirer, valider une chanson, terminer la carte, carte suivante, équipe suivante…) :
 * les mêmes fonctions du jeu tournent partout, donc les mêmes animations au même moment.
 * Un invité qui (re)vient reçoit un instantané complet.
 */
import type { Game } from '../game/engine';

export interface LanPlayer {
  /** Identifiant durable du joueur (garde sa place s'il revient). */
  id: string;
  name: string;
  /** Équipe choisie (index), ou null tant qu'il n'a pas choisi. */
  team: number | null;
  /** Ordre d'arrivée dans l'équipe : décide qui tire la carte à chaque tour. */
  seat: number;
  online: boolean;
  host?: boolean;
}

export interface Lobby {
  /** Identifiant de la partie (retrouver l'hôte s'il change d'adresse). */
  gid: string;
  hostName: string;
  teams: string[];
  colors: string[];
  players: LanPlayer[];
  started: boolean;
  /** Code à saisir pour rejoindre sans la découverte automatique. */
  code: string | null;
}

export type Action =
  | { t: 'start'; game: Game }
  | { t: 'draw' }
  | { t: 'toggle'; song: string }
  | { t: 'extra'; d: 1 | -1 }
  | { t: 'finish' }
  | { t: 'timeout' }
  | { t: 'next' }
  | { t: 'nextTeam' }
  | { t: 'end' };

/** Ce qui n'est pas dans la partie mais doit être pareil partout. */
export interface UiSync {
  /** Après « carte suivante » : le paquet attend d'être tiré. */
  awaitDraw: boolean;
  /** Temps restant sur la carte en cours (ms), s'il y en a une. */
  remainingMs: number | null;
}

export interface Snapshot { lobby: Lobby; game: Game | null; ui: UiSync }

/** Messages invité → hôte. */
export type Up =
  | { t: 'hello'; id: string; name: string; gid?: string }
  | { t: 'team'; team: number }
  | { t: 'act'; a: Action }
  | { t: 'resync' }
  | { t: 'pong' };

/** Messages hôte → invité. */
export type Down =
  | { t: 'welcome'; you: string }
  | { t: 'refused'; reason: string }
  | { t: 'lobby'; lobby: Lobby }
  | { t: 'act'; seq: number; a: Action }
  | { t: 'sync'; seq: number; snap: Snapshot }
  | { t: 'ping' }
  | { t: 'closed'; reason: string };

export type Role = 'drawer' | 'partner' | 'spectator';

/** Joueurs d'une équipe, dans l'ordre où ils l'ont rejointe. */
export function members(lobby: Lobby, team: number): LanPlayer[] {
  return lobby.players.filter((p) => p.team === team).sort((a, b) => a.seat - b.seat);
}

/** Celui qui tire les cartes : chacun son tour, un tour sur deux (à deux joueurs). */
export function drawerOf(lobby: Lobby, team: number, round: number): LanPlayer | null {
  const list = members(lobby, team);
  return list.length ? list[(Math.max(1, round) - 1) % list.length] : null;
}

export function roleOf(lobby: Lobby, game: Game, me: string): Role {
  const p = lobby.players.find((x) => x.id === me);
  if (!p || p.team !== game.team) return 'spectator';
  return drawerOf(lobby, game.team, game.round)?.id === me ? 'drawer' : 'partner';
}

export const MIN_PER_TEAM = 2;

/** Ce qui manque pour lancer : chaque équipe a au moins 2 joueurs, et tout le monde a choisi. */
export function startProblem(lobby: Lobby): string | null {
  const waiting = lobby.players.filter((p) => p.team === null);
  if (waiting.length) return `${waiting.map((p) => p.name).join(', ')} ${waiting.length > 1 ? "n'ont" : "n'a"} pas choisi d'équipe.`;
  const short = lobby.teams.findIndex((_, i) => members(lobby, i).length < MIN_PER_TEAM);
  if (short >= 0) return `Il faut au moins ${MIN_PER_TEAM} joueurs dans ${lobby.teams[short]}.`;
  return null;
}

/** Rejoindre (ou changer d'équipe) avant le début : on prend la dernière place de l'équipe. */
export function joinTeam(lobby: Lobby, id: string, team: number): boolean {
  const p = lobby.players.find((x) => x.id === id);
  if (!p || lobby.started || team < 0 || team >= lobby.teams.length || p.team === team) return false;
  p.team = team;
  p.seat = Math.max(0, ...lobby.players.filter((x) => x.team === team && x !== p).map((x) => x.seat + 1));
  return true;
}

/** L'équipe qui joue après celle en cours. */
export const nextTeamIndex = (game: Game) => (game.team + 1) % game.settings.teams.length;

/**
 * L'hôte accepte-t-il cette action de ce joueur ? Seul celui qui tire joue la carte ; seule l'équipe
 * suivante lance son tour (n'importe qui pour aller au classement final). `start`, `timeout` et `end`
 * ne viennent que de l'hôte.
 */
export function allowed(a: Action, from: string, lobby: Lobby, game: Game | null, ui: UiSync): boolean {
  if (!game) return false;
  const drawer = drawerOf(lobby, game.team, game.round)?.id === from;
  switch (a.t) {
    case 'draw': return drawer && (game.phase === 'ready' || (game.phase === 'result' && ui.awaitDraw)) && game.deck.length > 0;
    case 'toggle': return drawer && game.phase === 'card' && typeof a.song === 'string';
    case 'extra': return drawer && game.phase === 'card' && (a.d === 1 || a.d === -1) && (a.d === 1 || game.extra > 0);
    case 'finish': return drawer && game.phase === 'card';
    case 'next': return drawer && game.phase === 'result' && !ui.awaitDraw;
    case 'nextTeam': {
      if (game.phase !== 'summary') return false;
      if (game.deck.length === 0) return true;
      return lobby.players.find((p) => p.id === from)?.team === nextTeamIndex(game);
    }
    default: return false;
  }
}

export const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
