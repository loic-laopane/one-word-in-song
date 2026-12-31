import { allCards, baseCard, borrowCards, CARDS, getCard, SONGS } from '../cards';
import { addSuggestion, buildReport, clearNotes, getNotes, noteOf, REASONS, toggleWrong, updateNote } from '../cards/ratings';
import { Capacitor } from '@capacitor/core';
import { Share } from '@capacitor/share';
import {
  addExtra, createGame, DEFAULT_SETTINGS, endBuzz, startCountdown, judgeBuzz, leaders, LIMITS, livePoints, nextTeam, resolveCard, sanitizeSettings, startBuzz, startCard, toggleSong,
  type Game, type Outcome, type Settings,
  NOBODY_POINT,
  type Play,
} from '../game/engine';
import { HistoryPile } from '../game/history';
import { Countdown } from '../game/timer';
import { load, save } from '../storage';
import { DECK_COLORS, renderBack, renderCard, renderDeck, tint } from './card';
import { defaultTeamName, freeColor, TEAM_PALETTE, teamColor as paletteColor, type TeamColor } from '../game/colors';
import { normalize } from '../cards/text';
import { esc, plural } from './html';
import { buzz, keepAwake, onBack, onPause, setSilent, setVibrations } from '../native';
import { beep, buzzerSound, cardSound, oohSound, riffleSound, setMuted, setSoundEnabled, successSound, tossSound, wrongSound } from './sound';
import { getLan, hostAddr, servedByHost, type Addr, type FoundGame } from '../net/lan';
import { renderSVG } from 'uqr';
import {
  allowed, drawerOfGame, LOCK_MS, members, newId, nextTeamIndex, roleOf, VERDICT_MS, startProblem,
  type Action, type Lobby, type Role, type Snapshot,
} from '../net/protocol';
import { GuestSession, HostSession, type GuestStatus } from '../net/session';
import { clearHosted, loadHosted, playerId, playerName, saveHosted, setPlayerName } from '../net/identity';

const SETTINGS_KEY = 'owis/settings';
const SEEN_KEY = 'owis/seen';
const PREFS_KEY = 'owis/prefs';
/** Version des réglages par défaut : à l'augmentation, les nouveaux défauts s'appliquent une fois aux réglages enregistrés. */
const DEFAULTS_VERSION = 4;
const TEAM_NAMES = ['Bleue', 'Rouge', 'Verte', 'Jaune'];
/** Inclinaison (degrés) de la carte posée : elle est tombée sur la pile, pas rangée au cordeau. */
const PLACED_TILT = -1.4;
const OLD_TEAM_NAMES = ['Corail', 'Menthe', 'Soleil', 'Prune'];

/** Écrans hors partie : accueil, deux modes de jeu, réglages et galerie. */
type View = 'home' | 'classic' | 'lan' | 'settings' | 'cards';

/** Réglages généraux de l'app. */
interface Prefs { sound: boolean; vibrate: boolean; /** Ne plus tirer les cartes notées 👎. */ skipBad: boolean }

/** Multijoueur Wi-Fi : un téléphone par joueur, l'hôte fait foi (voir src/net/protocol.ts). */
interface LanState {
  me: string;
  /** Salon reçu de l'hôte (null tant qu'un invité ne l'a pas encore reçu). */
  lobby: Lobby | null;
  host: HostSession | null;
  guest: GuestSession | null;
}

/** Partie hébergée enregistrée, pour la reprendre si l'app de l'hôte a été fermée. */
interface HostedSave { lobby: Lobby; game: Game | null; awaitDraw: boolean; seq: number; me: string }

interface State {
  view: View;
  /** Réglages de la partie qu'on prépare (Classique ou Wi-Fi), partis des valeurs par défaut. */
  settings: Settings;
  /** Valeurs par défaut d'une partie (Réglages), avec les dernières équipes. Enregistrées. */
  defaults: Settings;
  prefs: Prefs;
  game: Game | null;
  secondsLeft: number;
  filter: { q: string; difficulty: number; set: '' | 'noted' };
  /** Minuteur suspendu (app en arrière-plan ou fenêtre de confirmation ouverte). */
  paused: boolean;
  /** La carte tirée est en train de sortir du paquet (animation) : elle reste cachée à sa place finale. */
  arriving: boolean;
  /** Carte jouée en train d'être glissée vers la gauche (carte suivante) : plus d'autre action. */
  passing: boolean;
  /** Équipe dont on choisit la couleur dans les réglages. */
  picking: number | null;
  /** Après « Carte suivante » : on affiche le paquet à tirer. */
  awaitDraw: boolean;
  /** Le paquet de l'équipe suivante arrive carte par carte ; on ne tire qu'une fois qu'il est posé. */
  dealing: boolean;
  /** Fin de tour : chansons de la dernière carte affichées, table qu'on débarrasse, arrivée du bilan. */
  outro: 'outcome' | 'clearing' | 'enter' | null;
  /** Multijoueur Wi-Fi en cours (null : partie sur un seul téléphone). */
  lan: LanState | null;
  /** Écran « Rejoindre une partie Wi-Fi ». */
  joining: boolean;
  /** Partie Wi-Fi à créer : chacun pour soi (sinon par équipes). */
  lanSolo: boolean;
}

type SavedSettings = Partial<Settings> & { defaultsVersion?: number };

/** Lit les réglages enregistrés et y applique une fois les nouveaux défauts. */
function loadSettings(): Settings {
  const saved = load<SavedSettings>(SETTINGS_KEY);
  if (saved && (saved.defaultsVersion ?? 1) < 2) {
    saved.perTurn = DEFAULT_SETTINGS.perTurn;
  }
  if (saved && (saved.defaultsVersion ?? 1) < 4) saved.seconds = DEFAULT_SETTINGS.seconds;
  if (saved && (saved.defaultsVersion ?? 1) < 3 && Array.isArray(saved.teams)) {
    // Couleurs d'équipe passées au bleu/rouge/vert/jaune : on renomme les noms par défaut, pas ceux choisis.
    saved.teams = saved.teams.map((n, i) => (n === `Équipe ${OLD_TEAM_NAMES[i]}` ? `Équipe ${TEAM_NAMES[i]}` : n));
  }
  return sanitizeSettings(saved ?? DEFAULT_SETTINGS);
}

/** Page ouverte avec « ?board » : écran commun (plateau) de la partie. */
function boardUrl(): boolean {
  return typeof location !== 'undefined' && new URLSearchParams(location.search).has('board');
}

