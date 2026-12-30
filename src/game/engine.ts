import type { Card } from '../cards';
import { sanitizeColors } from './colors';

/**
 * Règles de One Word in Song : un joueur tire une carte (un mot) ; son équipe doit citer des chansons
 * françaises dont les paroles contiennent ce mot. Le joueur qui tire voit les chansons proposées et
 * valide celles qui sont trouvées.
 */
export interface Settings {
  teams: string[];
  /** Cartes jouées par une équipe à chacun de ses tours. */
  perTurn: number;
  /** Secondes pour chercher des chansons sur une carte. */
  seconds: number;
  /** Cartes dans le paquet de la partie : la partie s'arrête quand il est vide. */
  deckSize: number;
  /** Couleur de chaque équipe (identifiants de TEAM_PALETTE), dans l'ordre des équipes. */
  colors: string[];
  /** Niveaux de cartes tirées (1 facile, 2 moyen, 3 difficile). Jamais vide. */
  difficulties: number[];
  /**
   * Chacun pour soi (multijoueur Wi-Fi) : `teams` contient alors les joueurs. Chacun tire à son tour et
   * attribue chaque chanson trouvée au joueur qui l'a chantée.
   */
  solo?: boolean;
  /**
   * Multijoueur Wi-Fi : ceux qui cherchent ont un buzzer. Le premier qui buzze fige le chrono et a
   * `answerSeconds` pour répondre ; celui qui tire valide ou refuse.
   */
  buzzer?: boolean;
  answerSeconds?: number;
  /** Buzzer : après le verdict, le décompte de reprise part tout seul (sinon, celui qui tire le lance). */
  autoResume?: boolean;
  /** Buzzer : durée du décompte avant que le chrono reprenne (s). */
  resumeSeconds?: number;
}

export const LIMITS = {
  teams: { min: 2, max: 4 },
  perTurn: { min: 1, max: 10 },
  seconds: { min: 20, max: 180, step: 5 },
  deckSize: { min: 2, max: 60 },
  /** Chacun pour soi : nombre de joueurs. */
  players: { min: 2, max: 8 },
  /** Buzzer : temps pour donner sa réponse. */
  answerSeconds: { min: 5, max: 30, step: 5 },
  /** Buzzer : décompte avant la reprise. */
  resumeSeconds: { min: 1, max: 10, step: 1 },
} as const;

export const DEFAULT_SETTINGS: Settings = {
  teams: ['Équipe Bleue', 'Équipe Rouge'],
  perTurn: 2,
  seconds: 60,
  deckSize: 12,
  colors: ['bleu', 'rouge'],
  difficulties: [1, 2, 3],
};

/** Barème : la première chanson trouvée parmi les propositions vaut 2 points, chaque chanson suivante 1 point. */
export const POINTS = { first: 2, other: 1 } as const;

/** Fin d'une carte : temps écoulé, ou arrêtée par le joueur qui tire. */
export type Outcome = 'timeout' | 'done';
export type Phase = 'ready' | 'card' | 'result' | 'summary' | 'end';

export interface Play {
  cardId: string;
  outcome: Outcome;
  /** Chansons proposées trouvées (identifiants), dans l'ordre. */
  found: string[];
  /** Chansons trouvées hors des propositions. */
  extra: number;
  points: number;
  /** Chacun pour soi : qui a trouvé chaque chanson de `found`, puis chaque hors liste (index des joueurs). */
  by?: number[];
  extraBy?: number[];
  /** Chacun pour soi : points gagnés par chaque joueur sur cette carte. */
  gains?: number[];
}

/**
 * Buzzer : un joueur a buzzé (identifiant du joueur). `answer` : il répond ; `ok` / `wrong` : celui qui
 * tire a jugé (ou le temps de réponse est passé) : verdict affiché, puis décompte et reprise du chrono.
 */
export interface Buzz {
  by: string;
  state: 'answer' | 'ok' | 'wrong';
  /** Bonne réponse : la chanson proposée, ou une chanson hors liste. */
  song?: string;
  extra?: boolean;
  points?: number;
  /** Mauvaise réponse parce que le temps de réponse est écoulé. */
  timeout?: boolean;
  /** Après le verdict : le décompte de reprise est lancé (pour tout le monde). */
  counting?: boolean;
}

