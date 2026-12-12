import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Countdown } from '../src/game/timer';

describe('Countdown', () => {
  let t = 0;
  beforeEach(() => { vi.useFakeTimers(); t = 0; });
  afterEach(() => vi.useRealTimers());
  const advance = (ms: number) => { t += ms; vi.advanceTimersByTime(ms); };

  it('finit à l\'heure et une seule fois', () => {
    const done = vi.fn();
    const c = new Countdown(3000, () => {}, done, () => t);
    c.start();
    advance(2900);
    expect(done).not.toHaveBeenCalled();
    advance(200);
    advance(1000);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('reprend après une pause avec le temps restant', () => {
    const done = vi.fn();
    let secs = 0;
    const c = new Countdown(10000, (_, s) => { secs = s; }, done, () => t);
    c.start();
    advance(4000);
    c.pause();
    advance(60000); // l'app reste en arrière-plan une minute
    expect(done).not.toHaveBeenCalled();
    c.start();
    expect(secs).toBe(6);
    advance(6100);
    expect(done).toHaveBeenCalledTimes(1);
  });
});
