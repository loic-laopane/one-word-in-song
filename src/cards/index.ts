import raw from './songs.json';
import { normalize } from './text';

export type Difficulty = 1 | 2 | 3;

/** Un mot des paroles d'une chanson, avec un court extrait (quelques mots) qui le prouve. */
export interface SongWord {
  /** Mot de base (nom au singulier, adjectif au masculin…). */
  w: string;
  /** Extrait des paroles contenant le mot (au plus une dizaine de mots). */
  x: string;
}

export interface Song {
  id: string;
  title: string;
  artist: string;
  year: number | null;
  words: SongWord[];
}

/** Chanson proposée sur une carte, avec l'extrait qui contient le mot. */
export interface Answer {
  song: string;
  title: string;
  artist: string;
  year: number | null;
  extract: string;
}

export interface Card {
  /** Identifiant stable, tiré du mot (sert à l'historique et aux notes). */
  id: string;
  word: string;
  /** Chansons dont les paroles contiennent le mot (les plus anciennes d'abord). */
  answers: Answer[];
  /** Nombre de chansons du catalogue qui contiennent le mot (au moins answers.length). */
  total?: number;
  difficulty: Difficulty;
  custom?: boolean;
}

/** Une carte n'existe que si au moins ce nombre de chansons contiennent le mot. */
export const MIN_ANSWERS = 3;
/** Au plus ce nombre de chansons proposées sur une carte, prises dans toutes les décennies. */
export const MAX_ANSWERS = 12;

/** Mots grammaticaux : jamais une carte, même s'ils se glissent dans le catalogue. */
const STOP = new Set(('les des une est pas que qui pour dans sur avec mais plus tout tous toute toutes elle elles ils nous vous mon ton son mes tes ses notre votre leur leurs moi toi lui ce cet cette ces quand comme rien bien tres sans sous chez fait faire etre avoir encore aussi alors donc car puis deja meme autre autres').split(' '));

/** Clé de regroupement d'un mot (sans accents, minuscules). */
export const wordKey = (w: string) => normalize(w.trim()).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Identifiant stable d'une chanson (titre et artiste) : les notes y restent attachées quand le catalogue grandit. */
export const songId = (title: string, artist: string) => `${wordKey(title)}~${wordKey(artist)}`;

export const SONGS: readonly Song[] = (raw as Omit<Song, 'id'>[]).map((s) => ({ ...s, id: songId(s.title, s.artist) }));

/** Pluriels irréguliers (« yeux » pour « œil »). */
const PLURALS: Record<string, string[]> = { oeil: ['yeux'], ciel: ['cieux'] };

/**
 * Formes des paroles qui comptent pour le mot d'une carte : celles qui se prononcent pareil.
 * Singulier ou pluriel (et le féminin muet : fatigué/fatiguée, cruel/cruelle). Un verbe ne compte
 * qu'à l'infinitif : « essaie » ou « essayons » ne se chantent pas comme « essayer ».
 */
export function wordForms(word: string): string[] {
  const n = normalize(word.trim());
  const forms = new Set([n, `${n}s`, ...(PLURALS[n] ?? [])]);
  if (/(eau|au|eu|ou)$/.test(n)) forms.add(`${n}x`); // oiseaux, bijoux
  if (n.endsWith('al')) forms.add(`${n.slice(0, -2)}aux`); // journal → journaux
  if (n.endsWith('el')) { forms.add(`${n}le`); forms.add(`${n}les`); }
  else if (/(e|i|u|al|eur)$/.test(n)) { forms.add(`${n}e`); forms.add(`${n}es`); } // sans accents : « doré » → dore
  return [...forms];
}