/** Carte sur laquelle des chansons hors liste ont été trouvées : à ajouter au jeu, peut-être. */
export interface OffList { cardId: string; n: number }

export interface Game {
  settings: Settings;
  scores: number[];
  /** Tour en cours, à partir de 1. */
  round: number;
  /** Index de l'équipe qui joue. */
  team: number;
  /** Cartes jouées pendant le tour de l'équipe en cours. */
  turn: Play[];
  current: string | null;
  /** Carte en cours : chansons proposées trouvées. */
  found: string[];
  /** Carte en cours : chansons hors propositions. */
  extra: number;
  /** Chacun pour soi, carte en cours : qui a trouvé chaque chanson de `found`, et chaque hors liste. */
  foundBy?: number[];
  extraBy?: number[];
  /** Chacun pour soi : identifiants des joueurs, dans l'ordre de `settings.teams`. */
  players?: string[];
  /** Cartes de la partie avec des chansons hors liste. */
  offList?: OffList[];
  /** Buzzer : réponse en cours sur la carte. */
  buzz?: Buzz | null;
  /** Buzzer : joueur qui s'est trompé et attend avant de rebuzzer (levé si un autre buzze). */
  lock?: string | null;
  phase: Phase;
  /** Paquet de la partie : le dessus est en tête de liste. */
  deck: string[];
  /** Cartes perso du paquet : envoyées avec la partie, pour les téléphones qui ne les ont pas. */
  custom?: Card[];
  /** Cartes jouées par chaque équipe (la défausse de chacune, sur le plateau). */
  played?: number[];
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(n)));
const num = (v: unknown, fallback: number) => (Number.isFinite(Number(v)) ? Number(v) : fallback);

/** Ramène des réglages (éventuellement lus depuis le stockage) dans les bornes du jeu. */
export function sanitizeSettings(input: Partial<Settings> | null | undefined): Settings {
  const s = { ...DEFAULT_SETTINGS, ...(input ?? {}) };
  const solo = s.solo === true;
  const range = solo ? LIMITS.players : LIMITS.teams;
  const unnamed = (i: number) => (solo ? `Joueur ${i + 1}` : `Équipe ${i + 1}`);
  let teams = Array.isArray(s.teams) ? s.teams.map((t) => String(t).trim().slice(0, 24)) : [];
  teams = teams.map((t, i) => t || unnamed(i)).slice(0, range.max);
  while (teams.length < range.min) teams.push(unnamed(teams.length));
  const step = LIMITS.seconds.step;
  return {
    teams,
    perTurn: clamp(num(s.perTurn, DEFAULT_SETTINGS.perTurn), LIMITS.perTurn.min, LIMITS.perTurn.max),
    seconds: clamp(Math.round(num(s.seconds, DEFAULT_SETTINGS.seconds) / step) * step, LIMITS.seconds.min, LIMITS.seconds.max),
    deckSize: clamp(num(s.deckSize, DEFAULT_SETTINGS.deckSize), LIMITS.deckSize.min, LIMITS.deckSize.max),
    colors: sanitizeColors(s.colors, teams.length),
    difficulties: sanitizeDifficulties(s.difficulties),
    ...(solo ? { solo: true } : {}),
    buzzer: s.buzzer !== false,
    answerSeconds: clamp(Math.round(num(s.answerSeconds, 10) / 5) * 5, LIMITS.answerSeconds.min, LIMITS.answerSeconds.max),
    autoResume: s.autoResume !== false,
    resumeSeconds: clamp(Math.round(num(s.resumeSeconds, 3)), LIMITS.resumeSeconds.min, LIMITS.resumeSeconds.max),
  };
}

function sanitizeDifficulties(input: unknown): number[] {
  const list = Array.isArray(input) ? input.map(Number).filter((d) => d === 1 || d === 2 || d === 3) : [];
  const unique = [...new Set(list)].sort();
  return unique.length ? unique : [...DEFAULT_SETTINGS.difficulties];
}

