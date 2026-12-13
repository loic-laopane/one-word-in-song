import { describe, expect, it } from 'vitest';
import { buildCards, CARDS, highlight, isFormOf, MIN_ANSWERS, SONGS, wordKey, type Song } from '../src/cards';
import { words } from '../src/cards/text';

describe('catalogue de chansons', () => {
  it('chaque chanson a un identifiant unique', () => {
    expect(new Set(SONGS.map((s) => s.id)).size).toBe(SONGS.length);
  });

  it('chaque extrait est court et contient le mot', () => {
    const bad: string[] = [];
    for (const s of SONGS) {
      for (const { w, x } of s.words) {
        const n = x.trim().split(/\s+/).length;
        if (n > 10 || n < 2) bad.push(`${s.title} : extrait de ${n} mots « ${x} »`);
        if (!x.split(/[\s,.;:!?()«»"-]+/).some((tok) => isFormOf(tok, w))) bad.push(`${s.title} : « ${w} » absent de « ${x} »`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('aucun mot n’est tiré du titre, aucun mot en double dans une chanson', () => {
    const bad: string[] = [];
    for (const s of SONGS) {
      const title = new Set(words(s.title));
      const keys = s.words.map((x) => wordKey(x.w));
      keys.forEach((k, i) => {
        if (title.has(k)) bad.push(`${s.title} : ${k}`);
        if (keys.indexOf(k) !== i) bad.push(`${s.title} : ${k} en double`);
      });
    }
    expect(bad).toEqual([]);
  });

  it('chaque carte propose assez de chansons, toutes différentes', () => {
    for (const c of CARDS) {
      expect(c.answers.length).toBeGreaterThanOrEqual(MIN_ANSWERS);
      expect(new Set(c.answers.map((a) => a.song)).size).toBe(c.answers.length);
    }
    expect(new Set(CARDS.map((c) => c.id)).size).toBe(CARDS.length);
  });
});

describe('construction des cartes', () => {
  const song = (title: string, ...ws: [string, string][]): Song => ({ id: title, title, artist: 'A', year: 1970, words: ws.map(([w, x]) => ({ w, x })) });
  it('un mot partagé par assez de chansons devient une carte', () => {
    const cards = buildCards([
      song('Un', ['papier', 'des cocottes en papier']),
      song('Deux', ['papier', 'un avion de papier'], ['les', 'les gens']),
      song('Trois', ['Papier', 'du papier journal']),
      song('Quatre', ['lune', 'la lune brille']),
    ]);
    expect(cards.map((c) => c.word)).toEqual(['papier']);
    expect(cards[0].answers.map((a) => a.title)).toEqual(['Deux', 'Trois', 'Un']);
    expect(cards[0].difficulty).toBe(3);
  });
  it('reconnaît pluriels, féminins et formes irrégulières', () => {
    expect(isFormOf('larmes', 'larme')).toBe(true);
    expect(isFormOf("l'amour", 'amour')).toBe(true);
    expect(isFormOf('belle', 'beau')).toBe(true);
    expect(isFormOf('rêvais', 'rêver')).toBe(true);
    expect(isFormOf('journaux', 'journal')).toBe(true);
    expect(isFormOf('vieux', 'vie')).toBe(false);
    expect(highlight('elle a fait de ma vie des cocottes en papier', 'papier')).toContain('<mark>papier</mark>');
  });
});

describe('formes des mots du catalogue', () => {
  it('ne coupe la terminaison que des verbes', () => {
    expect(isFormOf('aventure', 'avenir')).toBe(false);
    expect(isFormOf('avenir', 'avenir')).toBe(true);
    expect(isFormOf('oreille', 'oreiller')).toBe(false);
    expect(isFormOf('mensonge', 'mentir')).toBe(false);
    expect(isFormOf('mens', 'mentir')).toBe(true);
    expect(isFormOf('grandissaient', 'grandir')).toBe(true);
    expect(isFormOf('avançait', 'avancer')).toBe(true);
  });
});
