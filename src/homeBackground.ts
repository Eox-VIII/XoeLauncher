// ============================================================
//  XoeLauncher — homeBackground.ts
//  Fond d'écran de l'onglet Accueil (image copiée dans .xoelauncher/backgrounds).
// ============================================================
import { invoke } from '@tauri-apps/api/core';
import { appState } from './state';
import { saveConfig } from './config';

let cachedUrl: string | null | undefined;   // undefined = pas encore lu

const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, Number.isFinite(n) ? n : a));

async function loadUrl(): Promise<string | null> {
  if (cachedUrl === undefined) {
    try { cachedUrl = (await invoke<string | null>('read_home_background')) ?? null; }
    catch { cachedUrl = null; }
  }
  return cachedUrl;
}

/** Applique les réglages (opacité / étendue) sur la couche existante. */
export function styleHomeBackground(layer: HTMLElement): void {
  const cfg = appState.homeBackground;
  const op = clamp(cfg?.opacity ?? 25, 0, 100) / 100;
  const reach = clamp(cfg?.reach ?? 70, 0, 100);
  layer.style.opacity = String(op);
  const from = 100 - reach;
  const mask = `linear-gradient(to right, transparent ${from}%, #000 100%)`;
  layer.style.setProperty('-webkit-mask-image', mask);
  layer.style.setProperty('mask-image', mask);
}

/** Affiche (ou retire) le fond d'écran derrière l'onglet Accueil. */
export async function applyHomeBackground(): Promise<void> {
  const area = document.querySelector<HTMLElement>('.main-area');
  if (!area) return;
  const existing = document.getElementById('home-bg');
  const url = appState.homeBackground?.enabled ? await loadUrl() : null;
  if (!url) { existing?.remove(); return; }
  const layer = existing ?? document.createElement('div');
  layer.id = 'home-bg';
  layer.className = 'home-bg';
  layer.style.backgroundImage = `url("${url}")`;
  styleHomeBackground(layer);
  if (!existing) area.insertBefore(layer, area.firstChild);
}

export function removeHomeBackground(): void {
  document.getElementById('home-bg')?.remove();
}

/** Enregistre une image comme fond d'écran de l'Accueil et l'active. */
export async function setHomeBackground(srcPath: string): Promise<void> {
  await invoke('set_home_background', { src: srcPath });
  cachedUrl = undefined;
  appState.homeBackground = { ...appState.homeBackground, enabled: true };
  saveConfig();
}

export async function clearHomeBackground(): Promise<void> {
  await invoke('clear_home_background');
  cachedUrl = null;
  appState.homeBackground = { ...appState.homeBackground, enabled: false };
  saveConfig();
}

export async function hasHomeBackground(): Promise<boolean> {
  return !!(await loadUrl());
}

export async function homeBackgroundUrl(): Promise<string | null> {
  return loadUrl();
}
