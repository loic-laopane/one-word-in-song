import { describe, expect, it } from 'vitest';
import { HistoryPile, type HistoryStore } from '../src/game/history';
import { shuffle } from '../src/game/pile';

const memory = (initial: unknown = null): HistoryStore & { data: unknown } => ({
  data: initial,
  load() { return this.data; },
  save(ids) { this.data = ids.slice(); },
});

const ids = Array.from({ length: 40 }, (_, i) => `c${i}`);

describe('shuffle', () => {
  it('garde toutes les cartes', () => {
    expect(shuffle(ids).slice().sort()).toEqual(ids.slice().sort());
  });
});

describe('HistoryPile', () => {
  it('compose un paquet de cartes distinctes, sans les marquer vues', () => {
    const pile = new HistoryPile(memory());
    const deck = pile.deal(ids, 10);
    expect(new Set(deck).size).toBe(10);
    expect(pile.unseenCount(ids)).toBe(40);
  });

  it('ne redonne pas une carte tirée avant d\'avoir vu toutes les autres, même après relance', () => {
    const store = memory();
    const first = new HistoryPile(store);
    const played = first.deal(ids, 30);
    played.forEach((id) => first.markSeen(id));
    const second = new HistoryPile(store); // nouveau lancement de l'app
    expect(second.unseenCount(ids)).toBe(10);
    const next = second.deal(ids, 10);
    expect(next.some((id) => played.includes(id))).toBe(false);
  });

  it('commence un nouveau cycle quand il ne reste pas assez de cartes jamais vues', () => {
    const pile = new HistoryPile(memory());
    pile.deal(ids, 35).forEach((id) => pile.markSeen(id));
    const deck = pile.deal(ids, 10);
    expect(new Set(deck).size).toBe(10);
    const fresh = ids.filter((id) => !deck.includes(id));
    expect(pile.unseenCount(fresh)).toBe(fresh.length);
  });

  it('limite le paquet aux cartes du filtre', () => {
    const pile = new HistoryPile(memory());
    const easy = ids.slice(0, 5);
    const deck = pile.deal(easy, 20);
    expect(deck.slice().sort()).toEqual(easy.slice().sort());
  });

  it('ignore un historique corrompu ou inconnu et se remet à zéro', () => {
    expect(new HistoryPile(memory({ pas: 'une liste' })).unseenCount(ids)).toBe(40);
    const store = memory(['c1', 'supprimée']);
    const pile = new HistoryPile(store);
    expect(pile.unseenCount(ids)).toBe(39);
    pile.reset();
    expect(pile.unseenCount(ids)).toBe(40);
    expect(store.data).toEqual([]);
  });
});
