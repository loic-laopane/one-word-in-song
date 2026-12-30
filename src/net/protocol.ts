/**
 * Multijoueur en réseau local : règles et messages, sans réseau ni affichage (testable).
 *
 * Principe : l'hôte fait foi. Chaque téléphone garde une copie de la partie et rejoue, dans le même
 * ordre, les actions que l'hôte diffuse (tirer, valider une chanson, terminer la carte, carte suivante, équipe suivante…) :
 * les mêmes fonctions du jeu tournent partout, donc les mêmes animations au même moment.
 * Un invité qui (re)vient reçoit un instantané complet.
 */
import { canCredit, LIMITS, type Game } from '../game/engine';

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
  /** Adresse à ouvrir dans un navigateur pour jouer sans l'app (téléphone hôte seulement). */
  url?: string | null;
  /** Écrans communs (plateau : TV, tablette) connectés : ils montrent la partie, sans y jouer. */
  boards?: number;
  /** Chacun pour soi : pas d'équipes, chaque joueur tire à son tour (dans l'ordre d'arrivée). */
  solo?: boolean;
}

export type Action =
  | { t: 'start'; game: Game }
  | { t: 'draw' }
  /** `by` : chacun pour soi, le joueur qui a trouvé la chanson. */
  | { t: 'toggle'; song: string; by?: number }
  | { t: 'extra'; d: 1 | -1; by?: number }
  /** `pass` : carte glissée à gauche pendant la recherche, on passe directement à la suivante. */
  | { t: 'finish'; pass?: boolean }
  | { t: 'timeout' }
  /**
   * Buzzer : un joueur qui cherche a une réponse. L'hôte complète `by` (qui a buzzé) et `ms` (temps
   * restant sur la carte, figé pendant la réponse) : tout le monde se cale dessus.
   */
  | { t: 'buzz'; by?: string; ms?: number }
  /** Celui qui tire juge la réponse (la chanson trouvée, ou hors liste) ; `timeout` : temps de réponse écoulé (hôte). */
  | { t: 'judge'; ok: boolean; song?: string; extra?: boolean; timeout?: boolean }
  /** Après le verdict : le décompte de reprise démarre pour tous (celui qui tire, ou l'hôte en automatique). */
  | { t: 'countdown' }
  /** Fin du décompte : le chrono repart (envoyé par l'hôte seul, pour tous au même moment). */
  | { t: 'resume' }
  | { t: 'next' }
  | { t: 'nextTeam' }
  | { t: 'end' };

/** Ce qui n'est pas dans la partie mais doit être pareil partout. */
export interface UiSync {
  /** Après « carte suivante » : le paquet attend d'être tiré. */
  awaitDraw: boolean;
  /** Temps restant sur la carte en cours (ms), s'il y en a une. */
  remainingMs: number | null;
  /** Buzzer : temps restant pour répondre (ms). */
  answerMs?: number | null;
  /** Buzzer : temps de pénalité restant de celui qui s'est trompé (ms). */
  lockMs?: number | null;
  /** Buzzer : le chrono reprend dans (ms) ; on ne peut pas buzzer d'ici là. */
  resumeMs?: number | null;
}

export interface Snapshot { lobby: Lobby; game: Game | null; ui: UiSync }

/** Messages invité → hôte. */
export type Up =
  /** `role: 'board'` : un écran commun (plateau), qui suit la partie sans être un joueur. */
  | { t: 'hello'; id: string; name: string; gid?: string; v?: number; role?: 'board' }
  | { t: 'team'; team: number }
  | { t: 'act'; a: Action }
  | { t: 'resync' }
  | { t: 'pong' };

/** Messages hôte → invité. */
export type Down =
  | { t: 'welcome'; you: string; v?: number }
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

/** Chacun pour soi : le joueur qui tire est celui dont c'est le tour (game.team est son index). */
export function drawerOfGame(lobby: Lobby, game: Game): LanPlayer | null {
  if (game.players) return lobby.players.find((p) => p.id === game.players![game.team]) ?? null;
  return drawerOf(lobby, game.team, game.round);
}

/** Chacun pour soi : index du joueur dans la partie (-1 s'il n'y joue pas). */
export const soloIndex = (game: Game, id: string) => game.players?.indexOf(id) ?? -1;

export function roleOf(lobby: Lobby, game: Game, me: string): Role {
  if (game.players) {
    if (!game.players.includes(me)) return 'spectator';
    return game.players[game.team] === me ? 'drawer' : 'partner';
  }
  const p = lobby.players.find((x) => x.id === me);
  if (!p || p.team !== game.team) return 'spectator';
  return drawerOf(lobby, game.team, game.round)?.id === me ? 'drawer' : 'partner';
}

