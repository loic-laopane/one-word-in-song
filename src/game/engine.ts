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
}

export const LIMITS = {
  teams: { min: 2, max: 4 },
  perTurn: { min: 1, max: 10 },
  seconds: { min: 20, max: 180, step: 5 },
  deckSize: { min: 2, max: 60 },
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
}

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
  phase: Phase;
  /** Paquet de la partie : le dessus est en tête de liste. */
  deck: string[];
  /** Cartes perso du paquet : envoyées avec la partie, pour les téléphones qui ne les ont pas. */
  custom?: Card[];
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(n)));
const num = (v: unknown, fallback: number) => (Number.isFinite(Number(v)) ? Number(v) : fallback);

/** Ramène des réglages (éventuellement lus depuis le stockage) dans les bornes du jeu. */
export function sanitizeSettings(input: Partial<Settings> | null | undefined): Settings {
  const s = { ...DEFAULT_SETTINGS, ...(input ?? {}) };
  let teams = Array.isArray(s.teams) ? s.teams.map((t) => String(t).trim().slice(0, 24)) : [];
  teams = teams.map((t, i) => t || `Équipe ${i + 1}`).slice(0, LIMITS.teams.max);
  while (teams.length < LIMITS.teams.min) teams.push(`Équipe ${teams.length + 1}`);
  const step = LIMITS.seconds.step;
  return {
    teams,
    perTurn: clamp(num(s.perTurn, DEFAULT_SETTINGS.perTurn), LIMITS.perTurn.min, LIMITS.perTurn.max),
    seconds: clamp(Math.round(num(s.seconds, DEFAULT_SETTINGS.seconds) / step) * step, LIMITS.seconds.min, LIMITS.seconds.max),
    deckSize: clamp(num(s.deckSize, DEFAULT_SETTINGS.deckSize), LIMITS.deckSize.min, LIMITS.deckSize.max),
    colors: sanitizeColors(s.colors, teams.length),
    difficulties: sanitizeDifficulties(s.difficulties),
  };
}

function sanitizeDifficulties(input: unknown): number[] {
  const list = Array.isArray(input) ? input.map(Number).filter((d) => d === 1 || d === 2 || d === 3) : [];
  const unique = [...new Set(list)].sort();
  return unique.length ? unique : [...DEFAULT_SETTINGS.difficulties];
}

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
    phase: 'ready', deck: deck.slice(),
  };
}

/** Tire la carte du dessus du paquet. */
export function startCard(game: Game): string {
  if (game.phase !== 'ready' && game.phase !== 'result') throw new Error(`Impossible de tirer une carte en phase ${game.phase}`);
  const id = game.deck.shift();
  if (!id) throw new Error('Le paquet est vide');
  game.current = id;
  game.found = [];
  game.extra = 0;
  game.phase = 'card';
  return id;
}

/** Le joueur qui tire valide (ou annule) une chanson proposée. */
export function toggleSong(game: Game, songId: string): void {
  if (game.phase !== 'card') return;
  game.found = game.found.includes(songId) ? game.found.filter((s) => s !== songId) : [...game.found, songId];
}

/** Chanson trouvée hors des propositions (+1), ou annulation (−1). */
export function addExtra(game: Game, delta: 1 | -1): void {
  if (game.phase !== 'card') return;
  game.extra = Math.max(0, game.extra + delta);
}

/** Points de la carte en cours, tels qu'ils seraient comptés maintenant. */
export const livePoints = (game: Game) => cardPoints(game.found.length, game.extra);

export function resolveCard(game: Game, outcome: Outcome): void {
  if (game.phase !== 'card' || !game.current) return; // double appui ou minuteur en retard : on ignore
  const points = livePoints(game);
  game.scores[game.team] += points;
  game.turn.push({ cardId: game.current, outcome, found: game.found, extra: game.extra, points });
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
