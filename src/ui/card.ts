import { highlight, type Card } from '../cards';
import type { TeamColor } from '../game/colors';
import { esc } from './html';

/** Couleur d'équipe, ou couleur CSS simple (galerie). */
export type Tint = string | TeamColor;
/** Variables CSS d'une couleur : --k (fond), --ki (texte posé dessus). */
export const tint = (c: Tint) => (typeof c === 'string' ? `--k:${c}` : `--k:${c.hex};--ki:${c.text}`);
export const DECK_COLORS = ['var(--c0)', 'var(--c1)', 'var(--c2)', 'var(--c3)'];

const DIFF_LABEL = ['', 'Facile', 'Moyen', 'Difficile'];

export interface CardOptions {
  /** Affiche la barre du minuteur sous l'en-tête. */
  timerBar?: boolean;
  /** Numéro affiché dans l'en-tête. */
  number?: number;
  /**
   * word : le mot seul (équipe qui cherche, autres équipes) ;
   * play : le joueur qui tire, qui valide les chansons trouvées ;
   * reveal : toutes les chansons et leurs extraits (fin de carte, galerie).
   */
  mode?: 'word' | 'play' | 'reveal';
  /** Chansons trouvées (identifiants). */
  found?: readonly string[];
  /** Chansons signalées « paroles à vérifier » (bouton drapeau en mode reveal). */
  flagged?: readonly string[];
  /** Affiche les boutons drapeau en mode reveal. */
  flags?: boolean;
}

/** Taille du mot (en % de la largeur de la carte) : le mot le plus long doit tenir sur une ligne. */
export const wordSize = (word: string) => Math.round(Math.min(15, 88 / (0.6 * Math.max(4, word.length))) * 10) / 10;

const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const NOTE = '<svg class="lvl-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18V5l11-2v13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><circle cx="6" cy="18" r="3" fill="currentColor"/><circle cx="17" cy="16" r="3" fill="currentColor"/></svg>';
const FLAG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V4M5 4h11l-2 4 2 4H5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

export function renderCard(card: Card, color: Tint, opts: CardOptions = {}): string {
  const mode = opts.mode ?? 'reveal';
  const found = opts.found ?? [];
  const label = opts.number ? `Carte n° ${String(opts.number).padStart(3, '0')}` : DIFF_LABEL[card.difficulty];
  const n = card.answers.length;
  const list = mode === 'word'
    ? `<p class="seek">Trouvez une chanson française<br>qui contient ce mot</p>`
    : `<ol class="answers${mode === 'play' ? ' play' : ''}">${card.answers.map((a, i) => {
      const ok = found.includes(a.song);
      const body = `<span class="t"><b>${esc(a.title)}</b> <small>${esc(a.artist)}${a.year ? ` · ${a.year}` : ''}</small></span>
          <span class="ex">« ${highlight(esc(a.extract), card.word)} »</span>`;
      if (mode === 'play') {
        return `<li><button type="button" class="ans-btn${ok ? ' ok' : ''}" data-song="${esc(a.song)}" aria-pressed="${ok}"><i class="tick" aria-hidden="true"><b>${i + 1}</b>${CHECK}</i><span class="body">${body}</span></button></li>`;
      }
      const flagged = opts.flagged?.includes(a.song);
      return `<li class="${ok ? 'ok' : ''}"><i class="tick" aria-hidden="true">${ok ? CHECK : `<b>${i + 1}</b>`}</i><span class="body">${body}</span>${opts.flags
        ? `<button type="button" class="flag-btn" data-flag="${esc(a.song)}" aria-pressed="${Boolean(flagged)}" aria-label="Paroles à vérifier : ${esc(a.title)}">${FLAG}</button>` : ''}</li>`;
    }).join('')}</ol>`;
  return `<article class="card song-card mode-${mode}" data-card-id="${esc(card.id)}" style="${tint(color)};--fw:${wordSize(card.word)}">
    <div class="top"><span class="lvl">${NOTE}${esc(label)}</span><span class="eqd" role="img" aria-label="${esc(DIFF_LABEL[card.difficulty])}">${[1, 2, 3].map((d) => `<i${d <= card.difficulty ? ' class="on"' : ''}></i>`).join('')}</span></div>
    ${opts.timerBar ? '<div class="bar"><div data-bar></div></div>' : ''}
    <div class="word" lang="fr">${esc(card.word)}</div>
    <div class="perf" aria-hidden="true"></div>
    ${mode === 'word' ? '' : `<p class="count">${n} chanson${n > 1 ? 's' : ''} proposée${n > 1 ? 's' : ''}${card.total && card.total > n ? ` sur ${card.total} du catalogue` : ''}</p>`}
    ${list}
  </article>`;
}