/** Chacun pour soi : si personne ne trouve de chanson, celui qui a tiré la carte gagne ce point. */
export const NOBODY_POINT = 1;

/** Points d'une carte : 2 pour la première proposition trouvée, puis 1 par chanson (proposée ou non). */
export function cardPoints(found: number, extra: number): number {
  return (found > 0 ? POINTS.first + (found - 1) * POINTS.other : 0) + extra * POINTS.other;
}

/** Crée une partie avec son paquet (déjà tiré au sort, dessus en tête). */
export function createGame(settings: Settings, deck: readonly string[]): Game {
  const s = sanitizeSettings(settings);
  if (deck.length === 0) throw new Error('Paquet vide');
  return {
    settings: s, scores: s.teams.map(() => 0), round: 1, team: 0, turn: [], current: null, found: [], extra: 0,
    phase: 'ready', deck: deck.slice(), played: s.teams.map(() => 0), offList: [],
    ...(s.solo ? { foundBy: [], extraBy: [] } : {}),
  };
}

/** Chacun pour soi : peut-on attribuer une chanson à ce joueur (un autre que celui qui tire) ? */
export const canCredit = (game: Game, by: unknown): by is number =>
  Number.isInteger(by) && (by as number) >= 0 && (by as number) < game.settings.teams.length && by !== game.team;

/** Tire la carte du dessus du paquet. */
export function startCard(game: Game): string {
  if (game.phase !== 'ready' && game.phase !== 'result') throw new Error(`Impossible de tirer une carte en phase ${game.phase}`);
  const id = game.deck.shift();
  if (!id) throw new Error('Le paquet est vide');
  game.current = id;
  game.found = [];
  game.extra = 0;
  if (game.settings.solo) { game.foundBy = []; game.extraBy = []; }
  game.buzz = null;
  game.lock = null;
  game.phase = 'card';
  return id;
}

/**
 * Un joueur buzze : refusé si quelqu'un répond déjà. La pénalité tombe : un autre a buzzé, ou celui
 * qui s'était trompé a fini d'attendre (l'hôte refuse son buzz avant).
 */
export function startBuzz(game: Game, by: string): boolean {
  if (game.phase !== 'card' || game.buzz) return false;
  game.buzz = { by, state: 'answer' };
  game.lock = null;
  return true;
}

/**
 * Celui qui tire juge la réponse. Bonne : la chanson (proposée ou hors liste) est comptée pour celui
 * qui a buzzé. Mauvaise : il passe en pénalité.
 */
export function judgeBuzz(game: Game, ok: boolean, opts: { song?: string; extra?: boolean; timeout?: boolean } = {}): void {
  const b = game.buzz;
  if (game.phase !== 'card' || !b || b.state !== 'answer') return;
  if (!ok) {
    game.buzz = { ...b, state: 'wrong', ...(opts.timeout ? { timeout: true } : {}) };
    game.lock = b.by;
    return;
  }
  const by = game.players ? game.players.indexOf(b.by) : undefined;
  const before = livePoints(game);
  if (opts.song && !game.found.includes(opts.song)) toggleSong(game, opts.song, by);
  else if (opts.extra) addExtra(game, 1, by);
  else return;
  game.buzz = { ...b, state: 'ok', points: livePoints(game) - before, ...(opts.song ? { song: opts.song } : { extra: true }) };
}

/** Après le verdict : le décompte de reprise démarre (une seule fois). */
export function startCountdown(game: Game): boolean {
  const b = game.buzz;
  if (game.phase !== 'card' || !b || b.state === 'answer' || b.counting) return false;
  b.counting = true;
  return true;
}

/** Le chrono repart : plus de réponse en cours (la pénalité éventuelle reste). */
export function endBuzz(game: Game): void {
  if (game.buzz && game.buzz.state !== 'answer') game.buzz = null;
}

/**
 * Le joueur qui tire valide (ou annule) une chanson proposée. Chacun pour soi : `by` est le joueur qui
 * l'a trouvée (obligatoire pour valider).
 */
