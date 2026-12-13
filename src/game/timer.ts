/** Compte à rebours basé sur l'horloge réelle (ne dérive pas si le téléphone ralentit), avec pause. */
export class Countdown {
  private handle: ReturnType<typeof setInterval> | null = null;
  private lastShown = -1;
  private remainingMs: number;
  private endAt = 0;

  constructor(
    private readonly totalMs: number,
    private readonly onTick: (remainingMs: number, secondsLeft: number, secondChanged: boolean) => void,
    private readonly onDone: () => void,
    private readonly now: () => number = () => performance.now(),
  ) {
    this.remainingMs = totalMs;
  }

  get running(): boolean {
    return this.handle !== null;
  }

  /** Démarre ou reprend là où la pause l'avait laissé. */
  start(): void {
    if (this.handle !== null || this.remainingMs <= 0) return;
    this.endAt = this.now() + this.remainingMs;
    const step = () => {
      const remaining = Math.max(0, this.endAt - this.now());
      const secs = Math.ceil(remaining / 1000);
      this.onTick(remaining, secs, secs !== this.lastShown);
      this.lastShown = secs;
      if (remaining <= 0) {
        this.clear();
        this.remainingMs = 0;
        this.onDone();
      }
    };
    step();
    if (this.remainingMs > 0 && this.endAt > this.now()) this.handle = setInterval(step, 100);
  }

  pause(): void {
    if (this.handle === null) return;
    this.clear();
    this.remainingMs = Math.max(0, this.endAt - this.now());
  }

  stop(): void {
    this.clear();
    this.remainingMs = 0;
  }

  /** En pause : recale le temps restant (sur celui de l'hôte, en multijoueur). */
  setRemaining(ms: number): void {
    if (this.handle === null) this.remainingMs = Math.max(0, ms);
  }

  /** Temps restant (ms), que le décompte tourne ou soit en pause. */
  get remaining(): number {
    return this.handle !== null ? Math.max(0, this.endAt - this.now()) : this.remainingMs;
  }

  get total(): number {
    return this.totalMs;
  }

  private clear(): void {
    if (this.handle !== null) clearInterval(this.handle);
    this.handle = null;
  }
}
