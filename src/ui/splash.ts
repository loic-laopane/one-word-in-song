/** Durée de la barre de chargement : l'écran reste au moins ce temps-là. */
const LOAD_MS = 1900;
const FADE_MS = 450;

/**
 * Écran de démarrage : le visuel One Word in Song, avec en bas, discrètement, une barre de chargement,
 * « by LowKick Gaming » et la version. Il s'efface quand la barre est pleine et l'app prête.
 */
export function showSplash(ready: Promise<unknown> = Promise.resolve()): Promise<void> {
  const el = document.getElementById('splash');
  if (!el) return Promise.resolve();
  el.querySelector('.splash-ver')!.textContent = `v${__APP_VERSION__}`;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const bar = el.querySelector<HTMLElement>('.splash-bar i')!;
  const filled = new Promise<void>((resolve) => {
    if (typeof bar.animate !== 'function') { bar.style.transform = 'scaleX(1)'; window.setTimeout(resolve, LOAD_MS); return; }
    // Chargement « vivant » : rapide au début, une petite pause, puis la fin.
    bar.animate([
      { transform: 'scaleX(0)', offset: 0 },
      { transform: 'scaleX(.42)', offset: 0.35 },
      { transform: 'scaleX(.58)', offset: 0.6 },
      { transform: 'scaleX(1)', offset: 1 },
    ], { duration: reduced ? 600 : LOAD_MS, easing: 'ease-in-out', fill: 'forwards' }).finished.then(() => resolve(), () => resolve());
  });
  return Promise.all([filled, ready.catch(() => undefined)]).then(() => new Promise<void>((resolve) => {
    el.classList.add('out');
    window.setTimeout(() => { el.remove(); resolve(); }, FADE_MS);
  }));
}
