// ============================================================
//  XoeLauncher — minecraft/versionManifest.ts
//  Récupération et catégorisation des versions Minecraft
//  (piston-meta.mojang.com/mc/game/version_manifest_v2.json)
// ============================================================
import { invoke } from '@tauri-apps/api/core';

export type MojangVersionType = 'release' | 'snapshot' | 'old_beta' | 'old_alpha';

export interface MojangVersionEntry {
  id:          string;
  type:        MojangVersionType;
  url:         string;
  time:        string;
  releaseTime: string;
  sha1:        string;
}

interface RawManifest {
  latest:   { release: string; snapshot: string };
  versions: MojangVersionEntry[];
}

let cached: MojangVersionEntry[] | null = null;
let latestRelease = '';
let latestSnapshot = '';
let fetchPromise: Promise<MojangVersionEntry[]> | null = null;

/**
 * Récupère (et met en cache pour la session) la liste complète des versions
 * Minecraft depuis le manifeste officiel Mojang. Le backend Rust gère lui-même
 * un cache disque pour le mode hors-ligne (voir get_version_manifest côté Rust).
 */
export async function getVersionManifest(): Promise<MojangVersionEntry[]> {
  if (cached) return cached;
  if (fetchPromise) return fetchPromise;

  fetchPromise = (async () => {
    try {
      const raw: string = await invoke('get_version_manifest');
      const parsed = JSON.parse(raw) as RawManifest;
      cached = parsed.versions;
      latestRelease  = parsed.latest?.release  ?? '';
      latestSnapshot = parsed.latest?.snapshot ?? '';
      return cached;
    } catch (e) {
      console.warn('Impossible de récupérer la liste des versions Minecraft :', e);
      cached = [];
      return cached;
    } finally {
      fetchPromise = null;
    }
  })();

  return fetchPromise;
}

export function getLatestRelease(): string  { return latestRelease; }
export function getLatestSnapshot(): string { return latestSnapshot; }

export function filterReleases(versions: MojangVersionEntry[]): string[] {
  return versions.filter(v => v.type === 'release').map(v => v.id);
}

export function filterSnapshots(versions: MojangVersionEntry[]): string[] {
  return versions.filter(v => v.type === 'snapshot').map(v => v.id);
}

/** Versions historiques : Mojang regroupe Classic/Indev/Infdev/Alpha sous
 * "old_alpha" et les Beta sous "old_beta" — ce sont les seules catégories
 * antérieures à la 1.0 présentes dans le manifeste officiel. */
export function filterHistorical(versions: MojangVersionEntry[]): string[] {
  return versions
    .filter(v => v.type === 'old_beta' || v.type === 'old_alpha')
    .map(v => v.id);
}

export function findVersionEntry(versions: MojangVersionEntry[], id: string): MojangVersionEntry | null {
  return versions.find(v => v.id === id) ?? null;
}
