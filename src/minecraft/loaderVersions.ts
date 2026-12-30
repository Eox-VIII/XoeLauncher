// ============================================================
//  XoeLauncher — minecraft/loaderVersions.ts
//  Versions de mod loaders compatibles avec une version de Minecraft
//  (Fabric, Quilt, Forge, NeoForge) — récupérées par le backend Rust.
// ============================================================
import { invoke } from '@tauri-apps/api/core';
import type { ModLoader } from '../types';

export type RealLoader = Exclude<ModLoader, 'vanilla'>;

export interface LoaderVersion {
  version: string;
  /** false = bêta / alpha / pré-version. */
  stable: boolean;
  /** Version conseillée. */
  recommended: boolean;
}

// Cache mémoire (session) : évite de ré-interroger le backend à chaque
// changement de version / de loader dans l'assistant. Un échec n'est pas mémorisé.
const cache = new Map<string, Promise<LoaderVersion[]>>();

/**
 * Versions du loader compatibles avec `minecraftVersion`, de la plus récente à
 * la plus ancienne. Liste vide = ce loader ne supporte pas cette version de
 * Minecraft. Rejette en cas d'échec réseau sans cache local.
 */
export function listLoaderVersions(loader: RealLoader, minecraftVersion: string): Promise<LoaderVersion[]> {
  const key = `${loader}|${minecraftVersion}`;
  let p = cache.get(key);
  if (!p) {
    p = invoke<LoaderVersion[]>('list_loader_versions', { loader, minecraftVersion });
    cache.set(key, p);
    p.catch(() => { if (cache.get(key) === p) cache.delete(key); });
  }
  return p;
}

/** Version à présélectionner : la recommandée, sinon la première stable, sinon la première. */
export function pickDefaultLoaderVersion(list: LoaderVersion[]): string {
  return (list.find(v => v.recommended) ?? list.find(v => v.stable) ?? list[0])?.version ?? '';
}
