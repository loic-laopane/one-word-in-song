import { shuffle, type Rng } from './pile';

export interface HistoryStore {
  load(): unknown;
  save(ids: string[]): void;
}

/**
 * Mémoire, d'une partie à l'autre, des cartes déjà jouées :
 * on ne revoit une carte qu'après avoir vu toutes les autres (du filtre choisi).
 */
export class HistoryPile {
  private seen: Set<string>;

  constructor(private readonly store: HistoryStore, private readonly rng: Rng = Math.random) {
    const saved = store.load();
    // Données corrompues ou d'un ancien format : on repart d'un historique vide plutôt que de planter.
    this.seen = new Set(Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : []);
  }

  /** Nombre de cartes de la liste jamais vues. */
  unseenCount(ids: readonly string[]): number {
    return ids.reduce((n, id) => n + (this.seen.has(id) ? 0 : 1), 0);
  }

  /**
   * Compose un paquet de `size` cartes (au plus toutes celles de la liste), sans les marquer vues :
   * une partie abandonnée ne « consomme » que les cartes réellement tirées.
   * Les cartes jamais vues passent d'abord ; s'il n'y en a plus assez, un nouveau cycle commence.
   */
  deal(ids: readonly string[], size: number): string[] {
    const n = Math.min(size, ids.length);
    const deck = shuffle(ids.filter((id) => !this.seen.has(id)), this.rng).slice(0, n);
    if (deck.length < n) {
      const chosen = new Set(deck);
      for (const id of ids) if (!chosen.has(id)) this.seen.delete(id); // toutes vues : on repart de zéro
      this.store.save([...this.seen]);
      deck.push(...shuffle(ids.filter((id) => !chosen.has(id)), this.rng).slice(0, n - deck.length));
    }
    return deck;
  }

  /** À appeler quand une carte est réellement tirée. */
  markSeen(id: string): void {
    if (this.seen.has(id)) return;
    this.seen.add(id);
    this.store.save([...this.seen]);
  }

  reset(): void {
    this.seen.clear();
    this.store.save([]);
  }
}