export function toggleSong(game: Game, songId: string, by?: number): void {
  if (game.phase !== 'card') return;
  const i = game.found.indexOf(songId);
  if (!game.settings.solo) {
    game.found = i >= 0 ? game.found.filter((s) => s !== songId) : [...game.found, songId];
    return;
  }
  const foundBy = game.foundBy ?? [];
  if (i >= 0) {
    game.found = game.found.filter((_, k) => k !== i);
    game.foundBy = foundBy.filter((_, k) => k !== i);
  } else if (canCredit(game, by)) {
    game.found = [...game.found, songId];
    game.foundBy = [...foundBy, by];
  }
}

/** Chanson trouvée hors des propositions (+1), ou annulation de la dernière (−1). Chacun pour soi : `by` pour +1. */
export function addExtra(game: Game, delta: 1 | -1, by?: number): void {
  if (game.phase !== 'card') return;
  if (!game.settings.solo) {
    game.extra = Math.max(0, game.extra + delta);
    return;
  }
  const extraBy = game.extraBy ?? [];
  if (delta > 0 && canCredit(game, by)) game.extraBy = [...extraBy, by];
  else if (delta < 0) game.extraBy = extraBy.slice(0, -1);
  game.extra = game.extraBy?.length ?? 0;
}

/**
 * Chacun pour soi : points de chaque joueur pour une carte. Même barème qu'en équipes, mais chaque chanson
 * rapporte à celui qui l'a trouvée (2 points pour la première proposée, 1 pour les autres). Personne n'a
 * rien trouvé : un point pour celui qui a tiré la carte.
 */
export function soloGains(players: number, drawer: number, foundBy: readonly number[], extraBy: readonly number[]): number[] {
  const gains = Array.from({ length: players }, () => 0);
  foundBy.forEach((p, k) => { gains[p] += k === 0 ? POINTS.first : POINTS.other; });
  extraBy.forEach((p) => { gains[p] += POINTS.other; });
  if (foundBy.length + extraBy.length === 0) gains[drawer] += NOBODY_POINT;
  return gains;
}

/** Points de la carte en cours, tels qu'ils seraient comptés maintenant. */
export const livePoints = (game: Game) => cardPoints(game.found.length, game.extra);

export function resolveCard(game: Game, outcome: Outcome): void {
  if (game.phase !== 'card' || !game.current) return; // double appui ou minuteur en retard : on ignore
  const points = livePoints(game);
  game.played = game.played ?? game.settings.teams.map(() => 0);
  game.played[game.team] = (game.played[game.team] ?? 0) + 1;
  if (game.settings.solo) {
    const by = game.foundBy ?? [];
    const extraBy = game.extraBy ?? [];
    const gains = soloGains(game.settings.teams.length, game.team, by, extraBy);
    gains.forEach((n, i) => { game.scores[i] += n; });
    game.turn.push({ cardId: game.current, outcome, found: game.found, extra: game.extra, points, by, extraBy, gains });
    game.foundBy = [];
    game.extraBy = [];
  } else {
    game.scores[game.team] += points;
    game.turn.push({ cardId: game.current, outcome, found: game.found, extra: game.extra, points });
  }
  if (game.extra > 0) (game.offList ??= []).push({ cardId: game.current, n: game.extra });
  game.buzz = null;
  game.lock = null;
  game.current = null;
  game.found = [];
  game.extra = 0;
  game.phase = game.deck.length === 0 || game.turn.length >= game.settings.perTurn ? 'summary' : 'result';
}

export function nextTeam(game: Game): void {
  if (game.phase !== 'summary') return;
  game.turn = [];
  if (game.deck.length === 0) {
    game.phase = 'end';
    return;
  }
  game.team += 1;
  if (game.team >= game.settings.teams.length) {
    game.team = 0;
    game.round += 1;
  }
  game.phase = 'ready';
}

/** Index des équipes en tête (plusieurs en cas d'égalité). */
export function leaders(game: Game): number[] {
  const best = Math.max(...game.scores);
  return game.scores.flatMap((s, i) => (s === best ? [i] : []));
}