/** Logo (coordonnées 200 × 300, centré en 100,150) : un vinyle traversé du titre. Partagé avec scripts/make-icons.cjs. */
export const LOGO = `
      <circle cx="100" cy="150" r="60" fill="#0b0c16" stroke="var(--k)" stroke-width="6"/>
      <g fill="none" stroke="var(--cream)" stroke-width="1.1" opacity=".22"><circle cx="100" cy="150" r="52"/><circle cx="100" cy="150" r="45"/><circle cx="100" cy="150" r="38"/><circle cx="100" cy="150" r="31"/></g>
      <path d="M62 120a48 48 0 0 1 30-17" fill="none" stroke="var(--cream)" stroke-width="3" stroke-linecap="round" opacity=".35"/>
      <circle cx="100" cy="150" r="17" fill="var(--k)"/><circle cx="100" cy="150" r="3.2" fill="var(--cream)"/>
      <g transform="rotate(-9 100 150)" text-anchor="middle" font-weight="800" paint-order="stroke">
        <text x="100" y="112" font-size="27" textLength="150" lengthAdjust="spacingAndGlyphs" fill="var(--cream)" stroke="#0009" stroke-width="2">ONE WORD</text>
        <rect x="52" y="186" width="96" height="24" rx="12" fill="var(--k)"/>
        <text x="100" y="204" font-size="15" letter-spacing="2.5" fill="var(--ki,#fff)">IN SONG</text>
      </g>
      <g fill="var(--k)"><path d="M160 226v20a5 5 0 1 1-2-4v-12l12-3v15a5 5 0 1 1-2-4v-15z" opacity=".9"/><path d="M40 62v17a4.5 4.5 0 1 1-2-3.6V62z" opacity=".75"/></g>`;

/** Verso d'une carte, à la couleur de l'équipe : fond sombre, liseré crème, vinyle et titre. */
export function renderBack(color: Tint): string {
  return `<article class="card back" style="${tint(color)}" aria-hidden="true">
    <svg viewBox="0 0 200 300" font-family="Rubik,sans-serif">
      <rect x="9" y="9" width="182" height="282" rx="13" fill="none" stroke="var(--cream)" stroke-width="2.4"/>
      <g fill="var(--k)" opacity=".35"><rect x="30" y="34" width="40" height="5" rx="2.5"/><rect x="76" y="34" width="14" height="5" rx="2.5"/><rect x="130" y="262" width="40" height="5" rx="2.5"/><rect x="110" y="262" width="14" height="5" rx="2.5"/></g>${LOGO}
    </svg>
  </article>`;
}

const deckLabel = (n: number) => (n === 0 ? 'Paquet vide' : `${n} carte${n > 1 ? 's' : ''} dans le paquet`);

/**
 * Paquet de cartes face cachée, en pile (au plus 6 épaisseurs dessinées).
 * L'élément `[data-deck-top]` est la carte du dessus : l'animation de tirage part de lui.
 */
export function renderDeck(count: number, color: Tint, opts: { swipe?: boolean } = {}): string {
  if (count === 0) {
    return `<div class="deck empty" role="img" aria-label="Paquet vide"><div class="slot"><span>Paquet vide</span></div></div>`;
  }
  const layers = Math.min(count, 6);
  return `<div class="deck" style="${tint(color)}" role="img" aria-label="${deckLabel(count)}">
    ${Array.from({ length: layers - 1 }, (_, i) => {
      const depth = layers - 1 - i;
      // Chaque carte du paquet a son verso : on le voit quand on soulève celle du dessus,
      // et quand les cartes s'envolent en fin de tour.
      return `<div class="layer" style="--i:${depth}">${renderBack(color)}</div>`;
    }).join('')}
    ${opts.swipe
      ? `<div class="layer top swipe" data-deck-top tabindex="0" role="button" aria-label="Tirer la carte">${renderBack(color)}</div>
    <div class="swipe-hint" aria-hidden="true"><svg viewBox="0 0 40 56"><path d="M8 22 20 10l12 12M8 38l12-12 12 12" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg></div>`
      : `<div class="layer top" data-deck-top>${renderBack(color)}</div>`}
    <span class="deck-count">${deckLabel(count)}</span>
  </div>`;
}
