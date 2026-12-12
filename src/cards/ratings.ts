import type { Card } from './index';
import { load, save } from '../storage';

/** Raisons proposées quand on note une carte 👎. */
export const REASONS = ['Mot trop vague', 'Chansons trop peu connues', 'Trop difficile', 'Autre'] as const;

/** Ce que le joueur a noté sur une carte. */
export interface CardNote {
  /** 1 : bonne carte, -1 : à retirer. */
  v?: 1 | -1;
  reason?: string;
  note?: string;
  /** Chansons proposées dont l'extrait ou la présence du mot semble faux. */
  wrong?: string[];
  /** Chansons trouvées par les joueurs, absentes des propositions (« titre – artiste »). */
  add?: string[];
  at: number;
}

export type Notes = Record<string, CardNote>;

const KEY = 'owis/notes';
let notes: Notes = load<Notes>(KEY) ?? {};

export const getNotes = (): Readonly<Notes> => notes;
export const noteOf = (id: string): CardNote | undefined => notes[id];

const empty = (n: CardNote) => !n.v && !n.wrong?.length && !n.add?.length;

/** Modifie la note d'une carte (les champs absents restent tels quels ; undefined les efface). */
export function updateNote(id: string, patch: Partial<Omit<CardNote, 'at'>>): void {
  const next: CardNote = { ...(notes[id] ?? { at: 0 }), ...patch, at: Date.now() };
  (Object.keys(next) as (keyof CardNote)[]).forEach((k) => next[k] === undefined && delete next[k]);
  notes = { ...notes };
  if (empty(next)) delete notes[id];
  else notes[id] = next;
  save(KEY, notes);
}

/** Paroles à vérifier : coche / décoche une chanson d'une carte. */
export function toggleWrong(id: string, song: string): void {
  const list = notes[id]?.wrong ?? [];
  updateNote(id, { wrong: list.includes(song) ? list.filter((s) => s !== song) : [...list, song] });
}

export function addSuggestion(id: string, text: string): void {
  updateNote(id, { add: [...(notes[id]?.add ?? []), text] });
}

export function clearNotes(): void {
  notes = {};
  save(KEY, notes);
}

/**
 * Rapport texte à envoyer : une ligne par remarque, l'identifiant de la carte en tête.
 * `find` retrouve une carte par son identifiant (null si elle n'existe plus).
 */
export function buildReport(all: Notes, find: (id: string) => Card | null, meta: { version: string; date: Date }): string {
  const ids = Object.keys(all).sort((a, b) => a.localeCompare(b, 'fr'));
  const word = (id: string) => find(id)?.word ?? '(carte introuvable)';
  const wrong = ids.flatMap((id) => (all[id].wrong ?? []).map((song) => {
    const a = find(id)?.answers.find((x) => x.song === song);
    return a ? `${id} | ${word(id)} | ${a.title} – ${a.artist} | « ${a.extract} »` : `${id} | ${word(id)} | chanson ${song} introuvable`;
  }));
  const add = ids.flatMap((id) => (all[id].add ?? []).map((t) => `${id} | ${word(id)} | ${t}`));
  const why = (n: CardNote) => [n.reason, n.note ? `« ${n.note} »` : ''].filter(Boolean).join(' – ');
  const bad = ids.filter((id) => all[id].v === -1).map((id) => [id, word(id), why(all[id])].filter(Boolean).join(' | '));
  const good = ids.filter((id) => all[id].v === 1).map((id) => `${id} | ${word(id)}`);
  const section = (title: string, list: string[]) => [`${title} (${list.length})`, ...(list.length ? list : ['—']), ''];
  return [
    'One Word in Song – notes de cartes',
    `Version ${meta.version} · ${meta.date.toLocaleDateString('fr-FR')} · ${ids.length} carte${ids.length > 1 ? 's' : ''} notée${ids.length > 1 ? 's' : ''}`,
    '',
    ...section('PAROLES À VÉRIFIER', wrong),
    ...section('CHANSONS À AJOUTER', add),
    ...section('CARTES À RETIRER', bad),
    ...section('BONNES CARTES', good),
  ].join('\n');
}
