import raw from './songs.json';
import verbList from './verbs.json';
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

/** Formes irrégulières : le mot de base n'en est pas le début (« belle » pour « beau »). */
const FORMS: Record<string, string[]> = {
  beau: ['bel', 'belle'], nouveau: ['nouvel', 'nouvelle'], vieux: ['vieil', 'vieille'], fou: ['fol', 'folle'],
  mou: ['molle'], doux: ['douce'], faux: ['fausse'], roux: ['rousse'], blanc: ['blanche'], franc: ['franche'],
  sec: ['seche'], frais: ['fraiche'], long: ['longue'], jaloux: ['jalouse'], heureux: ['heureuse'], oeil: ['yeux'],
  ciel: ['cieux'], aller: ['va', 'vais', 'vont', 'irai', 'ira', 'allons', 'allez', 'allait'],
  boire: ['boit', 'buv', 'boiv', 'bu'], dormir: ['dor'], courir: ['cour'], mourir: ['meur', 'mour'],
  partir: ['part'], ecrire: ['ecri'],
  connaitre: ['connai', 'connu'], comprendre: ['compren', 'compri'], apprendre: ['appren', 'appri'],
  essayer: ['essai'], disparaitre: ['dispar', 'disparaiss'], ouvrir: ['ouvert'], offrir: ['offert'], decouvrir: ['decouvert'],
  souffrir: ['souffert'], eteindre: ['etein', 'eteign'], atteindre: ['attein', 'atteign'],
  endormir: ['endor'], retenir: ['retien'], construire: ['construi'], detruire: ['detrui'], seduire: ['sedui'],
  survivre: ['surviv', 'survecu'], enfuir: ['enfui', 'enfuy'], mentir: ['mens$'],
};

/** Verbes du catalogue (scripts/catalogue/build.py) : seuls eux perdent leur -er/-ir/-re (« avenir » reste entier). */
const VERBS = new Set((verbList as string[]).map(normalize));
/** Mots du catalogue : pour un mot inconnu (carte ajoutée), on devine encore le verbe à sa terminaison. */
const KNOWN = new Set((raw as { words: { w: string }[] }[]).flatMap((s) => s.words.map((x) => normalize(x.w))));

/**
 * Débuts de mot qui montrent la présence du mot dans les paroles (pluriel, féminin, conjugaison).
 * Une forme qui finit par « $ » est un mot entier (« mens » pour « mentir », pas « mensonge »).
 */
export function wordStems(word: string): string[] {
  const n = normalize(word.trim());
  const verb = /(er|ir|re)$/.test(n) && (VERBS.has(n) || !KNOWN.has(n));
  let stem = n;
  const extra: string[] = [];
  if (n.length > 4 && verb) {
    stem = n.slice(0, -2); // verbe : « rêver » → « rêv »
    if (n.endsWith('ir')) extra.push(`${stem}iss`, `${stem}issai`); // grandir → grandissons, grandissaient
  } else if (n.length > 3) stem = n.replace(/(e|s|x)$/, '');
  if (n.endsWith('al')) extra.push(`${n.slice(0, -2)}aux`); // « journal » → « journaux »
  return [stem, ...(FORMS[n] ?? []), ...extra];
}

/** Ce mot des paroles est-il une forme du mot cherché ? (« l'amour » compte pour « amour ») */
export function isFormOf(token: string, word: string): boolean {
  const t = normalize(token).replace(/^([a-z]{1,3}['’])+/, '');
  const n = normalize(word.trim());
  // Mots courts : seulement le pluriel (« vies », pas « vieux » pour « vie »).
  const max = n.length <= 3 ? n.length + 1 : n.length + 4;
  const [stem, ...forms] = wordStems(word);
  return (stem.length >= 2 && t.startsWith(stem) && t.length <= max)
    || forms.some((f) => (f.endsWith('$') ? t === f.slice(0, -1) : t.startsWith(f) && t.length <= f.length + 4));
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
  return extractHtml.replace(/[\p{L}'’]+/gu, (tok) => (isFormOf(tok, word) ? `<mark>${tok}</mark>` : tok));
}
