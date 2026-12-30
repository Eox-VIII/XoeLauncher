// ============================================================
//  XoeLauncher — gameOptions/defaults.ts
//  Réglages par défaut des nouvelles instances : lecture / écriture d'options.txt
//  et application à la création d'une instance.
// ============================================================
import { invoke } from '@tauri-apps/api/core';
import { appState } from '../state';
import type { InstanceDefaults } from '../types';
import { IGNORED_KEYS, KEYS, OPTIONS, OPTION_BY_KEY, isKnownKey, keyOptionName } from './catalog';

/** Version de données utilisée si aucune n'a été chargée depuis une instance. */
export const FALLBACK_DATA_VERSION = 5023;

export function emptyDefaults(): InstanceDefaults {
  return { ramMinMB: 512, ramMaxMB: 4096, options: {}, extraOptions: {}, moddedConfigPaths: [] };
}

/** Complète / assainit des réglages lus depuis config.json. */
export function normalizeDefaults(raw?: Partial<InstanceDefaults> | null): InstanceDefaults {
  const d = emptyDefaults();
  if (!raw) return d;
  const max = Number.isFinite(raw.ramMaxMB) ? Math.max(512, Math.round(raw.ramMaxMB!)) : d.ramMaxMB;
  const min = Number.isFinite(raw.ramMinMB) ? Math.max(256, Math.round(raw.ramMinMB!)) : d.ramMinMB;
  return {
    ramMinMB: Math.min(min, max),
    ramMaxMB: max,
    options: { ...(raw.options ?? {}) },
    extraOptions: { ...(raw.extraOptions ?? {}) },
    ...(typeof raw.optionsDataVersion === 'number' ? { optionsDataVersion: raw.optionsDataVersion } : {}),
    moddedConfigPaths: Array.isArray(raw.moddedConfigPaths) ? [...raw.moddedConfigPaths] : [],
    ...(raw.copyHotbar ? { copyHotbar: true } : {}),
    ...(typeof raw.hotbarSourceId === 'string' ? { hotbarSourceId: raw.hotbarSourceId } : {}),
    ...(typeof raw.hotbarSourceName === 'string' ? { hotbarSourceName: raw.hotbarSourceName } : {}),
    ...(typeof raw.hotbarCapturedAt === 'number' ? { hotbarCapturedAt: raw.hotbarCapturedAt } : {}),
  };
}

export function getInstanceDefaults(): InstanceDefaults {
  return normalizeDefaults(appState.instanceDefaults);
}

export function cloneDefaults(d: InstanceDefaults): InstanceDefaults {
  return normalizeDefaults(structuredClone(d));
}

// ─── Lecture d'un options.txt ────────────────────────────────

export interface ParsedOptions {
  options: Record<string, string>;
  extraOptions: Record<string, string>;
  dataVersion?: number;
}

function unquote(v: string): string {
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
    try { return JSON.parse(v) as string; } catch { return v.slice(1, -1); }
  }
  return v;
}

export function parseOptionsText(text: string): ParsedOptions {
  const out: ParsedOptions = { options: {}, extraOptions: {} };
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i <= 0) continue;
    const key = line.slice(0, i).trim();
    const raw = line.slice(i + 1);
    if (key === 'version') {
      const n = parseInt(raw, 10);
      if (Number.isFinite(n)) out.dataVersion = n;
      continue;
    }
    if (IGNORED_KEYS.has(key)) continue;
    if (isKnownKey(key)) out.options[key] = unquote(raw);
    else out.extraOptions[key] = raw;
  }
  return out;
}

// ─── Écriture d'un options.txt ───────────────────────────────

export function serializeOptions(d: InstanceDefaults): string {
  const lines = [`version:${d.optionsDataVersion ?? FALLBACK_DATA_VERSION}`];
  const emit = (key: string, value: string) => {
    const opt = OPTION_BY_KEY.get(key);
    lines.push(`${key}:${opt?.q ? JSON.stringify(value) : value}`);
  };
  for (const o of OPTIONS) if (o.key in d.options) emit(o.key, d.options[o.key]!);
  for (const k of KEYS) { const n = keyOptionName(k.id); if (n in d.options) emit(n, d.options[n]!); }
  for (const [k, v] of Object.entries(d.extraOptions)) lines.push(`${k}:${v}`);
  return lines.join('\n') + '\n';
}

/** Nombre d'options explicitement définies. */
export function countCustomOptions(d: InstanceDefaults): number {
  return Object.keys(d.options).length + Object.keys(d.extraOptions).length;
}

// ─── Application à une nouvelle instance ─────────────────────

/**
 * Applique les réglages par défaut au dossier de jeu d'une instance qui vient
 * d'être créée : options.txt (jamais écrasé s'il existe déjà) et, pour une
 * instance avec mod loader, les éléments de config enregistrés.
 * Les échecs ne sont pas bloquants pour la création de l'instance.
 */
export async function applyDefaultsToNewInstance(gameDir: string, isModded: boolean): Promise<void> {
  const d = getInstanceDefaults();
  try {
    if (countCustomOptions(d) > 0) {
      await invoke('write_options_if_missing', { gameDir, content: serializeOptions(d) });
    }
  } catch (e) { console.warn('Impossible d\'écrire options.txt par défaut :', e); }
  try {
    if (isModded && d.moddedConfigPaths.length > 0) {
      await invoke('apply_default_config', { gameDir });
    }
  } catch (e) { console.warn('Impossible d\'appliquer la config par défaut :', e); }
  try {
    if (d.copyHotbar) await invoke('apply_default_hotbar', { gameDir });
  } catch (e) { console.warn('Impossible de copier le hotbar.nbt par défaut :', e); }
}
