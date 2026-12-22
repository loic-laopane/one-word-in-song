/**
 * Fonctions propres au téléphone (Android aujourd'hui, iOS demain).
 * Sur le web, chaque fonction se dégrade sans erreur.
 */
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { StatusBar, Style } from '@capacitor/status-bar';
import { KeepAwake } from '@capacitor-community/keep-awake';

const native = Capacitor.isNativePlatform();

const quiet = (p: Promise<unknown>) => p.catch(() => undefined);

export function initNative(): void {
  if (!native) return;
  void quiet(StatusBar.setStyle({ style: Style.Dark }));
  if (Capacitor.getPlatform() === 'android') void quiet(StatusBar.setBackgroundColor({ color: '#0e0522' }));
}

/** Empêche l'écran de s'éteindre pendant une partie. */
export function keepAwake(on: boolean): void {
  void quiet(on ? KeepAwake.keepAwake() : KeepAwake.allowSleep());
}

export type Buzz = 'success' | 'warning' | 'tick';
let silent = false;
let vibrations = true;

/** Réglage du joueur : vibrations activées ou non (Réglages > Général). */
export function setVibrations(on: boolean): void {
  vibrations = on;
}

/** Plus de vibrations (spectateurs, en multijoueur). */
export function setSilent(on: boolean): void {
  silent = on;
}

export function buzz(kind: Buzz): void {
  if (silent || !vibrations) return;
  if (!native) { // navigateur (joueur sans l'app) : vibreur du navigateur, s'il en a un
    navigator.vibrate?.(kind === 'tick' ? 15 : kind === 'success' ? [40, 60, 40] : 120);
    return;
  }
  if (kind === 'tick') void quiet(Haptics.impact({ style: ImpactStyle.Light }));
  else void quiet(Haptics.notification({ type: kind === 'success' ? NotificationType.Success : NotificationType.Warning }));
}

/** Bouton retour Android. Le gestionnaire renvoie false pour laisser l'app se fermer. */
export function onBack(handler: () => boolean): void {
  if (!native) return;
  void quiet(App.addListener('backButton', () => {
    if (!handler()) void quiet(App.exitApp());
  }));
}

/** Arrêt quand l'app passe en arrière-plan (appel entrant, changement d'app…). */
export function onPause(handler: () => void): void {
  if (native) void quiet(App.addListener('pause', handler));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') handler();
  });
}