export function mountApp(root: HTMLElement): void {
  const state: State = {
    view: 'home',
    settings: loadSettings(),
    defaults: loadSettings(),
    prefs: { sound: true, vibrate: true, skipBad: true, ...(load<Partial<Prefs>>(PREFS_KEY) ?? {}) },
    game: null,
    secondsLeft: 0,
    filter: { q: '', difficulty: 0, set: '' },
    paused: false,
    arriving: false,
    passing: false,
    picking: null,
    awaitDraw: false,
    outro: null,
    dealing: false,
    lan: null,
    joining: servedByHost() && !boardUrl(), // page ouverte depuis le téléphone hôte : on vient pour rejoindre sa partie
    lanSolo: false,
  };
  /**
   * Écran commun (plateau : TV, tablette), ouvert avec « ?board » : il montre la partie en grand,
   * sans y jouer. `started` : l'écran a été touché une fois (le son ne marche qu'après un geste).
   */
  const bd = {
    on: boardUrl(),
    started: false,
    muted: false,
    id: `board-${newId()}`,
    reason: '',
    retry: null as number | null,
    stopFind: null as (() => void) | null,
    /** Défausse vers laquelle une carte vole (sa carte du dessus reste cachée jusqu'à l'arrivée). */
    incoming: null as string | null,
  };

  // Historique des cartes vues, conservé entre les parties et les lancements de l'app.
  const pile = new HistoryPile({ load: () => load<string[]>(SEEN_KEY), save: (ids) => save(SEEN_KEY, ids) });
  const poolIds = (s: Settings) => allCards()
    .filter((c) => s.difficulties.includes(c.difficulty) && !(state.prefs.skipBad && noteOf(c.id)?.v === -1))
    .map((c) => c.id);
  let countdown: Countdown | null = null;
  let outroTimer: number | null = null;
  /**
   * Buzzer (multijoueur) : fin du temps de réponse, fin de la pénalité de celui qui s'est trompé, reprise
   * du chrono (après le décompte 3, 2, 1). Instants `performance.now()` de ce téléphone ; 0 : rien en cours.
   */
  const bz = { answerEnd: 0, lockUntil: 0, resumeAt: 0, timer: null as number | null, tick: null as number | null, shown: '' };
  const NEXT_ARROW = '<svg viewBox="0 0 48 24"><path d="M44 12H6M14 4l-8 8 8 8" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const BOLT = '<svg class="bz-bolt" viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2 4 14h7l-1 8 9-12h-7z" fill="currentColor"/></svg>';
  let screenAwake = false;

  root.innerHTML = '<div class="wrap"><main id="view"></main></div>';
  const view = root.querySelector<HTMLElement>('#view')!;
  const applyPrefs = () => {
    setSoundEnabled(state.prefs.sound);
    setVibrations(state.prefs.vibrate);
  };
  applyPrefs();

  /** Couleur de l'équipe i : celle de la partie en cours, sinon celle des réglages. */
  const teamColor = (i: number, s: Settings = state.game?.settings ?? state.settings) => paletteColor(s.colors[i]);
  const persist = () => save(SETTINGS_KEY, { ...state.defaults, defaultsVersion: DEFAULTS_VERSION });
  /**
   * Nouvelle partie. En multijoueur, les cartes voyagent avec elle : un autre téléphone peut avoir
   * une autre version du catalogue (chansons ajoutées ou corrigées).
   */
  const newGame = (s: Settings, withCards = false) => {
    const g = createGame(s, pile.deal(poolIds(s), s.deckSize));
    if (withCards) g.custom = g.deck.map(getCard);
    return g;
  };
  const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

  function stopTimer() {
    countdown?.stop();
    countdown = null;
    clearBuzz();
  }

  function clearBuzz() {
    if (bz.timer !== null) clearTimeout(bz.timer);
    if (bz.tick !== null) clearInterval(bz.tick);
    Object.assign(bz, { answerEnd: 0, lockUntil: 0, resumeAt: 0, timer: null, tick: null, shown: '' });
  }

  function render() {
    // Écran allumé uniquement pendant une partie en cours (pas sur les réglages ni le classement final).
    const awake = bd.on || Boolean(state.game && state.game.phase !== 'end');
    if (awake !== screenAwake) { screenAwake = awake; keepAwake(awake); }
    // En partie, l'écran de jeu prend toute la place (et le plateau, toujours).
    root.querySelector('.wrap')!.classList.toggle('in-game', Boolean(state.game) || bd.on);
    // Multijoueur : les spectateurs (autre équipe) n'entendent ni ne sentent le tour des autres.
    // Le plateau, lui, fait entendre toute la partie (et ne vibre pas).
    const g = state.game;
    const quiet = Boolean(state.lan?.lobby && g && ['ready', 'card', 'result'].includes(g.phase) && myRole(g) === 'spectator');
    setMuted(bd.on ? bd.muted : quiet);
    setSilent(bd.on || quiet);
    if (bd.on) { renderBoard(); return; }
    persistHosted(); // l'hôte garde la partie à jour (après chaque changement d'écran)
    if (state.game) renderGame(state.game);
    else if (state.joining) renderJoin();
    else if (state.lan) renderLobby();
    else if (state.view === 'classic' || state.view === 'lan') renderSetup();
    else if (state.view === 'settings') renderSettings();
    else if (state.view === 'cards') renderGallery();
    else renderHome();
    window.scrollTo({ top: 0 });
  }

  /* ---------------- Réglages ---------------- */

  type StepKey = 'perTurn' | 'seconds' | 'deckSize' | 'answerSeconds' | 'resumeSeconds';
  /** Réglages en secondes (affichés « 10 s »), et leur valeur par défaut. */
  const SECS: Partial<Record<StepKey, number>> = { seconds: 60, answerSeconds: 10, resumeSeconds: 3 };
  const deckNote = (s: Settings) => `Environ ${Math.ceil(s.deckSize / s.teams.length)} par équipe. La partie s'arrête quand le paquet est vide.`;

  function stepper(key: StepKey, label: string, value: string, note = '') {
    return `<div class="field"><span class="label" id="lbl-${key}">${label}</span>
      <div class="step" role="group" aria-labelledby="lbl-${key}">
        <button type="button" data-step="${key}" data-dir="-1" aria-label="Moins">−</button>
        <output id="out-${key}">${value}</output>
        <button type="button" data-step="${key}" data-dir="1" aria-label="Plus">+</button>
      </div>${note ? `<span class="note" id="note-${key}">${note}</span>` : ''}</div>`;
  }

  /** Pastilles de couleur sous une équipe, avec l'aperçu du verso de ses cartes. */
  function colorPicker(s: Settings, i: number): string {
    return `<div class="picker">
      <div class="swatches" role="radiogroup" aria-label="Couleur de ${esc(s.teams[i])}">${TEAM_PALETTE.map((c) => {
        const owner = s.colors.indexOf(c.id);
        const taken = owner >= 0 && owner !== i ? ` (prise par ${esc(s.teams[owner])} : on échange)` : '';
        return `<button type="button" role="radio" class="swatch${owner >= 0 && owner !== i ? ' taken' : ''}" style="${tint(c)}" data-color="${c.id}" aria-checked="${owner === i}" aria-label="${c.label}${taken}"></button>`;
      }).join('')}</div>
      <div class="pick-back">${renderBack(teamColor(i, s))}</div>
    </div>`;
  }

  /** Donne la couleur à l'équipe i ; si une autre équipe l'avait, elles échangent. Les noms par défaut suivent. */
  function setTeamColor(s: Settings, i: number, color: string) {
    const old = s.colors[i];
    if (old === color) return;
    const other = s.colors.indexOf(color);
    const recolor = (team: number, from: string, to: string) => {
      s.colors[team] = to;
      if (s.teams[team] === defaultTeamName(from)) s.teams[team] = defaultTeamName(to);
    };
    if (other >= 0) recolor(other, color, old);
    recolor(i, old, color);
  }

  /* ---------------- Menus ---------------- */

  /** Icônes au trait : elles prennent la couleur du texte (currentColor). */
  const svg = (body: string) => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  const ICON = {
    tv: svg('<rect x="2.5" y="4.5" width="19" height="12.5" rx="2"/><path d="M8 20.5h8M12 17v3.5"/>'),
    mute: svg('<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="m16 9.5 5 5M21 9.5l-5 5"/>'),
    classic: svg('<rect x="3.5" y="6" width="11" height="15" rx="2" transform="rotate(-8 9 13.5)"/><rect x="9.5" y="3" width="11" height="15" rx="2"/><path d="M13 8h4M13 11.5h4M13 15h2.5"/>'),
    wifi: svg('<path d="M2.5 9a14 14 0 0 1 19 0"/><path d="M5.5 12.5a9.5 9.5 0 0 1 13 0"/><path d="M8.7 16a5 5 0 0 1 6.6 0"/><circle cx="12" cy="19.5" r="1.2" fill="currentColor"/>'),
    gear: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
    back: svg('<path d="M15 5l-7 7 7 7"/>'),
    chevron: svg('<path d="M9 5l7 7-7 7"/>'),
    sound: svg('<path d="M4 9.5h3.5L12 5v14l-4.5-4.5H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>'),
    vibrate: svg('<rect x="7.5" y="3.5" width="9" height="17" rx="2"/><path d="M3.5 8v8M20.5 8v8M11 17.5h2"/>'),
    cards: svg('<rect x="4" y="3.5" width="12" height="16" rx="2"/><path d="M19.5 7v11.5a2 2 0 0 1-2 2H9"/>'),
    plus: svg('<path d="M12 5v14M5 12h14"/>'),
    trash: svg('<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10 11v5.5M14 11v5.5"/>'),
    play: svg('<path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/>'),
    sliders: svg('<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>'),
    up: svg('<path d="M7.5 10.5v9.5H4.5v-9.5zM7.5 10.5l3.6-7a2.2 2.2 0 0 1 2.4 2.6L13 9.5h5.6a2 2 0 0 1 2 2.4l-1.3 6.4a2 2 0 0 1-2 1.7H7.5"/>'),
    down: svg('<path d="M7.5 13.5V4H4.5v9.5zM7.5 13.5l3.6 7a2.2 2.2 0 0 0 2.4-2.6L13 14.5h5.6a2 2 0 0 0 2-2.4l-1.3-6.4a2 2 0 0 0-2-1.7H7.5"/>'),
    flag: svg('<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>'),
    music: svg('<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>'),
    team: svg('<circle cx="9" cy="8.5" r="3"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><circle cx="17" cy="9.5" r="2.4"/><path d="M15.5 14.2A4.5 4.5 0 0 1 21 18.5"/>'),
  };

  /** Barre du haut des sous-menus : retour + titre. */
  const topbar = (title: string, icon = '') => `<header class="topbar">
      <button type="button" class="icon-btn" data-back aria-label="Retour">${ICON.back}</button>
      <h1 class="ttl">${icon}<span>${esc(title)}</span></h1>
    </header>`;

  /** Retour (bouton à l'écran ou bouton Android). Renvoie false s'il n'y a plus rien derrière. */
  function goBack(): boolean {
    if (state.joining) { stopDiscovery(); state.joining = false; render(); return true; }
    if (state.lan && !state.game) { leaveLan(); return true; }
    const parent: Partial<Record<View, View>> = { classic: 'home', lan: 'home', settings: 'home', cards: 'settings' };
    const to = parent[state.view];
    if (!to) return false;
    state.view = to;
    state.picking = null;
    render();
    return true;
  }

  function bindBack() {
    view.querySelector('[data-back]')?.addEventListener('click', () => { goBack(); });
  }

  /** Ouvre Classique ou Wi-Fi avec les réglages par défaut (et les dernières équipes). */
  function openMode(v: 'classic' | 'lan') {
    state.settings = sanitizeSettings(JSON.parse(JSON.stringify(state.defaults)) as Settings);
    if (v === 'lan' && state.lanSolo) state.settings.perTurn = 1; // chacun pour soi : une carte par joueur
    state.picking = null;
    state.view = v;
    render();
  }

  function renderHome() {
    const items: [View, string, string, string][] = [
      ['classic', ICON.classic, 'Classique', 'Un seul téléphone qu’on se passe'],
      ['lan', ICON.wifi, 'Multijoueur Wi-Fi', 'Un téléphone par joueur'],
      ['settings', ICON.gear, 'Réglages', 'Son, partie par défaut, cartes'],
    ];
    view.innerHTML = `<div class="home">
      <h1 class="logo">One Word<span>in Song</span></h1>
      <div class="eq" aria-hidden="true">${'<i></i>'.repeat(7)}</div>
      <p class="tagline">Un mot, et toutes les chansons qui le chantent.</p>
      <nav class="menu" aria-label="Menu principal">${items.map(([v, icon, label, sub]) => `
        <button type="button" class="menu-item" data-go="${v}">${icon}<span><b>${label}</b><small>${sub}</small></span>${ICON.chevron}</button>`).join('')}
      </nav>
    </div>`;
    view.querySelectorAll<HTMLButtonElement>('[data-go]').forEach((b) => b.addEventListener('click', () => {
      const v = b.dataset.go as View;
      if (v === 'classic' || v === 'lan') openMode(v);
      else { state.view = v; render(); }
    }));
  }

  /* ---------------- Réglages de partie ---------------- */

  /** Réglages d'une partie (temps, paquet, niveaux) : partie en cours ou valeurs par défaut. */
  function gameOptions(s: Settings): string {
    const solo = state.view === 'lan' && state.lanSolo && !state.game;
    // Buzzer : dans l'écran Wi-Fi, et dans les réglages par défaut.
    const lan = (state.view === 'lan' && !state.game) || state.view === 'settings';
    const buzzer = s.buzzer !== false;
    // Multijoueur : un buzzer sur le téléphone de ceux qui cherchent.
    const buzzerOpts = lan ? `<div class="field"><span class="label" id="lbl-buzzer">Buzzer${state.view === 'settings' ? ' (multijoueur Wi-Fi)' : ''}</span>
          <div class="seg" role="radiogroup" aria-labelledby="lbl-buzzer">
            <button type="button" role="radio" data-buzzer="1" aria-checked="${buzzer}">Avec buzzer</button>
            <button type="button" role="radio" data-buzzer="0" aria-checked="${!buzzer}">Sans buzzer</button>
          </div>
          <span class="note">Ceux qui cherchent ont un buzzer : le premier qui buzze arrête le chrono et chante sa réponse. Une mauvaise réponse, et il attend ${LOCK_MS / 1000} s avant de rebuzzer.</span></div>
        <div id="bz-opts"${buzzer ? '' : ' hidden'}>${stepper('answerSeconds', 'Temps pour répondre après un buzz', `${s.answerSeconds ?? 10} s`)}
          <div class="field"><span class="label" id="lbl-auto">Compte à rebours après la réponse</span>
            <div class="seg" role="radiogroup" aria-labelledby="lbl-auto">
              <button type="button" role="radio" data-auto="1" aria-checked="${s.autoResume !== false}">Automatique</button>
              <button type="button" role="radio" data-auto="0" aria-checked="${s.autoResume === false}">Le tireur relance</button>
            </div>
            <span class="note">Tout le monde voit le verdict, puis un compte à rebours relance le chrono pour tous : tout seul, ou quand celui qui tire appuie sur « Relancer le chrono ».</span></div>
          ${stepper('resumeSeconds', 'Compte à rebours avant la reprise', `${s.resumeSeconds ?? 3} s`)}
        </div>` : '';
    return `${buzzerOpts}${stepper('perTurn', solo ? 'Cartes par joueur à chaque tour' : 'Cartes par équipe à chaque tour', String(s.perTurn))}
        ${stepper('seconds', 'Temps pour trouver des chansons', `${s.seconds} s`, '1 minute par défaut')}
        ${stepper('deckSize', 'Cartes dans la partie', String(s.deckSize), deckNote(s))}
        <div class="field"><span class="label" id="lbl-diff">Cartes à tirer</span>
          <div class="chips" role="group" aria-labelledby="lbl-diff">
            ${['Faciles', 'Moyennes', 'Difficiles'].map((d, i) => `<button type="button" class="chip" data-level="${i + 1}" aria-pressed="${s.difficulties.includes(i + 1)}">${d}</button>`).join('')}
          </div>
          <span class="note" id="pool"></span>
          <button type="button" class="link" id="reset-seen">Revoir toutes les cartes depuis le début</button>
        </div>`;
  }

  function bindGameOptions(s: Settings, changed: () => void) {
    // Wi-Fi : les choix du buzzer sont retenus pour les parties suivantes.
    const keepBuzzer = () => {
      if (state.view !== 'lan') return;
      const { buzzer, answerSeconds, autoResume, resumeSeconds } = s;
      state.defaults = sanitizeSettings({ ...state.defaults, buzzer, answerSeconds, autoResume, resumeSeconds });
      persist();
    };
    view.querySelectorAll<HTMLButtonElement>('[data-step]').forEach((b) => {
      b.addEventListener('click', () => {
        const key = b.dataset.step as StepKey;
        const dir = Number(b.dataset.dir);
        const lim: { min: number; max: number; step?: number } = LIMITS[key];
        s[key] = Math.min(lim.max, Math.max(lim.min, (s[key] ?? SECS[key] ?? lim.min) + dir * (lim.step ?? 1)));
        view.querySelector(`#out-${key}`)!.textContent = key in SECS ? `${s[key]} s` : String(s[key]);
        if (key === 'deckSize') view.querySelector('#note-deckSize')!.textContent = deckNote(s);
        if (key === 'answerSeconds' || key === 'resumeSeconds') keepBuzzer();
        changed();
      });
    });
    view.querySelectorAll<HTMLButtonElement>('[data-auto]').forEach((b) => b.addEventListener('click', () => {
      s.autoResume = b.dataset.auto === '1';
      view.querySelectorAll<HTMLButtonElement>('[data-auto]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
      keepBuzzer();
      changed();
    }));
    view.querySelectorAll<HTMLButtonElement>('[data-buzzer]').forEach((b) => b.addEventListener('click', () => {
      s.buzzer = b.dataset.buzzer === '1';
      view.querySelectorAll<HTMLButtonElement>('[data-buzzer]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
      view.querySelector<HTMLElement>('#bz-opts')!.hidden = !s.buzzer;
      keepBuzzer();
      changed();
    }));
    const poolNote = () => {
      const ids = poolIds(s);
      const unseen = pile.unseenCount(ids);
      view.querySelector('#pool')!.textContent = unseen === ids.length
        ? `${plural(ids.length, 'carte')}, aucune encore jouée.`
        : `${unseen} carte${unseen > 1 ? 's' : ''} jamais vue${unseen > 1 ? 's' : ''} sur ${ids.length}. Les cartes déjà jouées ne reviennent qu'après toutes les autres.`;
      view.querySelector<HTMLElement>('#reset-seen')!.hidden = unseen === ids.length;
    };
    poolNote();
    view.querySelectorAll<HTMLButtonElement>('[data-level]').forEach((b) => {
      b.addEventListener('click', () => {
        const level = Number(b.dataset.level);
        const has = s.difficulties.includes(level);
        if (has && s.difficulties.length === 1) return; // il faut au moins un niveau
        s.difficulties = has ? s.difficulties.filter((d) => d !== level) : [...s.difficulties, level].sort();
        b.setAttribute('aria-pressed', String(!has));
        changed();
        poolNote();
      });
    });
    view.querySelector('#reset-seen')!.addEventListener('click', () => {
      pile.reset();
      poolNote();
    });
  }

  /** Classique ou Wi-Fi : équipes, réglages de la partie, et en bas (toujours visible) de quoi lancer. */
  function renderSetup() {
    const s = state.settings;
    const lanMode = state.view === 'lan';
    const solo = lanMode && state.lanSolo;
    const modePanel = lanMode ? `<section class="panel">
          <h2>${ICON.wifi}Mode de jeu</h2>
          <div class="seg" role="radiogroup" aria-label="Mode de jeu">
            <button type="button" role="radio" data-solo="0" aria-checked="${!solo}">Par équipes</button>
            <button type="button" role="radio" data-solo="1" aria-checked="${solo}">Chacun pour soi</button>
          </div>
          <p class="note">${solo
            ? `De ${LIMITS.players.min} à ${LIMITS.players.max} joueurs, chacun sur son téléphone. À ton tour, tu tires une carte et tu donnes chaque chanson trouvée au joueur qui l’a chantée.`
            : 'Des équipes d’au moins deux joueurs : celui qui tire voit les chansons, ses coéquipiers les cherchent.'}</p>
        </section>` : '';
    const rules = solo
      ? `<li>À son tour, un joueur tire une carte et dit le mot. Tous les autres cherchent des chansons qui le contiennent.</li>
          <li>Il valide chaque chanson trouvée et choisit qui l’a trouvée, même hors liste.</li>
          <li>Première chanson proposée trouvée : 2 points. Chaque chanson de plus : 1 point. Personne ne trouve : ${NOBODY_POINT} point pour celui qui a tiré.</li>`
      : `<li>Un joueur tire une carte : un mot. Son équipe cite des chansons françaises dont les paroles contiennent ce mot.</li>
          <li>Lui seul voit les chansons proposées et valide celles qui sont trouvées.</li>
          <li>Première chanson proposée trouvée : 2 points. Chaque chanson de plus, proposée ou non : 1 point.</li>`;
    view.innerHTML = `${topbar(lanMode ? 'Multijoueur Wi-Fi' : 'Classique', lanMode ? ICON.wifi : ICON.classic)}
    <div class="setup">
      <div class="col">
        ${modePanel}
        <section class="panel"${solo ? ' hidden' : ''}>
          <h2>${ICON.team}Équipes</h2>
          ${lanMode ? '<p class="note">Si tu crées la partie, les autres joueurs choisiront parmi ces équipes.</p>' : ''}
          <div class="field"><span class="label">${lanMode ? 'Au moins deux joueurs par équipe' : 'Équipes de deux joueurs'}</span>
            <div class="teams">${s.teams.map((t, i) => `
              <div class="team" style="${tint(teamColor(i, s))}">
                <button type="button" class="swatch" data-pick="${i}" aria-expanded="${state.picking === i}" aria-label="Couleur de ${esc(t)} : ${teamColor(i, s).label}"></button>
                <input type="text" id="team-${i}" value="${esc(t)}" maxlength="24" autocomplete="off" aria-label="Nom de l'équipe ${i + 1}">
                ${s.teams.length > LIMITS.teams.min ? `<button type="button" class="x" data-del="${i}" aria-label="Retirer ${esc(t)}">×</button>` : ''}
              </div>${state.picking === i ? colorPicker(s, i) : ''}`).join('')}</div>
            ${s.teams.length < LIMITS.teams.max ? '<button type="button" class="btn ghost" id="add-team">+ Ajouter une équipe</button>' : ''}
          </div>
        </section>
        <section class="panel">
          <h2>${ICON.sliders}Partie</h2>
          <p class="note">Réglages de cette partie. Les valeurs proposées se changent dans Réglages.</p>
          ${gameOptions(s)}
        </section>
        <ul class="rules">
          ${rules}
          ${lanMode && s.buzzer !== false ? `<li>Buzzer : le premier qui buzze arrête le chrono et chante sa réponse. Celui qui tire la valide ou la refuse ; tout le monde voit le verdict, puis un compte à rebours relance le chrono pour tous.</li>` : ''}
          <li>Glisse la carte vers la gauche pour passer à la suivante, même avant la fin du temps.</li>
        </ul>
      </div>
      ${CARDS.length ? `<div class="preview">${renderCard(CARDS[0], teamColor(0, s), { mode: 'reveal' })}</div>` : ''}
    </div>
    <div class="dock">${lanMode ? lanBox() : `<button type="button" class="btn go big" id="start">${ICON.play}Lancer la partie</button>`}</div>`;
    bindBack();

    const syncNames = () => {
      s.teams = s.teams.map((t, i) => view.querySelector<HTMLInputElement>(`#team-${i}`)?.value.trim() || t);
    };
    // Les équipes sont retenues d'une partie à l'autre ; les autres réglages ne valent que pour cette partie.
    const keepTeams = () => {
      syncNames();
      state.defaults = sanitizeSettings({ ...state.defaults, teams: [...s.teams], colors: [...s.colors] });
      persist();
    };
    bindGameOptions(s, () => { /* partie en cours de réglage seulement */ });
    view.querySelectorAll<HTMLButtonElement>('[data-solo]').forEach((b) => b.addEventListener('click', () => {
      syncNames();
      const typed = view.querySelector<HTMLInputElement>('#lan-name')?.value.trim();
      if (typed) setPlayerName(typed); // le prénom déjà saisi reste après le changement de mode
      const solo = b.dataset.solo === '1';
      if (solo === state.lanSolo) return;
      state.lanSolo = solo;
      // Chacun pour soi : une carte par joueur, puis au suivant (modifiable).
      s.perTurn = solo ? 1 : state.defaults.perTurn;
      rerender();
    }));
    view.querySelectorAll<HTMLButtonElement>('[data-pick]').forEach((b) => {
      b.addEventListener('click', () => {
        syncNames();
        const i = Number(b.dataset.pick);
        state.picking = state.picking === i ? null : i;
        rerender();
      });
    });
    view.querySelectorAll<HTMLButtonElement>('[data-color]').forEach((b) => {
      b.addEventListener('click', () => {
        syncNames();
        const i = state.picking;
        if (i === null) return;
        setTeamColor(s, i, b.dataset.color!);
        keepTeams();
        rerender();
        view.querySelector<HTMLElement>(`[data-color="${b.dataset.color}"]`)?.focus();
      });
    });
    view.querySelectorAll<HTMLButtonElement>('[data-del]').forEach((b) => {
      b.addEventListener('click', () => {
        syncNames();
        s.teams.splice(Number(b.dataset.del), 1);
        s.colors.splice(Number(b.dataset.del), 1);
        state.picking = null;
        keepTeams();
        rerender();
      });
    });
    view.querySelector('#add-team')?.addEventListener('click', () => {
      syncNames();
      const color = freeColor(s.colors);
      s.teams.push(defaultTeamName(color));
      s.colors.push(color);
      keepTeams();
      rerender();
    });
    view.querySelectorAll<HTMLInputElement>('.team input').forEach((input) => {
      input.addEventListener('change', keepTeams);
    });
    view.querySelector('#start')?.addEventListener('click', () => {
      keepTeams();
      state.settings = sanitizeSettings(s);
      state.game = newGame(state.settings);
      render();
    });
    // Multijoueur Wi-Fi : créer (avec les équipes réglées ici), rejoindre, ou reprendre sa partie.
    const nameInput = view.querySelector<HTMLInputElement>('#lan-name');
    const askName = (): string | null => {
      const name = nameInput?.value.trim() ?? '';
      if (!name) {
        nameInput?.focus();
        nameInput?.classList.add('need');
        return null;
      }
      setPlayerName(name);
      return name;
    };
    nameInput?.addEventListener('input', () => nameInput.classList.remove('need'));
    view.querySelector('#lan-create')?.addEventListener('click', () => {
      const name = askName();
      if (!name) return;
      keepTeams();
      state.settings = sanitizeSettings(s);
      void createLan(name);
    });
    view.querySelector('#lan-join')?.addEventListener('click', () => {
      if (!askName()) return;
      state.joining = true;
      render();
    });
    view.querySelector('#lan-resume')?.addEventListener('click', () => { void resumeHosted(); });
    view.querySelector('#lan-forget')?.addEventListener('click', () => { clearHosted(); rerender(); });
  }

  /** Redessine l'écran sans remonter en haut (choix de couleur, ajout d'équipe…). */
  function rerender() {
    const y = window.scrollY;
    render();
    window.scrollTo({ top: y });
  }

  /** Bandeau du mode Wi-Fi : prénom, créer ou rejoindre (et reprendre sa partie). */
  function lanBox(): string {
    const browser = servedByHost(); // sans l'app : on peut rejoindre, pas créer
    const saved = browser ? null : loadHosted<HostedSave>();
    return `<div class="lan-box">
      ${saved ? `<div class="lan-resume"><button type="button" class="btn go" id="lan-resume">Reprendre ma partie Wi-Fi</button>
        <button type="button" class="link" id="lan-forget">Oublier cette partie</button></div>` : ''}
      <label class="lan-name"><span>Ton prénom</span><input type="text" id="lan-name" maxlength="20" autocomplete="off" value="${esc(playerName())}" placeholder="Ex. Léa"></label>
      <div class="row">${browser ? '' : '<button type="button" class="btn go" id="lan-create">Créer une partie</button>'}<button type="button" class="btn ${browser ? 'go' : 'ghost'}" id="lan-join">Rejoindre une partie</button></div>
    </div>`;
  }

  /* ---------------- Réglages de l'app ---------------- */

  /** Compte des notes, sur les cartes encore dans le jeu. */
  function noteCounts() {
    const known = new Set(allCards().map((c) => c.id));
    const list = Object.entries(getNotes()).filter(([id]) => known.has(id)).map(([, n]) => n);
    return {
      wrong: list.reduce((n, x) => n + (x.wrong?.length ?? 0), 0),
      add: list.reduce((n, x) => n + (x.add?.length ?? 0), 0),
      bad: list.filter((x) => x.v === -1).length,
      good: list.filter((x) => x.v === 1).length,
      any: list.length,
    };
  }

  function renderSettings() {
    const d = state.defaults;
    const n = noteCounts();
    view.innerHTML = `${topbar('Réglages', ICON.gear)}
    <div class="settings">
      <section class="panel">
        <h2>${ICON.sliders}Général</h2>
        <label class="switch">${ICON.sound}<span>Sons</span><input type="checkbox" role="switch" id="pref-sound" ${state.prefs.sound ? 'checked' : ''}><i aria-hidden="true"></i></label>
        <label class="switch">${ICON.vibrate}<span>Vibrations<small>Sur téléphone</small></span><input type="checkbox" role="switch" id="pref-vibrate" ${state.prefs.vibrate ? 'checked' : ''}><i aria-hidden="true"></i></label>
      </section>
      <section class="panel">
        <h2>${ICON.classic}Partie par défaut</h2>
        <p class="note">Valeurs proposées à chaque nouvelle partie, en Classique comme en Wi-Fi. On peut toujours les changer pour une partie.</p>
        ${gameOptions(d)}
        <button type="button" class="link" id="defaults-reset">Revenir aux valeurs d’origine</button>
      </section>
      <section class="panel" id="cards-panel">
        <h2>${ICON.cards}Cartes</h2>
        <p class="note">${plural(allCards().length, 'carte')}, tirées d’un catalogue de ${plural(SONGS.length, 'chanson')}.</p>
        <div class="row"><button type="button" class="btn ghost icon-label" id="see-cards">${ICON.cards}Voir les cartes</button></div>
        <h3>Notes et corrections</h3>
        <p class="note">Les extraits viennent des paroles publiées sur LRCLIB. Une erreur ou un oubli ? Pendant le jeu ou dans « Voir les cartes » : ${ICON.flag} signale un extrait faux, ${ICON.music} ajoute une chanson trouvée qui manque, ${ICON.up} / ${ICON.down} note la carte. Envoie ensuite le rapport.</p>
        <p class="rate-count"><span class="bad">${ICON.flag}${plural(n.wrong, 'extrait')} à vérifier</span><span class="good">${ICON.music}${plural(n.add, 'chanson')} à ajouter</span><span class="bad">${ICON.down}${n.bad} à retirer</span><span class="good">${ICON.up}${plural(n.good, 'bonne carte')}</span></p>
        <label class="chk"><input type="checkbox" id="pref-skipbad" ${state.prefs.skipBad ? 'checked' : ''}> Ne plus tirer les cartes notées ${ICON.down}</label>
        <div class="row">
          <button type="button" class="btn go icon-label" id="report-send" ${n.any ? '' : 'disabled'}>Envoyer le rapport</button>
          <button type="button" class="btn ghost" id="report-copy" ${n.any ? '' : 'disabled'}>Copier</button>
          ${n.any ? '<button type="button" class="btn ghost" id="rated-see">Voir les cartes notées</button>' : ''}
        </div>
        ${n.any ? '<button type="button" class="link" id="report-clear">Effacer toutes les notes</button>' : ''}
      </section>
    </div>`;
    bindBack();
    const prefs = (key: keyof Prefs) => (e: Event) => {
      state.prefs[key] = (e.target as HTMLInputElement).checked;
      applyPrefs();
      save(PREFS_KEY, state.prefs);
      if (key === 'vibrate' && state.prefs.vibrate) buzz('tick');
    };
    view.querySelector('#pref-sound')!.addEventListener('change', prefs('sound'));
    view.querySelector('#pref-vibrate')!.addEventListener('change', prefs('vibrate'));
    bindGameOptions(d, persist);
    view.querySelector('#defaults-reset')!.addEventListener('click', () => {
      state.defaults = sanitizeSettings({ ...DEFAULT_SETTINGS, teams: d.teams, colors: d.colors });
      persist();
      rerender();
    });
    view.querySelector('#see-cards')!.addEventListener('click', () => { state.filter.set = ''; state.view = 'cards'; render(); });
    view.querySelector('#rated-see')?.addEventListener('click', () => { state.filter.set = 'noted'; state.view = 'cards'; render(); });
    view.querySelector('#report-send')?.addEventListener('click', () => { void shareReport(); });
    view.querySelector('#report-copy')?.addEventListener('click', () => { void copyReport(); });
    view.querySelector('#report-clear')?.addEventListener('click', confirmClearNotes);
    view.querySelector('#pref-skipbad')!.addEventListener('change', (e) => {
      state.prefs.skipBad = (e.target as HTMLInputElement).checked;
      save(PREFS_KEY, state.prefs);
    });
  }

  /** Petit message en bas de l'écran, qui s'efface tout seul. */
  function toast(text: string) {
    root.querySelector('.toast')?.remove();
    root.insertAdjacentHTML('beforeend', `<div class="toast" role="status">${esc(text)}</div>`);
    const el = root.querySelector<HTMLElement>('.toast')!;
    setTimeout(() => el.classList.add('out'), 2200);
    setTimeout(() => el.remove(), 2700);
  }

  /* ---------------- Notes des cartes ---------------- */

  /** 👍 / 👎 et « chanson manquante » sous une carte (fin de carte, bilan du tour, galerie). */
  function rateBar(id: string): string {
    const r = noteOf(id);
    const added = r?.add?.length ?? 0;
    return `<div class="rate" data-rate-id="${esc(id)}" role="group" aria-label="Noter cette carte">
      <button type="button" class="rate-btn up" data-rate="1" aria-pressed="${r?.v === 1}" aria-label="Bonne carte">${ICON.up}</button>
      <button type="button" class="rate-btn down" data-rate="-1" aria-pressed="${r?.v === -1}" aria-label="Carte à retirer">${ICON.down}</button>
      <button type="button" class="rate-btn add" data-suggest aria-label="Ajouter une chanson qui manque">${ICON.music}${added ? `<b>${added}</b>` : ''}</button>
      ${r?.v === -1 ? `<span class="rate-why">${esc(r.reason ?? 'À retirer')}</span>` : ''}
    </div>`;
  }

  /** Met à jour les notes d'une carte partout où elle est affichée. */
  function refreshRate(id: string) {
    view.querySelectorAll<HTMLElement>('.rate').forEach((el) => { if (el.dataset.rateId === id) el.outerHTML = rateBar(id); });
    const wrong = noteOf(id)?.wrong ?? [];
    view.querySelectorAll<HTMLElement>(`.song-card[data-card-id="${CSS.escape(id)}"] [data-flag]`).forEach((b) => {
      b.setAttribute('aria-pressed', String(wrong.includes(b.dataset.flag!)));
    });
  }

  // Un seul écouteur pour les notes (fin de carte, bilan, galerie).
  view.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const flag = t.closest<HTMLButtonElement>('[data-flag]');
    const flagCard = flag?.closest<HTMLElement>('[data-card-id]')?.dataset.cardId;
    if (flag && flagCard) {
      e.stopPropagation();
      toggleWrong(flagCard, flag.dataset.flag!);
      refreshRate(flagCard);
      buzz('tick');
      if (noteOf(flagCard)?.wrong?.includes(flag.dataset.flag!)) toast('Extrait signalé : il sera dans le rapport');
      return;
    }
    const btn = t.closest<HTMLButtonElement>('[data-rate], [data-suggest]');
    const id = btn?.closest<HTMLElement>('.rate')?.dataset.rateId;
    if (!btn || !id) return;
    e.stopPropagation();
    if (btn.hasAttribute('data-suggest')) { askSong(id); return; }
    const v = Number(btn.dataset.rate) as 1 | -1;
    const cur = noteOf(id)?.v;
    if (v === cur && v === 1) { updateNote(id, { v: undefined, reason: undefined, note: undefined }); refreshRate(id); return; } // second appui : on retire la note
    if (v === 1) { updateNote(id, { v: 1, reason: undefined, note: undefined }); refreshRate(id); buzz('tick'); return; }
    askWhy(id);
  });

  /** Carte à retirer : raison au choix, commentaire facultatif. */
  function askWhy(id: string) {
    if (root.querySelector('.modal')) return;
    const card = getCard(id);
    const prev = noteOf(id)?.v === -1 ? noteOf(id) : undefined;
    let reason: string = prev?.reason ?? REASONS[0];
    root.insertAdjacentHTML('beforeend', '<div class="modal why" role="dialog" aria-modal="true" aria-labelledby="mw"><div class="box"></div></div>');
    const modal = root.querySelector<HTMLElement>('.modal.why')!;
    const box = modal.querySelector<HTMLElement>('.box')!;
    const draw = (focus?: string) => {
      const note = box.querySelector<HTMLInputElement>('#mw-note')?.value ?? prev?.note ?? '';
      box.innerHTML = `<h2 id="mw">Carte à retirer ?</h2>
        <p class="why-card"><b>${esc(card.word)}</b> · ${plural(card.answers.length, 'chanson')}</p>
        <div class="chips wrap-chips" role="radiogroup" aria-label="Raison">${REASONS.map((r, i) => `<button type="button" class="chip" role="radio" data-why="${i}" aria-checked="${r === reason}" aria-pressed="${r === reason}">${r}</button>`).join('')}</div>
        <label class="why-note"><span>Commentaire (facultatif)</span><input type="text" id="mw-note" maxlength="120" autocomplete="off" value="${esc(note)}" placeholder="Ex. trop peu de chansons connues"></label>
        <p class="note">Une parole fausse ? Utilise plutôt ${ICON.flag} à côté de la chanson.</p>
        <div class="row center"><button type="button" class="btn ghost big" id="mw-no">Annuler</button><button type="button" class="btn go big" id="mw-ok">Enregistrer</button></div>
        ${prev ? '<button type="button" class="link" id="mw-clear">Retirer ma note</button>' : ''}`;
      const on = (sel: string, fn: (b: HTMLElement) => void) => box.querySelectorAll<HTMLElement>(sel).forEach((b) => b.addEventListener('click', () => fn(b)));
      on('[data-why]', (b) => { reason = REASONS[Number(b.dataset.why)]; draw(`[data-why="${b.dataset.why}"]`); });
      on('#mw-no', () => modal.remove());
      on('#mw-clear', () => { modal.remove(); updateNote(id, { v: undefined, reason: undefined, note: undefined }); refreshRate(id); });
      on('#mw-ok', () => {
        const clean = (box.querySelector<HTMLInputElement>('#mw-note')?.value ?? '').replace(/\s+/g, ' ').trim();
        updateNote(id, { v: -1, reason, note: clean || undefined });
        modal.remove();
        refreshRate(id);
        buzz('tick');
      });
      (box.querySelector<HTMLElement>(focus ?? '#mw-ok'))?.focus();
    };
    draw();
  }

  /** Chanson trouvée par les joueurs mais absente des propositions : on la note pour le rapport. */
  function askSong(id: string, then?: () => void) {
    if (root.querySelector('.modal')) return;
    const card = getCard(id);
    const added = noteOf(id)?.add ?? [];
    root.insertAdjacentHTML('beforeend', `<div class="modal why" role="dialog" aria-modal="true" aria-labelledby="ms"><form class="box" novalidate>
      <h2 id="ms">Chanson qui manque</h2>
      <p class="why-card">Une chanson avec « <b>${esc(card.word)}</b> » dans les paroles</p>
      ${added.length ? `<ul class="added">${added.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>` : ''}
      <label class="why-note"><span>Titre et artiste</span><input type="text" id="ms-title" maxlength="80" autocomplete="off" placeholder="Ex. Ne me quitte pas – Jacques Brel"></label>
      <label class="why-note"><span>Les paroles avec le mot (facultatif)</span><input type="text" id="ms-x" maxlength="80" autocomplete="off" placeholder="Quelques mots de la chanson"></label>
      <span class="field-err" id="ms-err" hidden>Indique au moins le titre.</span>
      <div class="row center"><button type="button" class="btn ghost big" id="ms-no">Fermer</button><button type="submit" class="btn go big">Ajouter</button></div>
    </form></div>`);
    const modal = root.querySelector<HTMLElement>('.modal.why')!;
    const title = modal.querySelector<HTMLInputElement>('#ms-title')!;
    modal.querySelector('#ms-no')!.addEventListener('click', () => modal.remove());
    modal.querySelector('form')!.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const clean = (v: string) => v.replace(/\s+/g, ' ').trim();
      const t = clean(title.value);
      const x = clean(modal.querySelector<HTMLInputElement>('#ms-x')!.value);
      if (t.length < 2) { modal.querySelector<HTMLElement>('#ms-err')!.hidden = false; title.focus(); return; }
      addSuggestion(id, x ? `${t} | « ${x} »` : t);
      modal.remove();
      refreshRate(id);
      buzz('tick');
      toast('Chanson notée : elle sera dans le rapport');
      then?.();
    });
    title.focus();
  }

  const reportText = () => buildReport(getNotes(), (id) => baseCard(id), { version: __APP_VERSION__, date: new Date() });

  /** Envoie le rapport : partage du téléphone (mail, messagerie…), sinon fichier téléchargé. */
  async function shareReport() {
    const text = reportText();
    const title = 'One Word in Song – notes de cartes';
    try {
      if (Capacitor.isNativePlatform()) {
        await Share.share({ title, text, dialogTitle: 'Envoyer le rapport' });
        return;
      }
      if (navigator.share) { await navigator.share({ title, text }); return; }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError' || /cancel/i.test(String((err as Error)?.message))) return; // partage annulé
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    a.download = `one-word-in-song-notes-${new Date().toISOString().slice(0, 10)}.txt`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function copyReport() {
    try {
      await navigator.clipboard.writeText(reportText());
      toast('Rapport copié : colle-le dans un message');
    } catch {
      toast('Copie impossible : utilise « Envoyer le rapport »');
    }
  }

  function confirmClearNotes() {
    if (root.querySelector('.modal')) return;
    root.insertAdjacentHTML('beforeend', `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="mc">
      <div class="box"><h2 id="mc">Effacer toutes les notes ?</h2><p>Pense à envoyer le rapport avant.</p>
      <div class="row center"><button class="btn ghost big" id="mc-no">Garder</button><button class="btn go big" id="mc-yes">Effacer</button></div></div></div>`);
    const modal = root.querySelector<HTMLElement>('.modal')!;
    modal.querySelector('#mc-no')!.addEventListener('click', () => modal.remove());
    modal.querySelector('#mc-yes')!.addEventListener('click', () => { modal.remove(); clearNotes(); rerender(); });
    modal.querySelector<HTMLElement>('#mc-no')!.focus();
  }

  /* ---------------- Multijoueur Wi-Fi ---------------- */

  const lanColor = (l: Lobby, i: number) => paletteColor(l.colors[i]);
  function myRole(g: Game): Role | null {
    const lan = state.lan;
    return lan?.lobby ? roleOf(lan.lobby, g, lan.me) : null;
  }

  /** Message dans une fenêtre (erreur réseau, fin de partie…). */
  function notice(title: string, text: string, then?: () => void) {
    root.querySelector('.modal.lan-wait')?.remove();
    root.insertAdjacentHTML('beforeend', `<div class="modal lan-note" role="alertdialog" aria-modal="true" aria-labelledby="ln">
      <div class="box"><h2 id="ln">${esc(title)}</h2><p>${esc(text)}</p>
      <div class="row center"><button class="btn go big" id="ln-ok">OK</button></div></div></div>`);
    const modal = root.querySelector<HTMLElement>('.modal.lan-note')!;
    modal.querySelector('#ln-ok')!.addEventListener('click', () => { modal.remove(); then?.(); });
    modal.querySelector<HTMLElement>('#ln-ok')!.focus();
  }

  const hostSnapshot = (): Snapshot => {
    const g = state.game;
    return {
      lobby: state.lan!.lobby!,
      game: g,
      ui: { awaitDraw: state.awaitDraw, remainingMs: g?.phase === 'card' ? countdown?.remaining ?? g.settings.seconds * 1000 : null, ...buzzUi() },
    };
  };

  function persistHosted() {
    const lan = state.lan;
    if (!lan?.host || !lan.lobby) return;
    saveHosted({ lobby: lan.lobby, game: state.game, awaitDraw: state.awaitDraw, seq: lan.host.seq, me: lan.me } satisfies HostedSave);
  }

  /** L'hôte ouvre (ou rouvre) sa partie sur le réseau. */
  async function openHost(lobby: Lobby, me: string, seq = 0) {
    const host: HostSession = new HostSession(getLan(), lobby, me, {
      onLobby: (l) => {
        if (state.lan?.host !== host) return;
        state.lan.lobby = l;
        persistHosted();
        // Verdict affiché, et celui qui devait relancer le chrono vient de partir : l'hôte relance.
        const g = state.game;
        if (g?.phase === 'card' && g.buzz && g.buzz.state !== 'answer' && !g.buzz.counting && bz.timer === null) armAutoCountdown(g, VERDICT_MS);
        if (!state.game && !state.joining) render();
      },
      onIntent: (from, a) => hostIntent(from, a),
      snapshot: hostSnapshot,
    });
    host.seq = seq;
    state.lan = { me, lobby, host, guest: null };
    try {
      await host.open();
    } catch {
      state.lan = null;
      render();
      notice('Impossible de créer la partie', 'Vérifie que le téléphone est connecté à un Wi-Fi (ou partage sa connexion), puis réessaie.');
      return;
    }
    render();
  }

  async function createLan(name: string) {
    const me = playerId();
    const lobby: Lobby = {
      gid: newId(), hostName: name, teams: state.lanSolo ? [] : [...state.settings.teams], colors: state.lanSolo ? [] : [...state.settings.colors],
      players: [{ id: me, name, team: null, seat: 0, online: true, host: true }], started: false, code: null,
      ...(state.lanSolo ? { solo: true } : {}),
    };
    await openHost(lobby, me);
  }

  /** Reprendre sa partie hébergée après une fermeture de l'app : les invités reviennent tout seuls. */
  async function resumeHosted() {
    const saved = loadHosted<HostedSave>();
    if (!saved) return;
    saved.lobby.players.forEach((p) => { p.online = p.id === saved.me; });
    await openHost(saved.lobby, saved.me, saved.seq);
    if (state.lan?.host && saved.game) {
      const g = saved.game;
      applySnapshot({ lobby: saved.lobby, game: g, ui: { awaitDraw: saved.awaitDraw, remainingMs: g.phase === 'card' ? g.settings.seconds * 1000 : null } });
    }
  }

  /** Buzzer : temps restants à transmettre (instantané, règles de l'hôte). */
  function buzzUi() {
    const g = state.game;
    const now = performance.now();
    const left = (t: number) => (t > now ? Math.round(t - now) : null);
    return {
      answerMs: g?.buzz?.state === 'answer' ? Math.max(0, Math.round(bz.answerEnd - now)) : null,
      lockMs: g?.lock ? left(bz.lockUntil) : null,
      resumeMs: left(bz.resumeAt),
    };
  }

  /** Chez l'hôte : action demandée par un joueur (ou par lui-même), acceptée si les règles le permettent. */
  function hostIntent(from: string, a: Action) {
    const lan = state.lan;
    if (!lan?.host || !lan.lobby || !allowed(a, from, lan.lobby, state.game, { awaitDraw: state.awaitDraw, remainingMs: null, ...buzzUi() })) return;
    // Buzzer : l'hôte dit qui a buzzé, et fige le chrono pour tout le monde au même temps restant.
    if (a.t === 'buzz') {
      const ms = Math.round(countdown?.remaining ?? state.game!.settings.seconds * 1000);
      if (ms < 250) return; // trop tard : le temps de la carte est écoulé (ou presque)
      a = { t: 'buzz', by: from, ms };
    }
    lan.host.dispatch(a);
    applyAction(a);
  }

  /** Diffuse une action venant de l'hôte lui-même (lancement, temps écoulé). */
  function hostBroadcast(a: Action) {
    const lan = state.lan;
    if (!lan?.host) return;
    lan.host.dispatch(a);
    applyAction(a);
  }

  /** Geste d'un joueur en multijoueur : l'hôte l'applique tout de suite, un invité le lui envoie. */
  function act(a: Action) {
    const lan = state.lan;
    if (lan?.host) hostIntent(lan.me, a);
    else lan?.guest?.act(a);
  }

  /** Rejoue une action diffusée par l'hôte : les mêmes fonctions (et animations) que sur un seul téléphone. */
  function applyAction(a: Action) {
    if (a.t === 'start') {
      stopTimer();
      if (outroTimer !== null) { clearTimeout(outroTimer); outroTimer = null; }
      borrowCards(a.game.custom);
      Object.assign(state, { game: a.game, awaitDraw: false, outro: null, dealing: false, passing: false, paused: false, arriving: false });
      root.querySelector('.modal:not(.lan-wait)')?.remove();
      render();
    } else if (a.t === 'end') {
      leaveLan();
    } else if (state.game) {
      const g = state.game;
      const quiet = myRole(g) === 'spectator' && a.t !== 'nextTeam';
      setMuted(bd.on ? bd.muted : quiet);
      setSilent(bd.on || quiet);
      const drawn = view.querySelector<HTMLElement>('#drawn');
      switch (a.t) {
        case 'draw': if (g.phase === 'ready' || g.phase === 'result') drawCard(g); break;
        case 'toggle': if (g.phase === 'card') { toggleSong(g, a.song, a.by); afterScoreChange(g, g.found.includes(a.song)); } break;
        case 'extra': if (g.phase === 'card') { addExtra(g, a.d, a.by); afterScoreChange(g, a.d > 0); } break;
        case 'finish': if (g.phase === 'card') finishCard(g, 'done', a.pass ? drawn : undefined); break;
        case 'timeout': if (g.phase === 'card') finishCard(g, 'timeout'); break;
        case 'countdown': if (startCountdown(g)) onCountdown(g); break;
        case 'resume': if (g.phase === 'card' && g.buzz && g.buzz.state !== 'answer') onResume(g); break;
        case 'buzz': if (a.by && startBuzz(g, a.by)) onBuzz(g, a.ms); break;
        case 'judge':
          if (g.phase === 'card' && g.buzz?.state === 'answer') {
            judgeBuzz(g, a.ok, { song: a.song, extra: a.extra, timeout: a.timeout });
            onJudge(g);
          }
          break;
        case 'next': if (drawn) swipeToNext(drawn); else { state.awaitDraw = true; render(); } break;
        case 'nextTeam':
          if (outroTimer !== null) { clearTimeout(outroTimer); outroTimer = null; }
          state.outro = null;
          leaveSummary(g);
          break;
        default: break;
      }
    }
    persistHosted();
  }

  /** Instantané reçu (arrivée ou retour en cours de partie) : on se cale sans animation. */
  function applySnapshot(snap: Snapshot) {
    const lan = state.lan;
    if (!lan) return;
    lan.lobby = snap.lobby;
    borrowCards(snap.game?.custom);
    stopTimer();
    if (outroTimer !== null) { clearTimeout(outroTimer); outroTimer = null; }
    document.querySelectorAll('.flying, .tossed').forEach((el) => el.remove());
    Object.assign(state, { game: snap.game, awaitDraw: snap.ui.awaitDraw, outro: null, dealing: false, passing: false, paused: false, arriving: false });
    const g = snap.game;
    if (g?.phase === 'card' && g.current) {
      const total = g.settings.seconds * 1000;
      const remaining = Math.max(0, Math.min(total, snap.ui.remainingMs ?? total));
      state.secondsLeft = Math.ceil(remaining / 1000);
      // Buzzer : réponse en cours, pénalité, décompte de reprise.
      const now = performance.now();
      if (g.buzz?.state === 'answer') armAnswer(g, snap.ui.answerMs ?? (g.settings.answerSeconds ?? 10) * 1000);
      if (g.lock && snap.ui.lockMs) bz.lockUntil = now + snap.ui.lockMs;
      if (g.buzz && g.buzz.state !== 'answer') {
        if (g.buzz.counting) scheduleResume(g, snap.ui.resumeMs ?? resumeMs(g), true); // décompte en cours (ou à refaire : partie reprise par l'hôte)
        else armAutoCountdown(g, VERDICT_MS); // verdict affiché : décompte automatique, ou bouton de celui qui tire
      }
      countdown = makeCountdown(g, remaining);
      render();
      if (!g.buzz && !bz.resumeAt) countdown.start();
    } else {
      render();
    }
  }

  /** Quitter le multijoueur (l'hôte arrête la partie pour tout le monde). */
  function leaveLan() {
    const lan = state.lan;
    borrowCards(); // les cartes de l'hôte ne servaient que pour sa partie
    stopDiscovery();
    state.lan = null;
    state.joining = false;
    if (lan?.host) { lan.host.close(); clearHosted(); }
    lan?.guest?.leave();
    root.querySelectorAll('.modal').forEach((m) => m.remove());
    setMuted(false);
    setSilent(false);
    quitGame();
    if (bd.on) boardRetry(); // le plateau attend la partie suivante
  }

  /** Côté invité : état de la connexion avec l'hôte. */
  function onGuestStatus(st: GuestStatus, reason?: string) {
    if (bd.on) { boardStatus(st, reason); return; }
    root.querySelector('.modal.lan-wait')?.remove();
    const hostName = state.lan?.lobby?.hostName ?? "l'hôte";
    if (st === 'lost') {
      root.insertAdjacentHTML('beforeend', `<div class="modal lan-wait" role="alertdialog" aria-modal="true" aria-labelledby="lw">
        <div class="box"><span class="spinner" aria-hidden="true"></span><h2 id="lw">Connexion perdue</h2>
        <p>On attend que ${esc(hostName)} revienne : la partie reprendra là où elle en était.</p>
        <div class="row center"><button class="btn ghost big" id="lw-quit">Quitter la partie</button></div></div></div>`);
      root.querySelector('#lw-quit')!.addEventListener('click', leaveLan);
    } else if (st === 'closed' || st === 'refused') {
      const was = state.lan;
      if (!was) return;
      if (state.joining) { joinError(reason ?? 'Impossible de rejoindre cette partie.'); state.lan = null; return; }
      notice(st === 'closed' ? 'Partie terminée' : 'Impossible de rejoindre', reason ?? '', leaveLan);
    }
  }

  /* Écran « Rejoindre » : parties trouvées sur le Wi-Fi, ou code à saisir. */
  let discovery: { stop: () => void; games: Map<string, FoundGame> } | null = null;
  function stopDiscovery() {
    discovery?.stop();
    discovery = null;
  }

  function joinError(text: string) {
    const el = view.querySelector<HTMLElement>('#join-err');
    if (el) el.textContent = text;
    view.querySelectorAll<HTMLButtonElement>('.join button').forEach((b) => { b.disabled = false; });
  }

  function renderJoin() {
    if (servedByHost()) { renderBrowserJoin(); return; }
    view.innerHTML = `${topbar('Rejoindre une partie', ICON.wifi)}<div class="setup join"><section class="panel">
      <p class="note">Sur le même Wi-Fi que le téléphone qui a créé la partie.</p>
      <div class="field"><span class="label">Parties trouvées</span><div class="found" id="found"></div></div>
      <div class="field"><span class="label">Ou avec le code de la partie</span>
        <div class="row"><input type="text" id="lan-code" inputmode="numeric" maxlength="5" autocomplete="off" placeholder="Code" aria-label="Code de la partie"><button type="button" class="btn go" id="code-go">Rejoindre</button></div></div>
      <p class="note err" id="join-err" role="alert"></p>
    </section></div>`;
    const list = view.querySelector<HTMLElement>('#found')!;
    const fill = () => {
      const games = [...(discovery?.games.values() ?? [])];
      list.innerHTML = games.length
        ? games.map((f) => `<button type="button" class="btn found-game" data-key="${esc(f.key)}">${esc(f.name)}</button>`).join('')
        : '<p class="searching"><span class="spinner" aria-hidden="true"></span>Recherche des parties…</p>';
      list.querySelectorAll<HTMLButtonElement>('[data-key]').forEach((b) => b.addEventListener('click', () => {
        const f = discovery?.games.get(b.dataset.key!);
        if (f) void joinLan(f.addr, f.gid);
      }));
    };
    if (!discovery) {
      const games = new Map<string, FoundGame>();
      const stop = getLan().discover((f) => {
        const known = games.has(f.key);
        games.set(f.key, f);
        if (!known && state.joining) fill();
      }, (key) => { if (games.delete(key) && state.joining) fill(); });
      discovery = { stop, games };
    }
    fill();
    view.querySelector('#code-go')!.addEventListener('click', async () => {
      const code = view.querySelector<HTMLInputElement>('#lan-code')!.value.trim();
      const addr = code ? await getLan().resolveCode(code) : null;
      if (!addr) { joinError('Code inconnu : vérifie-le auprès de celui qui a créé la partie.'); return; }
      void joinLan(addr);
    });
    bindBack();
  }

  /** Navigateur d'un joueur sans l'app : la partie est celle du téléphone qui a servi la page. */
  function renderBrowserJoin() {
    view.innerHTML = `${topbar('Rejoindre la partie', ICON.wifi)}<div class="setup join"><section class="panel">
      <p class="note">Tu joues depuis ton navigateur, sans l’app : garde cette page ouverte et ton téléphone sur le même Wi-Fi.</p>
      <label class="lan-name"><span>Ton prénom</span><input type="text" id="lan-name" maxlength="20" autocomplete="off" value="${esc(playerName())}" placeholder="Ex. Léa"></label>
      <button type="button" class="btn go big" id="browser-go">Rejoindre la partie</button>
      <p class="note err" id="join-err" role="alert"></p>
    </section></div>`;
    const input = view.querySelector<HTMLInputElement>('#lan-name')!;
    input.addEventListener('input', () => input.classList.remove('need'));
    const go = () => {
      const name = input.value.trim();
      if (!name) { input.focus(); input.classList.add('need'); return; }
      setPlayerName(name);
      void joinLan(hostAddr());
    };
    view.querySelector('#browser-go')!.addEventListener('click', go);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    bindBack();
  }

  /** Invitation à jouer depuis un navigateur : adresse du téléphone hôte et son QR code. */
  function browserInvite(url: string): string {
    const qr = renderSVG(url, { border: 2, whiteColor: '#ffffff', blackColor: '#0e0522' });
    return `<div class="invite">
      <div class="qr" role="img" aria-label="QR code de la partie">${qr}</div>
      <p class="note">Sans l’app ? Scanne ce code avec un téléphone sur le même Wi-Fi : on joue dans le navigateur.</p>
      <p class="note url">${esc(url)}</p>
    </div>`;
  }

  async function joinLan(addr: Addr, gid?: string) {
    if (state.lan) return;
    view.querySelectorAll<HTMLButtonElement>('.join button').forEach((b) => { b.disabled = true; });
    joinError('');
    const me = { id: playerId(), name: playerName() || 'Joueur' };
    const guest: GuestSession = new GuestSession(getLan(), me, {
      onLobby: (l) => {
        if (state.lan?.guest !== guest) return;
        state.lan.lobby = l;
        if (state.joining) { state.joining = false; stopDiscovery(); }
        if (!state.game) render();
      },
      onAction: (a) => { if (state.lan?.guest === guest) applyAction(a); },
      onSync: (snap) => {
        if (state.lan?.guest !== guest) return;
        if (state.joining) { state.joining = false; stopDiscovery(); }
        applySnapshot(snap);
      },
      onStatus: (st, reason) => { if (state.lan?.guest === guest) onGuestStatus(st, reason); },
    });
    state.lan = { me: me.id, lobby: null, host: null, guest };
    try {
      await guest.join(addr, gid);
    } catch {
      state.lan = null;
      joinError('Impossible de joindre cette partie. Vérifie que vous êtes sur le même Wi-Fi.');
    }
  }

  /** Salon : chacun choisit son équipe, l'hôte lance quand tout le monde est prêt. */
  function renderLobby() {
    const lan = state.lan!;
    const l = lan.lobby;
    if (!l) {
      view.innerHTML = '<div class="setup lobby"><section class="panel"><p class="searching"><span class="spinner" aria-hidden="true"></span>Connexion à la partie…</p></section></div>';
      return;
    }
    const isHost = Boolean(lan.host);
    const me = l.players.find((p) => p.id === lan.me);
    const waiting = l.players.filter((p) => p.team === null);
    const problem = startProblem(l);
    view.innerHTML = `${topbar(`Partie de ${l.hostName}`, ICON.wifi)}<div class="setup lobby"><section class="panel">
      <span class="badge">Partie Wi-Fi</span>
      ${isHost
        ? `<p class="note">Les autres joueurs ouvrent One Word in Song sur le même Wi-Fi, puis <b>Rejoindre une partie</b>.${l.code ? `<br>Code de la partie : <b class="code">${esc(l.code)}</b>` : ''}</p>${l.url ? browserInvite(l.url) : ''}${boardInvite(l)}`
        : l.solo
          ? '<p class="note">Chacun pour soi : à ton tour, tu tires une carte et tu dis le mot ; les autres cherchent les chansons.</p>'
          : '<p class="note">Choisis ton équipe. Celui qui tire voit la réponse ; son partenaire lit les mots à voix haute.</p>'}
      ${l.solo ? `<div class="lteam solo-list">
          <div class="lt-head"><b>Chacun pour soi</b><span>${l.players.filter((p) => p.online).length} / ${LIMITS.players.max} joueurs</span></div>
          <ul>${l.players.map((p) => `<li class="${p.online ? '' : 'off'}" style="${tint(paletteColor(TEAM_PALETTE[l.players.filter((x) => x.online).indexOf(p)]?.id))}"><i></i>${esc(p.name)}${p.id === lan.me ? ' <em>(toi)</em>' : ''}${p.host ? ' <em>· hôte</em>' : ''}${p.online ? '' : ' <em>· déconnecté</em>'}</li>`).join('')}</ul>
          <p class="note">On tire les cartes dans cet ordre.</p>
        </div>` : ''}
      <div class="lteams"${l.solo ? ' hidden' : ''}>${l.teams.map((t, i) => {
        const list = members(l, i);
        const mine = me?.team === i;
        return `<div class="lteam${mine ? ' mine' : ''}" style="${tint(lanColor(l, i))}">
          <div class="lt-head"><i></i><b>${esc(t)}</b><span>${plural(list.length, 'joueur')}</span></div>
          <ul>${list.length ? list.map((p) => `<li class="${p.online ? '' : 'off'}">${esc(p.name)}${p.id === lan.me ? ' <em>(toi)</em>' : ''}${p.host ? ' <em>· hôte</em>' : ''}${p.online ? '' : ' <em>· déconnecté</em>'}</li>`).join('') : '<li class="empty">Personne pour l’instant</li>'}</ul>
          ${mine ? '' : `<button type="button" class="btn ghost" data-team="${i}">Rejoindre ${esc(t)}</button>`}
        </div>`;
      }).join('')}</div>
      ${waiting.length && !l.solo ? `<p class="note">Sans équipe : ${waiting.map((p) => esc(p.name)).join(', ')}</p>` : ''}
      ${isHost
        ? (problem
          // Tant que tout le monde n'est pas prêt : bouton grisé, en attente, avec ce qui manque.
          ? `<button type="button" class="btn go big waiting" id="lan-start" disabled><span class="spinner" aria-hidden="true"></span>En attente des joueurs…</button><p class="note">${esc(problem)}</p>`
          : '<button type="button" class="btn go big" id="lan-start">Lancer la partie</button><p class="note ready">Tout le monde est prêt !</p>')
        : `<p class="note wait"><span class="spinner" aria-hidden="true"></span>${esc(l.hostName)} lancera la partie quand tout le monde sera prêt.</p>`}
      <button type="button" class="btn ghost" id="lan-leave">${isHost ? 'Annuler la partie' : 'Quitter'}</button>
    </section></div>`;
    view.querySelectorAll<HTMLButtonElement>('[data-team]').forEach((b) => b.addEventListener('click', () => {
      const team = Number(b.dataset.team);
      if (lan.host) lan.host.setMyTeam(team);
      else lan.guest?.setTeam(team);
    }));
    view.querySelector('#lan-start')?.addEventListener('click', startLan);
    view.querySelector('#lan-leave')!.addEventListener('click', leaveLan);
    bindBack();
  }

  /** L'hôte lance la partie (ou une revanche) : même paquet pour tout le monde. */
  function startLan() {
    const lan = state.lan;
    if (!lan?.host || !lan.lobby || startProblem(lan.lobby)) return;
    const l = lan.lobby;
    // Chacun pour soi : les « équipes » de la partie sont les joueurs connectés, dans leur ordre d'arrivée
    // (un joueur parti du salon n'a pas de tour : la partie l'attendrait).
    const seated = l.players.filter((p) => p.online);
    const settings = l.solo
      ? sanitizeSettings({ ...state.settings, solo: true, teams: seated.map((p) => p.name), colors: TEAM_PALETTE.slice(0, seated.length).map((c) => c.id) })
      : sanitizeSettings({ ...state.settings, teams: l.teams, colors: l.colors });
    const game = newGame(settings, true);
    if (l.solo) game.players = seated.map((p) => p.id);
    l.started = true;
    lan.host.changed();
    hostBroadcast({ t: 'start', game });
  }

  /* ---------------- Partie ---------------- */

  function scoreboard(g: Game) {
    return `<div class="scores${g.settings.teams.length > 4 ? ' many' : ''}">${g.settings.teams.map((t, i) => `
      <div class="sc${i === g.team && g.phase !== 'end' ? ' on' : ''}" style="${tint(teamColor(i))}">
        <span>${esc(t)}</span><b>${g.scores[i]}</b>
      </div>`).join('')}</div>`;
  }

  const ARROW = '<svg class="arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h15M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  /**
   * Bouton « suivant » : gris très foncé (aucune équipe ne l'a), texte blanc, flèche vers la droite.
   * Avec `team`, il prend la couleur de l'équipe qui joue ensuite : on voit à qui passer le téléphone.
   */
  const nextButton = (id: string, label: string, team?: TeamColor) =>
    `<button class="btn next big${team ? ' team' : ''}" id="${id}"${team ? ` style="${tint(team)}"` : ''}><span>${label}</span>${ARROW}</button>`;

  function outcomeTitle(p: Play): string {
    if (p.points >= 4) return 'Bravo !';
    if (p.points > 0) return p.outcome === 'timeout' ? 'Temps écoulé' : 'Carte terminée';
    return p.outcome === 'timeout' ? 'Temps écoulé' : 'Aucune chanson';
  }

  /** Chacun pour soi : qui gagne combien sur une carte (« Léa +2 · Tom +1 »). */
  const gainsText = (p: Play, g: Game) => (p.gains ?? []).flatMap((n, i) => (n > 0 ? [`${esc(g.settings.teams[i])} +${n}`] : [])).join(' · ');

  function outcomeText(p: Play, g: Game): string {
    const team = esc(g.settings.teams[g.team]);
    const songs = p.found.length + p.extra;
    if (p.gains) {
      return songs
        ? `${plural(songs, 'chanson')} : ${gainsText(p, g)}.`
        : `Personne n’a trouvé : ${plural(NOBODY_POINT, 'point')} pour ${team}.`;
    }
    if (!p.points) return 'Pas de point sur cette carte. Voici les chansons qu’il fallait trouver.';
    return `${plural(songs, 'chanson')} : ${plural(p.points, 'point')} pour ${team}.`;
  }

  /** Cartes du tour : le mot, les chansons trouvées, les points. */
  function turnLog(g: Game, rate = true): string {
    return `<ul class="log">${g.turn.map((p) => {
      const c = getCard(p.cardId);
      const who = (i: number | undefined) => (p.by && i !== undefined ? ` (${g.settings.teams[i]})` : '');
      const titles = p.found.map((id, k) => { const t = c.answers.find((a) => a.song === id)?.title; return t ? t + who(p.by?.[k]) : ''; }).filter(Boolean);
      if (p.extra) titles.push(`${p.extra} hors liste${p.extraBy ? ` (${p.extraBy.map((i) => g.settings.teams[i]).join(', ')})` : ''}`);
      const pts = p.gains ? p.gains.reduce((a, b) => a + b, 0) : p.points;
      const tag = p.gains ? (pts ? gainsText(p, g) : '0 pt') : pts ? `+${pts} pt${pts > 1 ? 's' : ''}` : '0 pt';
      return `<li class="${pts ? 'found' : 'none'}" data-card="${esc(p.cardId)}"><span><b>${esc(c.word)}</b><small>${titles.length ? esc(titles.join(' · ')) : 'Aucune chanson trouvée'}</small></span><em>${tag}</em>${rate ? rateBar(p.cardId) : ''}</li>`;
    }).join('')}</ul>`;
  }

  /** Classement complet, du premier au dernier. */
  function ranking(g: Game): string {
    const order = g.settings.teams.map((_, i) => i).sort((a, b) => g.scores[b] - g.scores[a]);
    return `<ol class="ranking">${order.map((i) => `<li style="${tint(teamColor(i))}"><i></i><span>${esc(g.settings.teams[i])}</span><b>${plural(g.scores[i], 'pt')}</b></li>`).join('')}</ol>`;
  }

  /** Menu de partie : scores détaillés, reprendre, quitter. Met le minuteur en pause. */
  function openMenu() {
    const g = state.game;
    if (!g || root.querySelector('.modal')) return;
    pause();
    const left = g.deck.length;
    root.insertAdjacentHTML('beforeend', `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="mm">
      <div class="box"><h2 id="mm">${state.lan ? 'Partie Wi-Fi' : g.phase === 'card' ? 'Partie en pause' : 'Partie en cours'}</h2>
      <p>Tour ${g.round} · ${plural(left, 'carte')} dans le paquet</p>
      ${ranking(g)}
      ${state.lan?.lobby ? `<ul class="lan-players">${state.lan.lobby.players.map((p) => `<li class="${p.online ? '' : 'off'}" style="${p.team === null ? '' : tint(teamColor(p.team))}"><i></i>${esc(p.name)}${p.online ? '' : ' · déconnecté'}</li>`).join('')}</ul>` : ''}
      <div class="row center"><button class="btn ghost big" id="m-quit">Quitter la partie</button><button class="btn go big" id="m-stay">${state.lan ? 'Fermer' : 'Reprendre'}</button></div></div></div>`);
    const modal = root.querySelector<HTMLElement>('.modal')!;
    modal.querySelector('#m-stay')!.addEventListener('click', () => { modal.remove(); resume(); });
    modal.querySelector('#m-quit')!.addEventListener('click', () => { modal.remove(); confirmQuit(); });
    modal.querySelector<HTMLElement>('#m-stay')!.focus();
  }

  function drawCard(g: Game) {
    // Position de la carte du dessus avant de redessiner : l'animation part de là.
    // Plateau : la carte part de la place du joueur qui la tire.
    const fromRect = view.querySelector(bd.on ? '.b-seat.drawer' : '[data-deck-top]')?.getBoundingClientRect() ?? null;
    const scrollBefore = window.scrollY;
    const id = startCard(g);
    state.awaitDraw = false;
    state.passing = false;
    pile.markSeen(id);
    state.secondsLeft = g.settings.seconds;
    state.arriving = Boolean(fromRect) && !reducedMotion();
    render();
    const timer = makeCountdown(g, g.settings.seconds * 1000);
    countdown = timer;
    cardSound(state.arriving ? 0.3 : 0.12);
    const target = view.querySelector<HTMLElement>('#drawn');
    if (fromRect) fromRect.y += scrollBefore - window.scrollY;
    // Spectateur (multijoueur) : pas de carte à animer, mais le temps part en même temps que chez les autres.
    const wait = !fromRect && state.lan && !reducedMotion() ? 950 : 0;
    void animateDraw(fromRect, target, teamColor(g.team))
      .then(() => new Promise((r) => window.setTimeout(r, wait)))
      .then(() => {
        state.arriving = false;
        view.querySelector('#drawn')?.classList.remove('arriving'); // l'écran a pu être redessiné (pause)
        // Le temps ne part qu'une fois la carte posée (sauf si elle a déjà été jouée ou la partie quittée).
        // Buzzer : quelqu'un a pu buzzer pendant l'animation ; le chrono attend alors la décision.
        if (countdown === timer && g.current === id && !state.paused && !g.buzz && !bz.resumeAt) timer.start();
      });
  }

  /* ---------------- Buzzer (multijoueur) ---------------- */

  const playerNameOf = (id: string) => state.lan?.lobby?.players.find((p) => p.id === id)?.name ?? '?';

  /** Temps de réponse : affiché partout ; seul l'hôte décide qu'il est écoulé. */
  function armAnswer(g: Game, ms: number) {
    bz.answerEnd = performance.now() + ms;
    if (bz.timer !== null) clearTimeout(bz.timer);
    bz.timer = null;
    const b = g.buzz;
    if (!state.lan?.host || !b) return;
    bz.timer = window.setTimeout(() => {
      bz.timer = null;
      if (state.game === g && g.buzz === b && b.state === 'answer') hostBroadcast({ t: 'judge', ok: false, timeout: true });
    }, ms);
  }

  /** Quelqu'un a buzzé : le chrono de la carte s'arrête (au même temps restant partout), il a la parole. */
  function onBuzz(g: Game, ms?: number) {
    countdown?.pause();
    if (typeof ms === 'number') countdown?.setRemaining(ms);
    if (countdown) state.secondsLeft = Math.ceil(countdown.remaining / 1000);
    bz.resumeAt = 0;
    root.querySelector('.modal.pick')?.remove(); // celui qui tire choisissait un joueur : la réponse passe avant
    armAnswer(g, (g.settings.answerSeconds ?? 10) * 1000);
    // Le son du buzzer, seulement sur le téléphone de celui qui a buzzé ; les autres le voient à l'écran.
    if (g.buzz?.by === state.lan?.me) { buzzerSound(); buzz('success'); } else if (bd.on) buzzerSound(); else buzz('tick');
    render();
  }

  /** Décision de celui qui tire (ou temps de réponse écoulé) : tout le monde la voit. */
  function onJudge(g: Game) {
    if (bz.timer !== null) clearTimeout(bz.timer);
    bz.timer = null;
    bz.answerEnd = 0;
    // Le verdict sonne sur le téléphone de celui qui a répondu : validation, ou son d'erreur.
    if (g.buzz?.by === state.lan?.me || bd.on) { // et sur le plateau, pour toute la salle
      if (g.buzz?.state === 'ok') { successSound(); buzz('success'); } else { wrongSound(); buzz('warning'); }
    } else buzz('tick');
    // Tout le monde lit le verdict. Puis le décompte de reprise : tout seul (l'hôte le lance pour tous),
    // ou quand celui qui tire appuie sur « Relancer le chrono ».
    armAutoCountdown(g, VERDICT_MS);
    render();
  }

  const resumeMs = (g: Game) => (g.settings.resumeSeconds ?? 3) * 1000;

  /** Décompte automatique : l'hôte le lance pour tout le monde après la lecture du verdict. */
  function armAutoCountdown(g: Game, ms: number) {
    const b = g.buzz;
    const lobby = state.lan?.lobby;
    // Le tireur relance lui-même… sauf s'il n'est plus connecté : l'hôte relance alors pour tous.
    const drawerAway = lobby ? drawerOfGame(lobby, g)?.online === false : false;
    if (!state.lan?.host || !b || (g.settings.autoResume === false && !drawerAway)) return;
    if (bz.timer !== null) clearTimeout(bz.timer);
    bz.timer = window.setTimeout(() => {
      bz.timer = null;
      if (state.game === g && g.buzz === b && b.state !== 'answer' && !b.counting) hostBroadcast({ t: 'countdown' });
    }, ms);
  }

  /** Le décompte de reprise démarre au même moment sur tous les téléphones (action diffusée par l'hôte). */
  function onCountdown(g: Game, ms = resumeMs(g)) {
    if (bz.timer !== null) clearTimeout(bz.timer);
    bz.timer = null;
    scheduleResume(g, ms);
    bz.shown = '';
    render();
  }

  /** Top de la reprise (diffusé par l'hôte à la fin du décompte) : le chrono repart partout. */
  function onResume(g: Game) {
    endBuzz(g);
    bz.resumeAt = 0;
    bz.shown = '';
    beep(990, 0.3);
    buzz('tick');
    render();
    countdown?.start();
  }

  /** Le chrono reprendra dans `ms` (décompte au milieu de tous les écrans). */
  function scheduleResume(g: Game, ms: number, keepLock = false) {
    bz.resumeAt = performance.now() + ms;
    // Celui qui s'est trompé attend encore un peu, à compter de la reprise (sauf si un autre buzze avant).
    if (g.lock && !(keepLock && bz.lockUntil)) bz.lockUntil = bz.resumeAt + LOCK_MS;
  }

  /** Horloges du buzzer à l'écran (temps de réponse, décompte de reprise, pénalité). */
  function buzzTick() {
    const g = state.game;
    const now = performance.now();
    if (!g || g.phase !== 'card') { syncBuzzTick(); return; }
    const set = (sel: string, n: number) => {
      const el = view.querySelector<HTMLElement>(sel);
      if (el && el.textContent !== String(n)) el.textContent = String(n);
    };
    if (bz.resumeAt) {
      if (now >= bz.resumeAt) {
        // L'hôte donne le top de la reprise à tous, dans l'ordre des actions (les autres l'attendent).
        if (state.lan?.host && g.buzz && g.buzz.state !== 'answer') hostBroadcast({ t: 'resume' });
        else if (bz.shown !== 'r0') { bz.shown = 'r0'; const el = view.querySelector('#resume-n'); if (el) el.textContent = 'GO'; } // le top de l'hôte arrive
        return;
      }
      const n = Math.ceil((bz.resumeAt - now) / 1000);
      if (bz.shown !== `r${n}`) {
        bz.shown = `r${n}`;
        beep(660, 0.1);
        buzz('tick');
        const el = view.querySelector<HTMLElement>('#resume-n');
        if (el) { el.textContent = String(n); el.style.animation = 'none'; void el.offsetWidth; el.style.animation = ''; }
      }
    }
    if (g.buzz?.state === 'answer') {
      const n = Math.max(0, Math.ceil((bz.answerEnd - now) / 1000));
      if (bz.shown !== `a${n}`) {
        bz.shown = `a${n}`;
        if (n <= 3 && n > 0) beep(880, 0.06);
        view.querySelectorAll('.bz-clock').forEach((el) => el.classList.toggle('low', n <= 3));
      }
      view.querySelectorAll<HTMLElement>('.bz-clock').forEach((el) => { el.textContent = String(n); });
    }
    if (bz.lockUntil) {
      if (now >= bz.lockUntil) { bz.lockUntil = 0; render(); return; }
      set('#lock-n', Math.ceil((bz.lockUntil - now) / 1000));
    }
  }

  /** L'horloge du buzzer ne tourne que s'il y a quelque chose à compter. */
  function syncBuzzTick() {
    const g = state.game;
    const need = Boolean(g && g.phase === 'card' && (g.buzz?.state === 'answer' || bz.resumeAt || bz.lockUntil));
    if (need && bz.tick === null) bz.tick = window.setInterval(buzzTick, 100);
    if (!need && bz.tick !== null) { clearInterval(bz.tick); bz.tick = null; }
  }

  /** Bandeau vu par tous : qui a buzzé, puis la décision. */
  function buzzHead(g: Game): string {
    const b = g.buzz;
    if (!b) return '';
    const who = `<b>${esc(playerNameOf(b.by))}</b>`;
    if (b.state === 'answer') {
      const n = Math.max(0, Math.ceil((bz.answerEnd - performance.now()) / 1000));
      return `<p class="bz-head answer" role="status">${BOLT}<span>${who} a buzzé&nbsp;!</span><span class="bz-clock${n <= 3 ? ' low' : ''}" aria-hidden="true">${n}</span></p>`;
    }
    if (b.state === 'ok') {
      const title = b.song ? getCard(g.current!).answers.find((x) => x.song === b.song)?.title : '';
      const what = title ? ` · « ${esc(title)} »` : b.extra ? ' · hors liste' : '';
      return `<p class="bz-head ok" role="status"><span>✓ Bonne réponse de ${who}</span>${b.points ? `<span class="bz-pts">+${b.points}</span>` : ''}<small>${what}</small></p>`;
    }
    return `<p class="bz-head wrong" role="status"><span>${b.timeout ? `⏱ Trop tard pour ${who}` : `✗ Mauvaise réponse de ${who}`}</span></p>`;
  }

  /** Le buzzer de ceux qui cherchent, avec son état (libre, pris, pénalité, reprise). */
  function buzzerButton(g: Game): string {
    const me = state.lan!.me;
    const b = g.buzz;
    const now = performance.now();
    let label = 'BUZZ';
    let sub = 'Une chanson&nbsp;? Buzze&nbsp;!';
    let cls = '';
    let off = false;
    if (b?.state === 'answer') {
      off = true;
      if (b.by === me) { cls = 'mine'; label = 'À toi&nbsp;!'; sub = 'Chante ta réponse'; } else { cls = 'taken'; label = esc(playerNameOf(b.by)); sub = 'répond…'; }
    } else if (b) {
      off = true;
      cls = 'wait';
      label = b.counting ? 'Prêts&nbsp;?' : b.by === me ? (b.state === 'ok' ? 'Bravo&nbsp;!' : 'Raté&nbsp;!') : 'Pause';
      sub = b.by === me && b.state === 'wrong'
        ? `Tu pourras rebuzzer ${LOCK_MS / 1000} s après la reprise`
        : b.counting ? 'Le chrono reprend'
          : g.settings.autoResume === false ? `${esc(drawerOfGame(state.lan!.lobby!, g)?.name ?? '')} va relancer le chrono` : 'Le chrono reprend dans un instant';
    } else if (bz.resumeAt > now) {
      off = true; cls = 'wait'; label = 'Prêts&nbsp;?'; sub = 'Le chrono reprend';
    } else if (g.lock === me && bz.lockUntil > now) {
      off = true; cls = 'locked'; label = `<span id="lock-n">${Math.ceil((bz.lockUntil - now) / 1000)}</span>&nbsp;s`; sub = 'Pénalité : patiente';
    }
    if (label.replace(/&nbsp;|<[^>]+>/g, ' ').length > 7) cls += ' long';
    return `<button type="button" class="buzzer ${cls}" id="buzzer"${off ? ' disabled' : ''}><b>${label}</b><small>${sub}</small></button>`;
  }

  /**
   * Minuteur d'une carte (`remainingMs` : moins que le temps complet quand on rejoint en cours de carte).
   * Temps écoulé : seul l'hôte le décide en multijoueur, puis le diffuse.
   */
  function makeCountdown(g: Game, remainingMs: number): Countdown {
    return new Countdown(
      remainingMs,
      (remaining, secs, changed) => {
        const bar = view.querySelector<HTMLElement>('[data-bar]');
        if (bar) bar.style.transform = `scaleX(${remaining / (g.settings.seconds * 1000)})`;
        if (!changed) return;
        state.secondsLeft = secs;
        const t = view.querySelector<HTMLElement>('#time');
        if (t) {
          t.textContent = `${secs} s`;
          t.classList.toggle('low', secs <= 5);
        }
        if (secs <= 5 && secs > 0) { beep(660, 0.08); buzz('tick'); }
      },
      () => {
        if (!state.lan) finishCard(g, 'timeout');
        else if (state.lan.host && state.game === g && g.phase === 'card') hostBroadcast({ t: 'timeout' });
      },
    );
  }

  /**
   * Tirage au doigt : la carte du dessus suit le doigt vers le haut. Assez haut (ou lancée d'un geste vif),
   * elle part ; sinon elle revient sur le paquet. Entrée ou Espace la tirent aussi (clavier, lecteur d'écran).
   */
  function setupSwipe(g: Game) {
    const card = view.querySelector<HTMLElement>('.layer.top.swipe');
    if (!card) return;
    const deck = card.closest<HTMLElement>('.deck')!;
    let start: { x: number; y: number; t: number; id: number } | null = null;
    let last = { y: 0, t: 0 };
    let velocity = 0;
    let done = false;
    const go = () => {
      if (done) return;
      done = true;
      deck.classList.add('drawing');
      buzz('tick');
      if (state.lan) act({ t: 'draw' }); // la carte reste levée le temps que l'hôte confirme
      else drawCard(g);
    };
    const back = () => {
      card.style.transition = 'transform .32s cubic-bezier(.3,1.4,.5,1)';
      card.style.transform = '';
      deck.classList.remove('dragging');
    };
    card.addEventListener('pointerdown', (e) => {
      if (done || start || deck.closest('.game')?.classList.contains('dealing') || (e.pointerType === 'mouse' && e.button !== 0)) return;
      start = { x: e.clientX, y: e.clientY, t: e.timeStamp, id: e.pointerId };
      last = { y: e.clientY, t: e.timeStamp };
      velocity = 0;
      card.setPointerCapture(e.pointerId);
      card.style.transition = 'none';
    });
    card.addEventListener('pointermove', (e) => {
      if (!start || e.pointerId !== start.id) return;
      // Vers le haut librement ; vers le bas, à peine (effet élastique). Un peu de jeu sur les côtés.
      const rawY = e.clientY - start.y;
      const dy = rawY < 0 ? rawY : rawY * 0.15;
      const dx = (e.clientX - start.x) * 0.5;
      if (e.timeStamp > last.t) velocity = (e.clientY - last.y) / (e.timeStamp - last.t);
      last = { y: e.clientY, t: e.timeStamp };
      if (Math.abs(rawY) > 4) deck.classList.add('dragging');
      card.style.transform = `translate(${dx}px, ${dy}px) rotate(${dx * 0.04}deg) scale(${1 + Math.min(0.05, -dy / 4000)})`;
      // Assez haut sur l'écran : la carte part toute seule.
      if (card.getBoundingClientRect().top < window.innerHeight * 0.06 || dy < -window.innerHeight * 0.32) {
        start = null;
        go();
      }
    });
    const release = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      const dy = e.clientY - start.y;
      start = null;
      if (e.type === 'pointerup' && (dy < -110 || (dy < -30 && velocity < -0.6))) go();
      else back();
    };
    card.addEventListener('pointerup', release);
    card.addEventListener('pointercancel', release);
    card.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      go();
    });
  }

  /** La carte part vers le haut, se retourne et se pose, un peu de travers, à sa place. */
  function animateDraw(from: DOMRect | null, target: HTMLElement | null, color: TeamColor): Promise<void> {
    if (!from || !target || !state.arriving || typeof Element.prototype.animate !== 'function') return Promise.resolve();
    if (bd.on) return boardArrive(from, target, color);
    const to = target.getBoundingClientRect();
    const fly = document.createElement('div');
    fly.className = 'flying';
    Object.assign(fly.style, { left: `${to.left}px`, top: `${to.top}px`, width: `${to.width}px`, height: `${to.height}px` });
    fly.innerHTML = `<div class="flip"><div class="face front">${target.innerHTML}</div><div class="face back">${renderBack(color)}</div></div>`;
    document.body.append(fly);
    const sx = from.width / to.width;
    const sy = from.height / to.height;
    const dx = from.left - to.left;
    const dy = from.top - to.top;
    // Point haut : la carte dépasse un peu du haut de l'écran.
    const upY = -to.top - to.height * 0.3;
    const duration = 950;
    const move = fly.animate([
      { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, offset: 0, easing: 'cubic-bezier(.2,.7,.4,1)' },
      { transform: `translate(${dx * 0.3}px, ${Math.min(dy, upY)}px) scale(${sx * 1.05}, ${sy * 1.05}) rotate(-5deg)`, offset: 0.34, easing: 'cubic-bezier(.4,0,.3,1)' },
      { transform: `translate(0, -6px) scale(1.035) rotate(${PLACED_TILT - 0.6}deg)`, offset: 0.84, easing: 'ease-out' },
      { transform: `rotate(${PLACED_TILT}deg)`, offset: 1 },
    ], { duration, fill: 'forwards' });
    fly.querySelector<HTMLElement>('.flip')!.animate([
      { transform: 'rotateY(180deg)', offset: 0 },
      { transform: 'rotateY(180deg)', offset: 0.3 },
      { transform: 'rotateY(0deg)', offset: 0.8 },
      { transform: 'rotateY(0deg)', offset: 1 },
    ], { duration, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' });
    return move.finished.catch(() => undefined).then(() => fly.remove());
  }

  /**
   * Carte jouée : on la fait glisser vers la gauche pour passer à la suivante. Il faut l'emmener assez
   * loin ; lâchée avant, elle revient à sa place. Un simple toucher (drapeau) reste un toucher.
   */
  function setupNextSwipe(g: Game, mode: 'next' | 'play' | 'outro') {
    const el = view.querySelector<HTMLElement>('#drawn');
    if (!el) return;
    const canGo = () => state.game === g && (
      mode === 'next' ? g.phase === 'result' && !state.awaitDraw
        : mode === 'play' ? g.phase === 'card' && !root.querySelector('.modal') && g.buzz?.state !== 'answer'
          : g.phase === 'summary' && state.outro === 'outcome');
    const go = () => {
      if (mode === 'outro') { clearTable(g); return; }
      if (mode === 'play') {
        if (!state.lan) { finishCard(g, 'done', el); return; }
        state.passing = true;
        act({ t: 'finish', pass: true });
        return;
      }
      if (state.lan) {
        // Multijoueur : la carte reste là où on l'a lâchée jusqu'à la confirmation de l'hôte.
        state.passing = true;
        act({ t: 'next' });
        return;
      }
      swipeToNext(el);
    };
    let start: { x: number; y: number; id: number } | null = null;
    let dragging = false;
    let moved = false;
    let dx = 0;
    let dy = 0;
    const threshold = () => Math.max(80, el.getBoundingClientRect().width * 0.28);
    const place = () => {
      el.style.transform = `translate(${dx}px, ${dy}px) rotate(${dx * 0.03}deg)`;
      el.classList.toggle('will-pass', -dx >= threshold());
    };
    const back = () => {
      el.style.transition = 'transform .35s cubic-bezier(.3,1.5,.5,1)';
      el.style.transform = '';
      el.classList.remove('dragging', 'will-pass');
      view.querySelector('.game')?.classList.remove('swiping');
    };
    el.addEventListener('pointerdown', (e) => {
      if (start || state.paused || state.passing || state.arriving || !canGo() || (e.pointerType === 'mouse' && e.button !== 0)) return;
      start = { x: e.clientX, y: e.clientY, id: e.pointerId };
      dragging = false;
      moved = false;
    });
    el.addEventListener('pointermove', (e) => {
      if (!start || e.pointerId !== start.id) return;
      const rx = e.clientX - start.x;
      const ry = e.clientY - start.y;
      if (!dragging) {
        // On ne prend la main que pour un vrai geste horizontal : un toucher reste un clic.
        if (Math.abs(rx) < 10 || Math.abs(rx) < Math.abs(ry)) return;
        dragging = true;
        moved = true;
        el.setPointerCapture(e.pointerId);
        el.style.transition = 'none';
        el.classList.add('dragging');
        view.querySelector('.game')?.classList.add('swiping');
      }
      // Vers la gauche librement ; vers la droite, à peine (élastique).
      dx = rx < 0 ? rx : rx * 0.2;
      dy = ry * 0.15;
      place();
    });
    const release = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      start = null;
      if (!dragging) return;
      dragging = false;
      if (e.type === 'pointerup' && -dx >= threshold() && canGo() && !state.paused) go();
      else back();
      dx = 0;
      dy = 0;
    };
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
    // Après un glissement, le relâché ne doit pas compter comme un toucher (drapeau).
    el.addEventListener('click', (e) => {
      if (!moved) return;
      moved = false;
      e.stopPropagation();
      e.preventDefault();
    }, true);
  }

  /** Carte jouée glissée à gauche : elle sort de l'écran et on retrouve le paquet à tirer. */
  function swipeToNext(el: HTMLElement) {
    if (bd.on) { // plateau : la carte se retourne et part sur la défausse
      const from = el.getBoundingClientRect();
      const html = el.innerHTML;
      state.awaitDraw = true;
      render();
      if (state.game) boardDiscard(from, html, teamColor(state.game.team));
      return;
    }
    const table = el.closest<HTMLElement>('.table');
    const t = table?.getBoundingClientRect();
    const from = getComputedStyle(el).transform;
    el.classList.remove('dragging', 'will-pass');
    el.style.transition = 'none';
    el.style.transform = '';
    state.awaitDraw = true;
    render();
    tossSound();
    if (!t || reducedMotion() || typeof Element.prototype.animate !== 'function') return;
    const fly = document.createElement('div');
    fly.className = 'tossed';
    Object.assign(fly.style, { left: `${t.left}px`, top: `${t.top}px`, width: `${t.width}px` });
    fly.append(el);
    document.body.append(fly);
    const start = from === 'none' ? 'translate(0,0)' : from;
    const off = offscreenX(new DOMRect(t.left, t.top, t.width, el.offsetHeight), -1);
    fly.animate([
      { transform: start },
      { transform: `translate(${off}px, 60px) rotate(-90deg)` },
    ], { duration: 460, easing: 'cubic-bezier(.5,0,.75,.4)', fill: 'forwards' }).finished
      .catch(() => undefined).then(() => fly.remove());
  }

  /** Points en cours sur la carte, tels qu'affichés pendant la recherche. */
  const liveText = (g: Game) => {
    const songs = g.found.length + g.extra;
    return songs ? `${plural(songs, 'chanson')} · <b>${plural(livePoints(g), 'pt')}</b>` : 'Aucune chanson pour l’instant';
  };

  /** Une chanson validée (ou retirée) : on met la carte à jour sans tout redessiner (le minuteur tourne). */
  function afterScoreChange(g: Game, added: boolean) {
    const names = finders(g, g.found, g.foundBy);
    view.querySelectorAll<HTMLButtonElement>('#drawn [data-song]').forEach((b) => {
      const ok = g.found.includes(b.dataset.song!);
      b.classList.toggle('ok', ok);
      b.setAttribute('aria-pressed', String(ok));
      if (!names) return;
      b.querySelector('.by')?.remove();
      const who = names[b.dataset.song!];
      if (who) b.querySelector('.t')?.insertAdjacentHTML('beforeend', ` <em class="by">${esc(who)}</em>`);
    });
    const live = view.querySelector<HTMLElement>('#live');
    if (live) {
      live.innerHTML = liveText(g);
      live.classList.remove('pop');
      void live.offsetWidth; // relance l'animation
      if (added) live.classList.add('pop');
    }
    const undo = view.querySelector<HTMLButtonElement>('#extra-undo');
    if (undo) undo.hidden = g.extra === 0;
    const n = view.querySelector<HTMLElement>('#extra-n');
    if (n) n.textContent = g.extra ? `(${g.extra})` : '';
    if (added) { successSound(); buzz('success'); } else buzz('tick');
  }

  /**
   * Fin d'une carte (terminée par le joueur qui tire, ou temps écoulé). On montre toutes les chansons ;
   * à la fin du tour, chacun passe au bilan quand il a fini de les lire.
   */
  function finishCard(g: Game, outcome: Outcome, passed?: HTMLElement | null) {
    stopTimer();
    document.querySelectorAll('.flying').forEach((el) => el.remove()); // carte jouée avant la fin de l'animation
    root.querySelector('.modal.pick')?.remove();
    state.paused = false;
    state.passing = false;
    state.arriving = false;
    resolveCard(g, outcome);
    const last = g.turn[g.turn.length - 1];
    if (last.points > 0) { successSound(); buzz('success'); } else if (passed === undefined) { oohSound(); buzz('warning'); }
    if (g.phase === 'summary') state.outro = 'outcome';
    // Carte glissée à gauche pendant la recherche : directement la carte suivante, ou le bilan à la fin du tour.
    if (passed !== undefined) {
      if (g.phase === 'result') {
        if (passed) swipeToNext(passed);
        else { state.awaitDraw = true; render(); }
        return;
      }
      render();
      clearTable(g);
      return;
    }
    render();
  }

  /**
   * Débarrasse la table avant le bilan : la carte jouée puis les cartes du paquet partent une par une
   * vers la gauche, vite ; ensuite le bilan arrive par le haut et le bouton par le bas.
   */
  /**
   * Décalage horizontal qui place une carte entièrement hors de l'écran, à gauche (side = -1) ou à
   * droite (side = 1), une fois tournée d'un quart de tour : elle occupe alors sa hauteur en largeur.
   */
  const offscreenX = (r: DOMRect, side: -1 | 1) => {
    const center = r.left + r.width / 2;
    const half = Math.max(r.width, r.height) / 2 + 40;
    return side < 0 ? -(center + half) : window.innerWidth - center + half;
  };

  /** Durée et écart des cartes qui partent ou arrivent en série : rapide, quel que soit leur nombre. */
  const FLIGHT = 380;
  const staggerFor = (n: number) => Math.max(28, Math.min(110, 950 / Math.max(1, n - 1)));

  /**
   * « équipe suivante » : le bilan repart vers le haut et le bouton vers le bas (l'inverse de leur
   * arrivée), puis le paquet de l'équipe suivante arrive par la droite.
   */
  function leaveSummary(g: Game) {
    const parts = [...view.querySelectorAll<HTMLElement>('.gstatus, .arena > *')];
    const button = view.querySelector<HTMLButtonElement>('#next');
    const go = () => {
      if (state.game !== g || g.phase !== 'summary') return;
      nextTeam(g);
      state.dealing = (g.phase as string) === 'ready'; // nextTeam a changé la phase
      render();
    };
    if (button) button.disabled = true;
    if (reducedMotion() || typeof Element.prototype.animate !== 'function') { go(); return; }
    const ease = 'cubic-bezier(.5,0,.75,.2)';
    // Le bilan s'efface en remontant, avant d'atteindre la barre des scores.
    parts.forEach((el) => el.animate([
      { transform: 'none', opacity: 1 },
      { transform: 'translateY(-12vh)', opacity: 0, offset: 0.55 },
      { transform: 'translateY(-70vh)', opacity: 0 },
    ], { duration: 380, easing: ease, fill: 'forwards' }));
    button?.animate([{ transform: 'none', opacity: 1 }, { transform: 'translateY(140%)', opacity: 0 }], { duration: 300, easing: ease, fill: 'forwards' });
    window.setTimeout(go, 400);
  }

  /** Le paquet se forme : les cartes arrivent de la droite une par une, de la plus basse à celle du dessus. */
  function dealDeck(g: Game) {
    state.dealing = false; // une seule fois, même si l'écran est redessiné
    const game = view.querySelector<HTMLElement>('.game');
    const deck = view.querySelector<HTMLElement>('.table .deck');
    const done = () => game?.classList.remove('dealing');
    const layers = deck ? [...deck.querySelectorAll<HTMLElement>('.layer')] : []; // du dessous vers le dessus
    if (!game || !deck || layers.length === 0 || reducedMotion() || typeof Element.prototype.animate !== 'function') { done(); return; }
    // Autant de cartes que dans le paquet : celles que le dessin ne montre pas arrivent dessous.
    const extras: HTMLElement[] = [];
    for (let k = layers.length; k < g.deck.length; k++) {
      const extra = layers[0].cloneNode(true) as HTMLElement;
      extra.classList.remove('top', 'swipe');
      extra.removeAttribute('data-deck-top');
      layers[0].before(extra);
      extras.push(extra);
    }
    const cards = [...extras, ...layers];
    const stagger = staggerFor(cards.length);
    riffleSound(cards.length, stagger / 1000, FLIGHT / 1000);
    cards.forEach((el, i) => {
      const r = el.getBoundingClientRect();
      const end = getComputedStyle(el).transform;
      const base = end === 'none' ? '' : end;
      el.animate([
        { transform: `${base} translate(${offscreenX(r, 1)}px, 50px) rotate(90deg)` },
        { transform: base || 'none' },
      ], { duration: FLIGHT, delay: i * stagger, easing: 'cubic-bezier(.2,.6,.35,1)', fill: 'backwards' });
    });
    window.setTimeout(() => {
      extras.forEach((el) => el.remove());
      done();
    }, (cards.length - 1) * stagger + FLIGHT + 40);
  }

  function clearTable(g: Game) {
    if (outroTimer !== null) { clearTimeout(outroTimer); outroTimer = null; }
    if (state.game !== g || g.phase !== 'summary' || state.outro !== 'outcome') return;
    const showSummary = () => {
      if (state.game !== g || state.outro !== 'clearing') return;
      state.outro = 'enter';
      render();
      state.outro = null; // l'animation d'arrivée ne se joue qu'une fois
    };
    state.outro = 'clearing';
    if (bd.on) { // plateau : la dernière carte part sur la défausse, et le bilan s'affiche
      const el = view.querySelector<HTMLElement>('#drawn');
      const from = el?.getBoundingClientRect();
      const html = el?.innerHTML ?? '';
      showSummary();
      if (from) boardDiscard(from, html, teamColor(g.team));
      return;
    }
    const game = view.querySelector<HTMLElement>('.game');
    const played = view.querySelector<HTMLElement>('#drawn');
    const layers = [...view.querySelectorAll<HTMLElement>('.table .deck .layer')].reverse(); // du dessus vers le dessous
    const cards = [...(played ? [played] : []), ...layers];
    if (!game || cards.length === 0 || reducedMotion() || typeof Element.prototype.animate !== 'function') {
      showSummary();
      return;
    }
    game.classList.add('clearing');
    // Autant de cartes qui partent qu'il en reste dans le paquet : le dessin n'en montre que
    // quelques couches, on ajoute dessous les cartes manquantes (invisibles tant qu'elles ne bougent pas).
    const deepest = layers[layers.length - 1];
    for (let k = layers.length; k < g.deck.length && deepest; k++) {
      const extra = deepest.cloneNode(true) as HTMLElement;
      deepest.before(extra); // avant dans le DOM = dessous à l'écran
      cards.push(extra);
    }
    const DURATION = FLIGHT;
    const STAGGER = staggerFor(cards.length);
    riffleSound(cards.length, STAGGER / 1000, DURATION / 1000);
    cards.forEach((el, i) => {
      window.setTimeout(() => {
        if (state.outro !== 'clearing') return;
        const r = el.getBoundingClientRect();
        const from = getComputedStyle(el).transform;
        const base = from === 'none' ? '' : from;
        el.animate([
          { transform: base || 'none' },
          { transform: `${base} translate(${offscreenX(r, -1)}px, 50px) rotate(-90deg)` },
        ], { duration: DURATION, easing: 'cubic-bezier(.5,0,.8,.5)', fill: 'forwards' });
      }, i * STAGGER);
    });
    window.setTimeout(showSummary, (cards.length - 1) * STAGGER + DURATION + 60);
  }

  /** Fin de tour : temps laissé pour lire les chansons de la dernière carte avant que la table se vide. */
  const OUTRO_MS = 5000;
  function autoClear(g: Game) {
    outroTimer = null;
    if (state.game !== g || state.outro !== 'outcome') return;
    // Une fenêtre ouverte (menu, note) : on attend qu'elle se ferme.
    if (root.querySelector('.modal') || view.querySelector('#drawn.dragging')) { outroTimer = window.setTimeout(() => autoClear(g), 1000); return; }
    clearTable(g);
  }

  /** Chacun pour soi : nom du joueur qui a trouvé chaque chanson validée. */
  function finders(g: Game, found: readonly string[], by?: readonly number[]): Record<string, string> | undefined {
    if (!by) return undefined;
    return Object.fromEntries(found.flatMap((song, k) => (by[k] === undefined ? [] : [[song, g.settings.teams[by[k]]]])));
  }

  /**
   * Chacun pour soi : celui qui tire choisit le joueur qui a trouvé la chanson. Avec un seul autre
   * joueur, pas de question.
   */
  function pickFinder(g: Game, title: string, then: (by: number) => void) {
    const others = g.settings.teams.map((_, i) => i).filter((i) => i !== g.team);
    if (others.length === 1) { then(others[0]); return; }
    root.querySelector('.modal.pick')?.remove();
    root.insertAdjacentHTML('beforeend', `<div class="modal pick" role="dialog" aria-modal="true" aria-labelledby="mp">
      <div class="box"><h2 id="mp">${esc(title)}</h2>
        <div class="pickers">${others.map((i) => `<button type="button" class="btn pick-p" data-by="${i}" style="${tint(teamColor(i))}"><i></i><span>${esc(g.settings.teams[i])}</span><b>${g.scores[i]}</b></button>`).join('')}</div>
        <button type="button" class="btn ghost" id="mp-no">Annuler</button></div></div>`);
    const modal = root.querySelector<HTMLElement>('.modal.pick')!;
    modal.querySelector('#mp-no')!.addEventListener('click', () => modal.remove());
    modal.querySelectorAll<HTMLButtonElement>('[data-by]').forEach((b) => b.addEventListener('click', () => {
      modal.remove();
      if (state.game === g && g.phase === 'card') then(Number(b.dataset.by));
    }));
    modal.querySelector<HTMLElement>('[data-by]')?.focus();
  }

  /** Fin de partie : les cartes où des chansons hors liste ont été trouvées, pour les ajouter au jeu. */
  function offListBox(g: Game): string {
    const list = g.offList ?? [];
    if (!list.length) return '';
    return `<section class="offlist"><h3>Chansons hors liste</h3>
      <p class="note">Ces mots ont eu des chansons qui n’étaient pas proposées. Ajoute-les pour enrichir le jeu.</p>
      <ul>${list.map((o) => {
        const added = noteOf(o.cardId)?.add?.length ?? 0;
        return `<li><span><b>${esc(getCard(o.cardId).word)}</b><small>${plural(o.n, 'chanson')} hors liste${added ? ` · ${added} ajoutée${added > 1 ? 's' : ''}` : ''}</small></span>
          <button type="button" class="btn ghost" data-offlist="${esc(o.cardId)}">${added ? 'Encore' : 'Ajouter'}</button></li>`;
      }).join('')}</ul></section>`;
  }

  /** Icône du menu de partie (trois traits). */
  const MENU_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';

  /**
   * Écran de partie : tout tient dans la hauteur de l'écran, sans défiler.
   * Barre du haut (scores + menu), ligne d'état, la carte (taille adaptée à la place), boutons en bas.
   */
  function renderGame(g: Game) {
    const s = g.settings;
    const team = esc(s.teams[g.team]);
    const color = teamColor(g.team);
    const cardOf = s.perTurn > 1 ? `Carte ${Math.min(g.turn.length + 1, s.perTurn)}/${s.perTurn} · ` : '';
    const where = `${cardOf}Tour ${g.round}`;
    const last = g.turn[g.turn.length - 1];
    // Multijoueur : celui qui tire voit les chansons ; tous les autres, le mot et le temps.
    const lan = state.lan?.lobby ? state.lan : null;
    const role = myRole(g);
    const drawer = !role || role === 'drawer';
    const drawerName = lan ? esc(drawerOfGame(lan.lobby!, g)?.name ?? '') : '';
    const solo = Boolean(s.solo);
    const watch = (inner: string) => `<div class="watch" style="${tint(color)}"><p class="watch-team">${team}</p>${inner}</div>`;
    const table = (inner = '') => `<div class="table">${renderDeck(g.deck.length, color)}${inner}</div>`;
    /** Carte jouée, toutes ses chansons visibles (celles trouvées cochées). */
    const shown = (p: Play) => table(`<div id="drawn" class="placed">${renderCard(getCard(p.cardId), color, { mode: 'reveal', found: p.found, flags: true, flagged: noteOf(p.cardId)?.wrong, by: finders(g, p.found, p.by) })}</div>`);
    const swipeDeck = `<div class="table">${renderDeck(g.deck.length, color, { swipe: true })}</div>`;
    // Après « Carte suivante », on retrouve le paquet à tirer (le tirage se fait toujours en glissant).
    const toDraw = g.phase === 'ready' || (g.phase === 'result' && state.awaitDraw);
    const timeEl = (left: number) => `<p class="time${left <= 5 ? ' low' : ''}${g.buzz ? ' frozen' : ''}" id="time" aria-live="off">${left} s</p>`;
    // Buzzer (multijoueur) : bandeau pour tous, buzzer pour ceux qui cherchent, décompte avant la reprise.
    const bzOn = Boolean(lan && s.buzzer && g.phase === 'card' && g.current);
    const head = bzOn ? buzzHead(g) : '';
    const answering = bzOn && g.buzz?.state === 'answer';
    const resuming = bzOn && Boolean(g.buzz?.counting) && bz.resumeAt > 0;

    let status = '';
    let arena = '';
    let actions = '';
    if (g.phase === 'end') {
      const top = leaders(g);
      status = `<h2>${top.length > 1 ? 'Égalité !' : `${esc(s.teams[top[0]])} gagne !`}</h2><p>${plural(g.scores[top[0]], 'point')}. Toutes les cartes ont été jouées.</p>`;
      const off = !lan || lan.host ? offListBox(g) : '';
      arena = off ? `<div class="end-box">${ranking(g)}${off}</div>` : ranking(g);
      actions = !lan
        ? '<button class="btn ghost big" id="quit">Réglages</button><button class="btn go big" id="again">Rejouer</button>'
        : lan.host
          ? '<button class="btn ghost big" id="quit">Terminer</button><button class="btn go big" id="again">Rejouer</button>'
          : `<button class="btn ghost big" id="quit">Quitter</button>`;
      if (lan && !lan.host) status += `<p>${esc(lan.lobby!.hostName)} peut relancer une partie.</p>`;
    } else if (toDraw && !drawer) {
      status = solo
        ? `<h2>${team} tire la carte</h2><p>${where}</p>`
        : `<h2>${role === 'partner' ? `${team}, à vous` : `${team} joue`}</h2><p>${drawerName} tire la carte · ${where}</p>`;
      arena = role === 'partner' ? table() : watch(`<p class="time" id="time">${s.seconds} s</p><p class="watch-note">${drawerName} va tirer une carte</p>`);
      actions = role === 'partner' ? '<p class="swipe-text">Préparez-vous à chanter&nbsp;!</p>' : '';
    } else if (toDraw) {
      status = solo
        ? `<h2>À toi de tirer&nbsp;!</h2><p>Dis le mot à voix haute · ${where}</p>`
        : `<h2>${team}, à vous</h2><p>${role === 'drawer' ? 'Tu tires les cartes · ' : ''}${where}</p>`;
      arena = swipeDeck;
      actions = '<p class="swipe-text">Glisse la carte vers le haut pour la tirer</p>';
    } else if (g.phase === 'card' && g.current && !drawer) {
      // Coéquipiers et autres équipes : le mot seul, le temps et les points en cours.
      const left = state.secondsLeft;
      status = `${timeEl(left)}${head || `<p>${team} · ${where}</p>`}`;
      arena = table(`<div id="drawn" class="placed${state.arriving ? ' arriving' : ''}">${renderCard(getCard(g.current), color, { mode: 'word', timerBar: true })}</div>`);
      actions = bzOn && role === 'partner'
        ? `<p class="live" id="live" aria-live="polite">${liveText(g)}</p>${buzzerButton(g)}`
        : `<p class="live" id="live" aria-live="polite">${liveText(g)}</p><p class="swipe-text">${role === 'partner' ? `Chantez&nbsp;! ${drawerName} valide les chansons` : `${drawerName} valide les chansons de ${team}`}</p>`;
    } else if (g.phase === 'card' && g.current) {
      // Celui qui tire : le mot et les chansons proposées ; il coche celles qui sont trouvées.
      const left = state.secondsLeft;
      status = `${timeEl(left)}${head || `<p>${state.paused ? 'En pause' : `${team} · ${where}`}</p>`}`;
      arena = table(`<div id="drawn" class="placed${state.arriving ? ' arriving' : ''}">${renderCard(getCard(g.current), color, { mode: 'play', timerBar: true, found: g.found, by: finders(g, g.found, g.foundBy) })}</div>`);
      const bzName = g.buzz ? esc(playerNameOf(g.buzz.by)) : '';
      actions = state.paused
        ? '<button class="btn go big" id="resume">Reprendre</button>'
        : answering
          // Quelqu'un a buzzé : on touche la chanson qu'il chante, sinon hors liste ou refusé.
          ? `<p class="bz-hint">Touche la chanson chantée par <b>${bzName}</b>, ou&nbsp;:</p>
            <div class="play-bar bz-bar">
              <button class="btn bad big" id="bz-no">✗ Refuser</button>
              <button class="btn ok big" id="bz-extra">✓ Hors liste</button>
            </div>`
          : bzOn && g.buzz
            ? `<p class="live" id="live" aria-live="polite">${liveText(g)}</p>
              ${g.buzz?.counting ? '<p class="swipe-text">Le chrono reprend…</p>'
                : s.autoResume === false ? `<button class="btn go big bz-go" id="bz-go">${ICON.play}Relancer le chrono</button>`
                  : '<p class="swipe-text">Le compte à rebours va démarrer</p>'}`
            : `<p class="live" id="live" aria-live="polite">${liveText(g)}</p>
          <div class="play-bar">
            <button class="btn ghost extra-undo" id="extra-undo" aria-label="Retirer une chanson hors liste"${g.extra ? '' : ' hidden'}>−1</button>
            <button class="btn ghost big" id="extra">+1 hors liste <span id="extra-n">${g.extra ? `(${g.extra})` : ''}</span></button>
            <button class="btn ok big" id="finish">Terminer</button>
          </div>`;
    } else if (g.phase === 'result') {
      status = `<h2>${outcomeTitle(last)}</h2><p>${outcomeText(last, g)}</p>`;
      arena = shown(last);
      actions = drawer
        ? `<p class="pass-hint next-hint" aria-hidden="true">${NEXT_ARROW}<span>glisse la carte à gauche<br>pour la carte suivante</span></p>${rateBar(last.cardId)}`
        : `<p class="swipe-text">${drawerName} passe à la carte suivante</p>${rateBar(last.cardId)}`;
    } else if (state.outro === 'outcome' || state.outro === 'clearing') {
      // Fin du tour, premier temps : les chansons de la dernière carte, le temps de les lire. La table se
      // débarrasse toute seule après quelques secondes, ou tout de suite si on glisse la carte à gauche.
      status = `<h2>${outcomeTitle(last)}</h2><p>${outcomeText(last, g)}</p>`;
      arena = shown(last);
      actions = state.outro === 'outcome'
        ? `<p class="pass-hint next-hint" aria-hidden="true">${NEXT_ARROW}<span>glisse la carte à gauche<br>pour le bilan</span></p>${rateBar(last.cardId)}
          <div class="outro-bar" style="--outro:${OUTRO_MS}ms" aria-hidden="true"><i></i></div>`
        : '';
    } else {
      // Fin du tour de l'équipe : le bilan.
      const pts = g.turn.reduce((n, p) => n + (p.gains ? p.gains.reduce((x, y) => x + y, 0) : p.points), 0);
      // Chacun pour soi : qui a gagné combien pendant ce tour.
      const won = solo ? g.settings.teams.flatMap((name, i) => {
        const n = g.turn.reduce((x, p) => x + (p.gains?.[i] ?? 0), 0);
        return n ? [`${esc(name)} +${n}`] : [];
      }).join(' · ') : '';
      const empty = g.deck.length === 0;
      const nextName = esc(s.teams[(g.team + 1) % s.teams.length]);
      const after = empty ? 'Le paquet est vide : la partie est finie.' : `Ensuite : <b>${nextName}</b>.`;
      // Écran de bilan : bien signalé, pour ne pas le confondre avec la carte en cours.
      status = `<span class="badge">${solo ? `Carte de ${team}` : `Bilan du tour · ${team}`}</span>
        <h2>${won || plural(pts, 'point')}</h2>
        <p>${after}</p>`;
      arena = turnLog(g);
      const nextIdx = nextTeamIndex(g);
      // Multijoueur : seule l'équipe suivante lance son tour.
      const theirs = !lan || (solo ? g.players?.[nextIdx] === lan.me : lan.lobby!.players.find((p) => p.id === lan.me)?.team === nextIdx);
      actions = empty
        ? nextButton('next', 'voir le classement')
        : theirs
          ? nextButton('next', solo ? 'À toi de tirer&nbsp;!' : `À l'équipe ${esc(teamColor(nextIdx).team.toLowerCase())} de jouer&nbsp;!`, teamColor(nextIdx))
          : `<p class="swipe-text">${nextName} ${solo ? 'va tirer la carte' : 'lance son tour'}…</p>`;
    }

    const bzCls = bzOn && g.buzz ? ` bz-${g.buzz.state}` : '';
    view.innerHTML = `<div class="game ph-${toDraw ? 'ready' : g.phase}${state.outro === 'enter' ? ' enter' : ''}${toDraw && state.dealing ? ' dealing' : ''}${bzCls}" style="${tint(color)}">
      <header class="gbar">${scoreboard(g)}<button class="icon-btn" id="menu" aria-label="Menu de la partie">${MENU_ICON}</button></header>
      <div class="gstatus">${status}</div>
      <div class="arena">${arena}</div>
      <div class="gact">${actions}</div>
      ${resuming ? `<div class="resume-count" role="status"><span>Le chrono reprend dans</span><b id="resume-n">${Math.max(1, Math.ceil((bz.resumeAt - performance.now()) / 1000))}</b></div>` : ''}
    </div>`;
    // La barre de temps reprend là où en est le chrono (redessinée pendant qu'il est arrêté : buzzer, pause).
    const bar = view.querySelector<HTMLElement>('[data-bar]');
    if (bar && countdown && countdown.remaining > 0) bar.style.transform = `scaleX(${countdown.remaining / (s.seconds * 1000)})`;
    syncBuzzTick();
    const on = (id: string, fn: () => void) => view.querySelector(`#${id}`)?.addEventListener('click', fn);
    if (view.querySelector('.layer.top.swipe')) setupSwipe(g);
    if (toDraw && state.dealing) dealDeck(g);
    on('menu', openMenu);
    // Celui qui tire valide les chansons trouvées (un second appui annule).
    view.querySelectorAll<HTMLButtonElement>('#drawn [data-song]').forEach((b) => b.addEventListener('click', () => {
      if (g.phase !== 'card' || state.paused) return;
      const song = b.dataset.song!;
      // Buzzer : la chanson touchée est la bonne réponse de celui qui a buzzé.
      if (state.lan && g.buzz?.state === 'answer') {
        if (!g.found.includes(song)) act({ t: 'judge', ok: true, song });
        return;
      }
      if (state.lan && solo && !g.found.includes(song)) {
        const title = getCard(g.current!).answers.find((a) => a.song === song)?.title ?? '';
        pickFinder(g, `Qui a trouvé « ${title} » ?`, (by) => act({ t: 'toggle', song, by }));
        return;
      }
      if (state.lan) { act({ t: 'toggle', song }); return; }
      toggleSong(g, song);
      afterScoreChange(g, g.found.includes(song));
    }));
    const extra = (d: 1 | -1) => {
      if (g.phase !== 'card' || state.paused) return;
      if (state.lan && solo && d > 0) { pickFinder(g, 'Qui a trouvé cette chanson hors liste ?', (by) => act({ t: 'extra', d, by })); return; }
      if (state.lan) { act({ t: 'extra', d }); return; }
      addExtra(g, d);
      afterScoreChange(g, d > 0);
    };
    on('extra', () => extra(1));
    const once = (id: string, a: Action) => on(id, () => {
      view.querySelectorAll<HTMLButtonElement>('.bz-bar button, #bz-go').forEach((x) => { x.disabled = true; }); // en attendant l'hôte
      act(a);
    });
    once('bz-no', { t: 'judge', ok: false });
    once('bz-extra', { t: 'judge', ok: true, extra: true });
    once('bz-go', { t: 'countdown' });
    on('buzzer', () => {
      const btn = view.querySelector<HTMLButtonElement>('#buzzer')!;
      if (btn.disabled) return;
      btn.disabled = true;
      btn.classList.add('pressed');
      buzz('tick');
      act({ t: 'buzz' });
      // Refusé par l'hôte (un autre a buzzé au même instant, chrono pas encore reparti) : le bouton revient.
      window.setTimeout(() => { if (state.game === g && !g.buzz && view.querySelector('#buzzer.pressed')) render(); }, 1500);
    });
    on('extra-undo', () => extra(-1));
    on('finish', () => {
      if (g.phase !== 'card') return;
      if (!state.lan) { finishCard(g, 'done'); return; }
      view.querySelector<HTMLButtonElement>('#finish')!.disabled = true; // en attendant l'hôte
      act({ t: 'finish' });
    });
    if (g.phase === 'result' && !state.awaitDraw && drawer) setupNextSwipe(g, 'next');
    // Pendant la recherche, celui qui tire peut passer la carte en la glissant à gauche.
    if (g.phase === 'card' && g.current && drawer && !state.paused) setupNextSwipe(g, 'play');
    if (state.outro === 'outcome') {
      setupNextSwipe(g, 'outro');
      if (outroTimer === null) outroTimer = window.setTimeout(() => autoClear(g), OUTRO_MS);
    }
    on('next', () => {
      if (!state.lan) { leaveSummary(g); return; }
      view.querySelector<HTMLButtonElement>('#next')!.disabled = true;
      act({ t: 'nextTeam' });
    });
    view.querySelectorAll<HTMLButtonElement>('[data-offlist]').forEach((b) => b.addEventListener('click', () => askSong(b.dataset.offlist!, render)));
    on('again', () => {
      if (state.lan) { startLan(); return; }
      state.game = newGame(state.settings); state.awaitDraw = false; state.outro = null; state.dealing = false; render();
    });
    on('quit', () => (state.lan ? confirmQuit() : quitGame()));
    on('resume', resume);
  }

  /* ---------------- Plateau (écran commun) ---------------- */

  /** Le plateau cherche la partie : celle du téléphone qui a servi la page, ou (test) celle d'un autre onglet. */
  function boardConnect() {
    if (bd.retry !== null) { clearTimeout(bd.retry); bd.retry = null; }
    if (state.lan || bd.stopFind) return;
    if (servedByHost()) { void boardJoin(hostAddr()); return; }
    let found = false;
    bd.stopFind = getLan().discover((f) => {
      if (found) return;
      found = true;
      bd.stopFind?.();
      bd.stopFind = null;
      void boardJoin(f.addr, f.gid);
    }, () => undefined);
  }

  function boardRetry() {
    if (bd.retry === null) bd.retry = window.setTimeout(() => { bd.retry = null; boardConnect(); }, 3000);
  }

  async function boardJoin(addr: Addr, gid?: string) {
    if (state.lan) return;
    const guest: GuestSession = new GuestSession(getLan(), { id: bd.id, name: 'Plateau' }, {
      onLobby: (l) => {
        if (state.lan?.guest !== guest) return;
        state.lan.lobby = l;
        bd.reason = '';
        if (!state.game) render();
      },
      onAction: (a) => { if (state.lan?.guest === guest) applyAction(a); },
      onSync: (snap) => { if (state.lan?.guest === guest) { bd.reason = ''; applySnapshot(snap); } },
      onStatus: (st, reason) => { if (state.lan?.guest === guest) boardStatus(st, reason); },
    }, undefined, 'board');
    state.lan = { me: bd.id, lobby: null, host: null, guest };
    try {
      await guest.join(addr, gid);
    } catch {
      if (state.lan?.guest === guest) state.lan = null;
      boardRetry();
    }
  }

  /** Connexion du plateau : bandeau si l'hôte ne répond plus ; partie finie → on attend la suivante. */
  function boardStatus(st: GuestStatus, reason?: string) {
    root.querySelector('.board-lost')?.remove();
    if (st === 'lost') {
      root.insertAdjacentHTML('beforeend', '<p class="board-lost" role="status"><span class="spinner" aria-hidden="true"></span>Connexion perdue : on attend le téléphone de l’hôte…</p>');
    } else if (st === 'closed' || st === 'refused') {
      bd.reason = reason ?? '';
      leaveLan(); // relance la recherche
    }
  }

  /** Lien (ou QR code) pour ouvrir le plateau, dans le salon de l'hôte : facultatif. */
  function boardInvite(l: Lobby): string {
    const n = l.boards ?? 0;
    const url = l.url ? `${l.url}?board` : null;
    return `<details class="board-box"${n ? ' open' : ''}>
      <summary>${ICON.tv}<span><b>Écran commun</b> <small>TV, tablette · facultatif</small></span>${n ? `<em class="ok">${n > 1 ? `${n} écrans connectés` : 'Connecté'}</em>` : ''}</summary>
      ${url
        ? `<div class="invite"><div class="qr" role="img" aria-label="QR code du plateau">${renderSVG(url, { border: 2, whiteColor: '#ffffff', blackColor: '#0e0522' })}</div>
          <p class="note">Le plateau montre la carte, le chrono, les buzz et les scores à tout le monde. Ouvre cette adresse dans le navigateur de la TV ou d’une tablette, sur le même Wi-Fi.</p>
          <p class="note url">${esc(url)}</p></div>`
        : '<p class="note">Le plateau montre la carte, le chrono, les buzz et les scores à tout le monde. <a href="?board" target="_blank" rel="noopener">Ouvrir le plateau dans un onglet</a></p>'}
    </details>`;
  }

  /**
   * Places autour du tapis (angles en radians, 0 = à droite, sens des aiguilles d'une montre) et, pour
   * chaque défausse, l'angle devant lequel elle est posée.
   * - En équipes : chaque équipe a son côté de la table (la première à gauche, la deuxième à droite…),
   *   ses joueurs côte à côte, et sa défausse devant eux.
   * - Chacun pour soi : tout le monde en cercle dans l'ordre du tirage, une défausse commune à gauche.
   */
  function boardLayout(l: Lobby, g: Game | null) {
    type Seat = { p: Lobby['players'][number]; angle: number; k: number | null };
    const seats: Seat[] = [];
    const piles: { team: number; angle: number }[] = [];
    if (g?.players || l.solo) {
      // k : l'indice du joueur dans la partie (son score, sa couleur), même s'il manque quelqu'un au salon.
      const list = g?.players
        ? g.players.flatMap((id, k) => l.players.filter((p) => p.id === id).map((p) => ({ p, k })))
        : l.players.filter((p) => p.online).map((p, k) => ({ p, k }));
      list.forEach(({ p, k }, i) => seats.push({ p, angle: Math.PI / 2 + (2 * Math.PI * i) / list.length, k }));
      if (g) piles.push({ team: -1, angle: Math.PI });
    } else {
      const teams = l.teams.length;
      const arc = (2 * Math.PI) / teams;
      for (let t = 0; t < teams; t++) {
        const center = Math.PI + arc * t; // l'équipe 1 à gauche, la 2 à droite (ou en triangle, en carré…)
        const list = members(l, t);
        const span = Math.min(arc * 0.45, 0.32 * Math.PI); // coéquipiers serrés autour de leur défausse
        list.forEach((p, j) => seats.push({ p, angle: center + (list.length > 1 ? span * (j / (list.length - 1) - 0.5) : 0), k: t }));
        if (g) piles.push({ team: t, angle: center });
      }
      // Pas encore d'équipe (salon) : en bas, entre les équipes.
      const free = l.players.filter((p) => p.team === null);
      free.forEach((p, j) => seats.push({ p, angle: Math.PI / 2 + (free.length > 1 ? 0.5 * (j / (free.length - 1) - 0.5) : 0), k: null }));
    }
    return { seats, piles };
  }

  const at = (angle: number, r: number) => `left:${(50 + 50 * r * Math.cos(angle)).toFixed(2)}%;top:${(50 + 50 * r * Math.sin(angle)).toFixed(2)}%`;

  function boardSeats(l: Lobby, g: Game | null, seats: ReturnType<typeof boardLayout>['seats']): string {
    const drawer = g && g.phase !== 'end' && g.phase !== 'summary' ? drawerOfGame(l, g)?.id : null;
    const b = g?.phase === 'card' ? g.buzz : null;
    const now = performance.now();
    return seats.map(({ p, angle, k }) => {
      const color = k === null ? null : g ? teamColor(k) : l.solo ? paletteColor(TEAM_PALETTE[k]?.id) : lanColor(l, k);
      let cls = p.online ? '' : ' off';
      let tag = '';
      if (b?.by === p.id) { cls += ` bz-${b.state}`; tag = b.state === 'answer' ? 'Buzz&nbsp;!' : b.state === 'ok' ? '✓' : '✗'; }
      else if (p.id === drawer) { cls += ' drawer'; tag = 'tire'; }
      else if (g?.lock === p.id && bz.lockUntil > now) cls += ' locked';
      const score = g?.players && k !== null ? `<b>${g.scores[k]}</b>` : '';
      return `<div class="b-seat${cls}" data-pid="${esc(p.id)}" style="${at(angle, 1)};${color ? tint(color) : ''}"><i></i><span>${esc(p.name)}</span>${score}${tag ? `<em>${tag}</em>` : ''}</div>`;
    }).join('');
  }

  /** Carte jouée encore posée sur le tapis (déjà comptée dans `played`, pas encore sur sa défausse). */
  const resolvedOnTable = (g: Game) => (g.phase === 'result' && !state.awaitDraw) || state.outro === 'outcome' || state.outro === 'clearing';

  /**
   * Défausses : hors du tapis, chacune dans le coin de l'écran le plus proche de ses joueurs (bas d'abord :
   * à 2 équipes, en bas à gauche et en bas à droite) ; une seule, commune, en chacun pour soi.
   * Au plus 4 équipes : un coin chacune.
   */
  function discardPiles(g: Game, piles: ReturnType<typeof boardLayout>['piles']): string {
    const played = g.played ?? [];
    const tilts = [-9, 6, -3, 11, -6];
    const corners = [
      { cls: 'c-bl', angle: (3 * Math.PI) / 4 },
      { cls: 'c-br', angle: Math.PI / 4 },
      { cls: 'c-tl', angle: (5 * Math.PI) / 4 },
      { cls: 'c-tr', angle: (7 * Math.PI) / 4 },
    ];
    const gap = (a: number, b: number) => { const d = Math.abs(a - b) % (2 * Math.PI); return Math.min(d, 2 * Math.PI - d); };
    const free = [...corners];
    return piles.map(({ team, angle }) => {
      // Coin libre le plus proche (à égalité, le premier de la liste : en bas).
      const pick = free.reduce((best, c) => (gap(c.angle, angle) < gap(best.angle, angle) - 1e-6 ? c : best), free[0] ?? corners[0]);
      free.splice(free.indexOf(pick), 1);
      const mine = team < 0 || team === g.team;
      const raw = team < 0 ? played.reduce((x, y) => x + y, 0) : played[team] ?? 0;
      const n = Math.max(0, raw - (mine && resolvedOnTable(g) ? 1 : 0));
      const color = teamColor(team < 0 ? g.team : team);
      const backs = Array.from({ length: Math.min(n, 5) }, (_, i) => `<div class="b-dcard" style="--r:${tilts[i]}deg;--d:${i}">${renderBack(color)}</div>`).join('');
      const label = team < 0 ? 'Défausse' : esc(g.settings.teams[team]);
      const caption = n ? `${team < 0 ? 'Défausse' : label} · ${plural(n, 'carte')}` : label;
      const id = `discard-${team < 0 ? 'all' : team}`;
      return `<div class="b-discard ${pick.cls}${n ? '' : ' empty'}${bd.incoming === id ? ' incoming' : ''}" id="${id}" style="${tint(color)}" role="img" aria-label="Défausse de ${label} : ${plural(n, 'carte')}">
        ${backs}<span class="b-dlabel">${caption}</span></div>`;
    }).join('');
  }

  /** La défausse où va la carte de l'équipe (ou du joueur) qui joue. */
  const discardOf = (g: Game) => view.querySelector<HTMLElement>(g.players ? '#discard-all' : `#discard-${g.team}`);

  function renderBoard() {
    const lan = state.lan;
    const l = lan?.lobby;
    const g = state.game;
    const tools = `<div class="board-tools"><button type="button" class="icon-btn" id="b-sound" aria-label="${bd.muted ? 'Activer le son' : 'Couper le son'}" aria-pressed="${bd.muted}">${bd.muted ? ICON.mute : ICON.sound}</button></div>`;
    if (!bd.started) {
      view.innerHTML = `<div class="board b-wait">
        <h1 class="logo">One Word<span>in Song</span></h1>
        <p class="b-lead">Écran commun de la partie</p>
        <button type="button" class="btn go big" id="b-start" autofocus>Afficher le plateau</button>
        <p class="note">Le plateau montre la carte, le chrono, les buzz et les scores. On joue avec les téléphones.</p>
      </div>`;
      const go = view.querySelector<HTMLButtonElement>('#b-start')!;
      go.focus();
      go.addEventListener('click', () => {
        bd.started = true;
        beep(880, 0.05); // le son ne marche qu'après un geste : on l'ouvre maintenant
        void document.documentElement.requestFullscreen?.().catch(() => undefined);
        boardConnect();
        render();
      });
      return;
    }
    if (!l) {
      view.innerHTML = `<div class="board b-wait">
        <h1 class="logo">One Word<span>in Song</span></h1>
        <p class="b-lead"><span class="spinner" aria-hidden="true"></span>${lan ? 'Connexion à la partie…' : 'En attente d’une partie…'}</p>
        <p class="note">${bd.reason ? `${esc(bd.reason)}<br>` : ''}Créez une partie dans <b>Multijoueur Wi-Fi</b> : le plateau la rejoindra tout seul.</p>
      </div>${tools}`;
      bindBoardTools();
      return;
    }
    const { seats, piles } = boardLayout(l, g);
    const brand = `<div class="b-brand"><h1 class="logo">One Word<span>in Song</span></h1></div>`;
    let left = brand;
    let status = '';
    let felt = '';
    let color = l.solo || !l.teams.length ? null : lanColor(l, 0);
    if (!g) {
      // Salon : le QR code au milieu du tapis ; les joueurs prennent place autour à mesure qu'ils arrivent.
      const n = l.players.filter((p) => p.online).length;
      const qr = l.url ? renderSVG(l.url, { border: 2, whiteColor: '#ffffff', blackColor: '#0e0522' }) : '';
      felt = `<div class="b-center b-join">
        ${qr ? `<div class="qr" role="img" aria-label="QR code pour rejoindre">${qr}</div><p class="b-scan">Scannez pour jouer</p><p class="url">${esc(l.url!)}</p>` : '<p class="b-scan">Rejoignez la partie</p>'}
        <p class="note">${qr ? 'ou, avec l’app : ' : 'Avec l’app : '}<b>Multijoueur Wi-Fi › Rejoindre une partie</b>${l.code ? ` · code <b class="code">${esc(l.code)}</b>` : ''}</p>
      </div>`;
      status = `<div class="b-text"><p class="b-where">Partie de <b>${esc(l.hostName)}</b>${l.solo ? ' · chacun pour soi' : ''}</p>
        <p class="b-wait-line"><span class="spinner" aria-hidden="true"></span>${plural(n, 'joueur')} · ${esc(l.hostName)} lancera la partie</p></div>`;
    } else {
      const s = g.settings;
      color = teamColor(g.team);
      const team = esc(s.teams[g.team]);
      const solo = Boolean(s.solo);
      const drawerName = esc(drawerOfGame(l, g)?.name ?? '');
      const cardOf = s.perTurn > 1 ? `Carte ${Math.min(g.turn.length + 1, s.perTurn)}/${s.perTurn} · ` : '';
      const where = `${cardOf}Tour ${g.round}`;
      const last = g.turn[g.turn.length - 1];
      const toDraw = g.phase === 'ready' || (g.phase === 'result' && state.awaitDraw);
      const bzOn = Boolean(s.buzzer && g.phase === 'card' && g.current);
      state.dealing = false; // pas de distribution sur le plateau : les cartes viennent des joueurs
      if (!solo) left = scoreboard(g); // chacun pour soi : les scores sont à côté des noms, autour du tapis
      const slot = (inner: string) => `<div class="b-center"><div class="b-slot">${inner}</div></div>`;
      const text = (title: string, sub: string) => `<div class="b-text"><p class="b-team-name">${team}</p><h2>${title}</h2><p class="b-where">${sub}</p></div>`;
      if (g.phase === 'end') {
        const top = leaders(g);
        felt = `<div class="b-center b-final"><h2>${top.length > 1 ? 'Égalité&nbsp;!' : `${esc(s.teams[top[0]])} gagne&nbsp;!`}</h2>${ranking(g)}</div>`;
        status = '<div class="b-text"><h2>Fin de la partie</h2><p class="b-where">Toutes les cartes ont été jouées.</p></div>';
      } else if (toDraw) {
        felt = slot(`<div class="b-empty"><span>${solo ? team : drawerName}</span>tire une carte</div>`);
        status = `<p class="time" id="time">${s.seconds} s</p>${text(`À ${solo ? team : drawerName} de tirer`, where)}`;
      } else if (g.phase === 'card' && g.current) {
        felt = slot(`<div id="drawn" class="placed${state.arriving ? ' arriving' : ''}">${renderCard(getCard(g.current), color, { mode: 'word', timerBar: true })}</div>`);
        const head = bzOn ? buzzHead(g) : '';
        status = `<p class="time${state.secondsLeft <= 5 ? ' low' : ''}${g.buzz ? ' frozen' : ''}" id="time" aria-live="off">${state.secondsLeft} s</p>
          <div class="b-text">${head || `<p class="b-team-name">${team}${s.buzzer ? ' · <span class="b-hint">une chanson&nbsp;? buzzez&nbsp;!</span>' : ''}</p><h2>${solo ? 'Tout le monde cherche' : `${team} cherche`}&nbsp;!</h2>`}
          <p class="live" id="live" aria-live="polite">${liveText(g)}</p></div>`;
      } else if (g.phase === 'result' || state.outro === 'outcome' || state.outro === 'clearing') {
        felt = slot(`<div id="drawn" class="placed">${renderCard(getCard(last.cardId), color, { mode: 'reveal', found: last.found, by: finders(g, last.found, last.by) })}</div>`);
        status = text(outcomeTitle(last), outcomeText(last, g));
      } else {
        const pts = g.turn.reduce((n, p) => n + (p.gains ? p.gains.reduce((x, y) => x + y, 0) : p.points), 0);
        const won = solo ? s.teams.flatMap((name, i) => {
          const n = g.turn.reduce((x, p) => x + (p.gains?.[i] ?? 0), 0);
          return n ? [`${esc(name)} +${n}`] : [];
        }).join(' · ') : '';
        const after = g.deck.length === 0 ? 'Le paquet est vide : place au classement.' : `Ensuite : <b>${esc(s.teams[nextTeamIndex(g)])}</b>.`;
        felt = `<div class="b-center b-summary">${turnLog(g, false)}</div>`;
        status = `<div class="b-text"><p class="b-team-name">${solo ? `Carte de ${team}` : `Bilan du tour · ${team}`}</p><h2>${won || plural(pts, 'point')}</h2><p class="b-where">${after}</p></div>`;
      }
    }
    const resuming = Boolean(g && g.phase === 'card' && g.buzz?.counting && bz.resumeAt > 0);
    const bzCls = g?.phase === 'card' && g.buzz ? ` bz-${g.buzz.state}` : '';
    view.innerHTML = `<div class="board b-game${g ? ` ph-${g.phase}` : ' b-lobby'}${bzCls}"${color ? ` style="${tint(color)}"` : ''}>
      <header class="b-bar"><div class="b-left">${left}</div><div class="b-status">${status}</div></header>
      <div class="b-table-wrap"><div class="b-table">
        <div class="b-felt">${felt}</div>
        ${g ? discardPiles(g, piles) : ''}
        ${boardSeats(l, g, seats)}
      </div></div>
      ${resuming ? `<div class="resume-count" role="status"><span>Le chrono reprend dans</span><b id="resume-n">${Math.max(1, Math.ceil((bz.resumeAt - performance.now()) / 1000))}</b></div>` : ''}
    </div>${tools}`;
    if (g) {
      const timeBar = view.querySelector<HTMLElement>('[data-bar]');
      if (timeBar && countdown && countdown.remaining > 0) timeBar.style.transform = `scaleX(${countdown.remaining / (g.settings.seconds * 1000)})`;
      syncBuzzTick();
      // Fin du tour : les chansons de la dernière carte restent affichées, puis le bilan (comme sur les téléphones).
      if (state.outro === 'outcome' && outroTimer === null) outroTimer = window.setTimeout(() => autoClear(g), OUTRO_MS);
    }
    bindBoardTools();
  }

  /** Plateau : la carte part de la place du joueur qui la tire, tourne en volant, se retourne en se posant. */
  function boardArrive(from: DOMRect, target: HTMLElement, color: TeamColor): Promise<void> {
    const to = target.getBoundingClientRect();
    const fly = document.createElement('div');
    fly.className = 'flying b-fly';
    Object.assign(fly.style, { left: `${to.left}px`, top: `${to.top}px`, width: `${to.width}px`, height: `${to.height}px`, transformOrigin: '50% 50%' });
    fly.innerHTML = `<div class="flip"><div class="face front">${target.innerHTML}</div><div class="face back">${renderBack(color)}</div></div>`;
    document.body.append(fly);
    const dx = from.left + from.width / 2 - (to.left + to.width / 2);
    const dy = from.top + from.height / 2 - (to.top + to.height / 2);
    const duration = 950; // comme l'attente des autres téléphones : le chrono part partout en même temps
    const move = fly.animate([
      { transform: `translate(${dx}px, ${dy}px) scale(.2) rotate(-200deg)`, opacity: 0.3, offset: 0, easing: 'cubic-bezier(.25,.7,.35,1)' },
      { transform: `translate(${dx * 0.12}px, ${dy * 0.12}px) scale(.9) rotate(-12deg)`, opacity: 1, offset: 0.6, easing: 'ease-out' },
      { transform: `translate(0, -8px) scale(1.04) rotate(${PLACED_TILT - 1}deg)`, offset: 0.88 },
      { transform: `rotate(${PLACED_TILT}deg)`, offset: 1 },
    ], { duration, fill: 'forwards' });
    fly.querySelector<HTMLElement>('.flip')!.animate([
      { transform: 'rotateY(180deg)', offset: 0 },
      { transform: 'rotateY(180deg)', offset: 0.5 },
      { transform: 'rotateY(0deg)', offset: 0.88 },
      { transform: 'rotateY(0deg)', offset: 1 },
    ], { duration, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' });
    return move.finished.catch(() => undefined).then(() => fly.remove());
  }

  /** Plateau : la carte terminée se retourne et part sur la défausse (`from` : où elle était posée). */
  function boardDiscard(from: DOMRect, html: string, color: TeamColor) {
    const pile = state.game ? discardOf(state.game) : null;
    if (!pile || reducedMotion() || typeof Element.prototype.animate !== 'function') return;
    const to = pile.getBoundingClientRect();
    const fly = document.createElement('div');
    fly.className = 'flying b-fly';
    Object.assign(fly.style, { left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px`, transformOrigin: '50% 50%' });
    fly.innerHTML = `<div class="flip"><div class="face front">${html}</div><div class="face back">${renderBack(color)}</div></div>`;
    document.body.append(fly);
    bd.incoming = pile.id; // la carte du dessus n'apparaît qu'à l'arrivée (même si le plateau se redessine)
    pile.classList.add('incoming');
    const dx = to.left + to.width / 2 - (from.left + from.width / 2);
    const dy = to.top + to.height / 2 - (from.top + from.height / 2);
    const scale = to.width / from.width;
    const duration = 750;
    fly.animate([
      { transform: `rotate(${PLACED_TILT}deg)` },
      { transform: `translate(${dx * 0.25}px, ${dy * 0.25 - 30}px) scale(${0.6 + scale * 0.4}) rotate(-8deg)`, offset: 0.4 },
      { transform: `translate(${dx}px, ${dy}px) scale(${scale}) rotate(${-14 + Math.random() * 10}deg)` },
    ], { duration, easing: 'cubic-bezier(.45,0,.3,1)', fill: 'forwards' });
    fly.querySelector<HTMLElement>('.flip')!.animate([
      { transform: 'rotateY(0deg)' },
      { transform: 'rotateY(180deg)', offset: 0.45 },
      { transform: 'rotateY(180deg)' },
    ], { duration, easing: 'ease-in-out', fill: 'forwards' }).finished.catch(() => undefined).then(() => {
      fly.remove();
      if (bd.incoming === pile.id) bd.incoming = null;
      const now = view.querySelector<HTMLElement>(`#${pile.id}`); // la pile a pu être redessinée pendant le vol
      if (now) { now.classList.remove('incoming', 'bump'); void now.offsetWidth; now.classList.add('bump'); }
      tossSound();
    });
  }

  function bindBoardTools() {
    view.querySelector('#b-sound')?.addEventListener('click', () => {
      bd.muted = !bd.muted;
      setMuted(bd.muted);
      if (!bd.muted) beep(880, 0.05);
      render();
    });
  }

  /* ---------------- Galerie ---------------- */

  const DIFFS = ['Toutes', 'Facile', 'Moyen', 'Difficile'];
  const PAGE = 60;

  function renderGallery() {
    const f = state.filter;
    const cards = allCards();
    view.innerHTML = `${topbar('Les cartes', ICON.cards)}<div class="filters">
        <input type="search" id="q" placeholder="Chercher un mot, une chanson, un artiste" value="${esc(f.q)}" autocomplete="off" aria-label="Chercher">
        <div class="chips" role="group" aria-label="Sélection">${([['', 'Toutes les cartes'], ['noted', 'Notées ou signalées']] as [string, string][])
          .map(([k, l]) => `<button class="chip" data-set="${k}" aria-pressed="${f.set === k}">${l}</button>`).join('')}</div>
        <div class="chips" role="group" aria-label="Difficulté">
          ${DIFFS.map((d, i) => `<button class="chip" data-diff="${i}" aria-pressed="${f.difficulty === i}">${d}</button>`).join('')}
        </div>
      </div>
      <p class="note" id="count"></p>
      <div class="gal" id="gal"></div>`;
    const gal = view.querySelector<HTMLElement>('#gal')!;
    const count = view.querySelector<HTMLElement>('#count')!;
    const fill = () => {
      const q = normalize(f.q.trim());
      const list = cards.map((c, i) => ({ c, i })).filter(({ c }) =>
        (!f.set || Boolean(noteOf(c.id))) &&
        (!f.difficulty || c.difficulty === f.difficulty) &&
        (!q || normalize([c.word, ...c.answers.flatMap((a) => [a.title, a.artist])].join(' ')).includes(q)));
      count.textContent = `${plural(list.length, 'carte')} sur ${cards.length}. Le drapeau signale un extrait faux.`;
      // Affichage par paquets : des centaines de cartes d'un coup ralentiraient un téléphone modeste.
      let shown = 0;
      const more = () => {
        const next = list.slice(shown, shown + PAGE);
        shown += next.length;
        gal.querySelector('#more')?.remove();
        gal.insertAdjacentHTML('beforeend', next.map(({ c, i }) => `<div class="gcard" data-i="${i}">${renderCard(c, DECK_COLORS[i % DECK_COLORS.length], { number: i + 1, mode: 'reveal', flags: true, flagged: noteOf(c.id)?.wrong })}${rateBar(c.id)}</div>`).join('')
          + (shown < list.length ? `<button class="btn ghost more" id="more">Afficher ${Math.min(PAGE, list.length - shown)} cartes de plus</button>` : ''));
        gal.querySelector('#more')?.addEventListener('click', more);
      };
      gal.innerHTML = list.length ? '' : `<p class="empty">${cards.length ? 'Aucune carte ne correspond.' : 'Le catalogue est vide.'}</p>`;
      if (list.length) more();
    };
    view.querySelector<HTMLInputElement>('#q')!.addEventListener('input', (e) => {
      f.q = (e.target as HTMLInputElement).value;
      fill();
    });
    view.querySelectorAll<HTMLButtonElement>('[data-set]').forEach((b) => b.addEventListener('click', () => {
      f.set = (b.dataset.set ?? '') as typeof f.set;
      renderGallery();
    }));
    bindBack();
    view.querySelectorAll<HTMLButtonElement>('[data-diff]').forEach((b) => b.addEventListener('click', () => {
      f.difficulty = Number(b.dataset.diff);
      renderGallery();
    }));
    fill();
  }

  /* ---------------- Pause, retour, sortie ---------------- */

  function pause() {
    // Aussi pendant l'animation de tirage (minuteur pas encore lancé) : il ne partira qu'à la reprise.
    // Pas de pause en multijoueur : le temps est le même pour tous.
    if (state.lan || state.game?.phase !== 'card' || !countdown || state.paused) return;
    countdown.pause();
    state.paused = true;
    render();
  }

  function resume() {
    if (!state.paused) return;
    state.paused = false;
    render();
    countdown?.start();
  }

  function quitGame() {
    stopTimer();
    if (outroTimer !== null) { clearTimeout(outroTimer); outroTimer = null; }
    state.outro = null;
    state.paused = false;
    state.game = null;
    render();
  }

  function confirmQuit() {
    if (root.querySelector('.modal')) return;
    pause();
    root.insertAdjacentHTML('beforeend', `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="mq">
      <div class="box"><h2 id="mq">Quitter la partie ?</h2><p>${state.lan?.host
        ? 'La partie s’arrêtera pour tous les joueurs.'
        : state.lan ? 'Tu pourras la rejoindre à nouveau tant qu’elle continue.' : 'Les scores de cette partie seront perdus.'}</p>
      <div class="row center"><button class="btn ghost big" id="m-stay">Continuer</button><button class="btn go big" id="m-quit">Quitter</button></div></div></div>`);
    const modal = root.querySelector<HTMLElement>('.modal')!;
    const close = () => modal.remove();
    modal.querySelector('#m-stay')!.addEventListener('click', () => { close(); resume(); });
    modal.querySelector('#m-quit')!.addEventListener('click', () => { close(); if (state.lan) leaveLan(); else quitGame(); });
    modal.querySelector<HTMLElement>('#m-stay')!.focus();
  }

  // Bouton retour Android : fermer la fenêtre, revenir au jeu, proposer de quitter la partie, ou sortir.
  onBack(() => {
    const modal = root.querySelector('.modal');
    if (modal?.classList.contains('lan-wait')) return true; // on attend l'hôte : « Quitter » est dans la fenêtre
    if (modal) { modal.remove(); resume(); return true; }
    if (state.game && state.game.phase !== 'end') { confirmQuit(); return true; }
    if (state.game) { quitGame(); return true; }
    return goBack();
  });
  // Appel entrant, autre app ouverte… : on fige le minuteur au lieu de perdre la carte.
  onPause(pause);

  render();
}