/**
 * Version des règles échangées : un téléphone qui n'a pas la même ne peut pas rejoindre la partie
 * (les actions ne seraient pas rejouées pareil). À augmenter quand les actions changent.
 */
export const PROTOCOL = 3;

/** Buzzer : attente imposée à celui qui s'est trompé, et décompte avant que le chrono reprenne. */
export const LOCK_MS = 10_000;
/** Buzzer : temps pour lire le verdict (bonne ou mauvaise réponse) avant le décompte automatique. */
export const VERDICT_MS = 2_000;

export const MIN_PER_TEAM = 2;

/** Ce qui manque pour lancer : chaque équipe a au moins 2 joueurs, et tout le monde a choisi. */
export function startProblem(lobby: Lobby): string | null {
  if (lobby.solo) {
    const n = lobby.players.filter((p) => p.online).length; // les joueurs partis n'auront pas de tour
    if (n < LIMITS.players.min) return `Il faut au moins ${LIMITS.players.min} joueurs.`;
    if (n > LIMITS.players.max) return `${LIMITS.players.max} joueurs au plus.`;
    return null;
  }
  const waiting = lobby.players.filter((p) => p.team === null);
  if (waiting.length) return `${waiting.map((p) => p.name).join(', ')} ${waiting.length > 1 ? "n'ont" : "n'a"} pas choisi d'équipe.`;
  const short = lobby.teams.findIndex((_, i) => members(lobby, i).length < MIN_PER_TEAM);
  if (short >= 0) return `Il faut au moins ${MIN_PER_TEAM} joueurs dans ${lobby.teams[short]}.`;
  return null;
}

/** Rejoindre (ou changer d'équipe) avant le début : on prend la dernière place de l'équipe. */
export function joinTeam(lobby: Lobby, id: string, team: number): boolean {
  const p = lobby.players.find((x) => x.id === id);
  if (!p || lobby.solo || lobby.started || team < 0 || team >= lobby.teams.length || p.team === team) return false;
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
 * Buzzer : ceux qui cherchent buzzent ; pendant une réponse, celui qui tire ne fait que la juger.
 */
export function allowed(a: Action, from: string, lobby: Lobby, game: Game | null, ui: UiSync): boolean {
  if (!game) return false;
  const drawer = drawerOfGame(lobby, game)?.id === from;
  const solo = Boolean(game.players);
  const answering = game.buzz?.state === 'answer';
  switch (a.t) {
    case 'draw': return drawer && (game.phase === 'ready' || (game.phase === 'result' && ui.awaitDraw)) && game.deck.length > 0;
    case 'toggle':
      if (!drawer || game.phase !== 'card' || typeof a.song !== 'string' || answering) return false;
      // Chacun pour soi : valider une chanson, c'est dire qui l'a trouvée (pas pour l'annuler).
      return !solo || game.found.includes(a.song) || canCredit(game, a.by);
    case 'extra':
      if (!drawer || game.phase !== 'card' || (a.d !== 1 && a.d !== -1) || answering) return false;
      if (a.d === -1) return game.extra > 0;
      return !solo || canCredit(game, a.by);
    case 'finish': return drawer && game.phase === 'card' && !answering; // on laisse finir celui qui répond
    // Seuls ceux qui cherchent buzzent, un à la fois, chrono lancé (pas pendant le décompte de reprise).
    case 'buzz':
      return game.phase === 'card' && game.settings.buzzer === true && !game.buzz && roleOf(lobby, game, from) === 'partner'
        && !(ui.resumeMs ?? 0) && !(game.lock === from && (ui.lockMs ?? 0) > 0);
    case 'countdown': {
      if (game.phase !== 'card' || !game.buzz || game.buzz.state === 'answer' || game.buzz.counting) return false;
      // Celui qui tire ; ou l'hôte, si celui qui tire n'est plus connecté (sinon la carte resterait figée).
      return drawer || (Boolean(lobby.players.find((p) => p.id === from)?.host) && drawerOfGame(lobby, game)?.online === false);
    }
    case 'judge':
      if (!drawer || game.phase !== 'card' || !answering || typeof a.ok !== 'boolean' || a.timeout) return false;
      if (!a.ok) return true;
      if (a.extra === true) return true;
      return typeof a.song === 'string' && !game.found.includes(a.song);
    case 'next': return drawer && game.phase === 'result' && !ui.awaitDraw;
    case 'nextTeam': {
      if (game.phase !== 'summary') return false;
      if (game.deck.length === 0) return true;
      if (solo) return game.players![nextTeamIndex(game)] === from;
      return lobby.players.find((p) => p.id === from)?.team === nextTeamIndex(game);
    }
    default: return false;
  }
}

export const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
