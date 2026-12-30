// ============================================================
//  XoeLauncher — config.ts
//  Lecture / écriture de config.json via Rust
// ============================================================
import { invoke } from '@tauri-apps/api/core';
import { appState, setState, DEFAULT_SETTINGS } from './state';
import type { AppSettings } from './types';
import { normalizeDefaults } from './gameOptions/defaults';

export async function loadConfig(): Promise<void> {
  try {
    const raw: string = await invoke('get_config');
    if (raw && raw.trim()) {
      const parsed = JSON.parse(raw) as Partial<AppSettings>;
      setState({ ...DEFAULT_SETTINGS, ...parsed, instanceDefaults: normalizeDefaults(parsed.instanceDefaults) });
    }
  } catch (e) {
    console.warn('Impossible de lire config.json :', e);
  }
}

export async function saveConfig(): Promise<void> {
  try {
    await invoke('save_config', { content: JSON.stringify(appState, null, 2) });
  } catch (e) {
    console.warn("Impossible d'écrire config.json :", e);
  }
}
