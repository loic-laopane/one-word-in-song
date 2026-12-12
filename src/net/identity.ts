/**
 * Identité du joueur en multijoueur : un identifiant durable (il retrouve sa place s'il revient)
 * et son prénom. Sur le téléphone : stockage de l'app. Dans le navigateur, par onglet
 * (sessionStorage), pour pouvoir simuler plusieurs joueurs.
 */
import { Capacitor } from '@capacitor/core';
import { newId } from './protocol';

const ID_KEY = 'owis/lan-id';
const NAME_KEY = 'owis/lan-name';
const HOST_KEY = 'owis/lan-host';

function store(): Storage | null {
  try {
    return Capacitor.isNativePlatform() ? localStorage : sessionStorage;
  } catch {
    return null;
  }
}

export function playerId(): string {
  const s = store();
  let id = s?.getItem(ID_KEY) ?? null;
  if (!id) {
    id = newId();
    s?.setItem(ID_KEY, id);
  }
  return id;
}

export function playerName(): string {
  return store()?.getItem(NAME_KEY) ?? '';
}

export function setPlayerName(name: string): void {
  try { store()?.setItem(NAME_KEY, name.trim().slice(0, 20)); } catch { /* rien */ }
}

/** Partie hébergée enregistrée : l'hôte peut la reprendre si l'app a été fermée. */
export function loadHosted<T>(): T | null {
  try {
    const raw = store()?.getItem(HOST_KEY);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function saveHosted(value: unknown): void {
  try { store()?.setItem(HOST_KEY, JSON.stringify(value)); } catch { /* stockage plein */ }
}

export function clearHosted(): void {
  try { store()?.removeItem(HOST_KEY); } catch { /* rien */ }
}