/** Mot nu des paroles : sans ponctuation autour ni élision (« l'amour… » → amour ; pas « sûr'ment » → ment). */
const bare = (token: string) => normalize(token)
  .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '')
  .replace(/^(?:(?:l|d|j|m|t|s|n|c|qu|jusqu|lorsqu|puisqu|quoiqu)['’])+/, '');

/** Ce mot des paroles est-il une forme du mot cherché ? (« l'amour » compte pour « amour ») */
export function isFormOf(token: string, word: string): boolean {
  return wordForms(word).includes(bare(token));
}

const difficultyOf = (n: number): Difficulty => (n >= 8 ? 1 : n >= 5 ? 2 : 3);

/** Petit hachage stable : le choix des chansons d'une carte ne change pas d'un lancement à l'autre. */
const hash = (s: string) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7);

/** Mot très répandu : au plus MAX_ANSWERS chansons, une décennie après l'autre pour toutes les générations. */
function pickAnswers(all: Answer[], key: string): Answer[] {
  if (all.length <= MAX_ANSWERS) return all;
  const decades = new Map<number, Answer[]>();
  for (const a of all) {
    const d = Math.floor((a.year ?? 0) / 10);
    decades.set(d, [...(decades.get(d) ?? []), a]);
  }
  const queues = [...decades.entries()].sort((a, b) => a[0] - b[0])
    .map(([, list]) => list.sort((a, b) => hash(a.song + key) - hash(b.song + key)));
  const out: Answer[] = [];
  for (let round = 0; out.length < MAX_ANSWERS; round++) {
    for (const q of queues) if (q[round] && out.length < MAX_ANSWERS) out.push(q[round]);
  }
  return out;
}

/** Cartes construites en inversant le catalogue : un mot → les chansons qui le contiennent. */
export function buildCards(songs: readonly Song[]): Card[] {
  const byWord = new Map<string, { spellings: Map<string, number>; answers: Answer[] }>();
  for (const s of songs) {
    const seen = new Set<string>();
    for (const { w, x } of s.words) {
      const key = wordKey(w);
      if (!key || key.length < 3 || STOP.has(key) || seen.has(key)) continue;
      seen.add(key);
      const entry = byWord.get(key) ?? { spellings: new Map<string, number>(), answers: [] as Answer[] };
      entry.spellings.set(w.trim(), (entry.spellings.get(w.trim()) ?? 0) + 1);
      entry.answers.push({ song: s.id, title: s.title, artist: s.artist, year: s.year, extract: x.trim() });
      byWord.set(key, entry);
    }
  }
  return [...byWord.entries()]
    .filter(([, e]) => e.answers.length >= MIN_ANSWERS)
    .map(([key, e]) => {
      const word = [...e.spellings.entries()].sort((a, b) => b[1] - a[1])[0][0];
      const answers = pickAnswers(e.answers, key)
        .sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999) || a.title.localeCompare(b.title, 'fr'));
      return { id: `m-${key}`, word, answers, total: e.answers.length, difficulty: difficultyOf(e.answers.length) };
    })
    .sort((a, b) => a.word.localeCompare(b.word, 'fr'));
}

/** Toutes les cartes du jeu. */
export const CARDS: readonly Card[] = buildCards(SONGS);
const byId = new Map(CARDS.map((c) => [c.id, c]));

/** Cartes reçues de l'hôte d'une partie Wi-Fi (catalogue différent) : elles priment le temps de la partie. */
const borrowed = new Map<string, Card>();

export function allCards(): Card[] {
  return [...CARDS];
}

/** Sans argument : on oublie les cartes de la partie précédente. */
export function borrowCards(cards?: readonly Card[]): void {
  borrowed.clear();
  cards?.forEach((c) => borrowed.set(c.id, c));
}

export function baseCard(id: string): Card | null {
  return byId.get(id) ?? null;
}

export function getCard(id: string): Card {
  const card = borrowed.get(id) ?? byId.get(id);
  if (!card) throw new Error(`Carte inconnue : ${id}`);
  return card;
}

/** Met en valeur le mot dans un extrait (forme exacte, pluriel, féminin…), texte déjà échappé en entrée. */
export function highlight(extractHtml: string, word: string): string {
  const exact = extractHtml.replace(/[\p{L}'’]+/gu, (tok) => (isFormOf(tok, word) ? `<mark>${tok}</mark>` : tok));
  if (exact !== extractHtml) return exact;
  // Carte venue d'un téléphone avec un ancien catalogue (formes conjuguées) : on surligne le mot voisin.
  const n = normalize(word.trim());
  const stem = n.slice(0, n.length - 2); // rêver → rêv
  return extractHtml.replace(/[\p{L}'’]+/gu, (tok) => (n.length > 4 && bare(tok).startsWith(stem) ? `<mark>${tok}</mark>` : tok));
}
