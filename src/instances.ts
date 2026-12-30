// ============================================================
//  XoeLauncher — instances.ts
//  Chargement / sauvegarde des instances (.xoelauncher/instances/*.json)
// ============================================================
import { invoke } from '@tauri-apps/api/core';
import type { Instance } from './types';

let cache: Instance[] = [];

// ─── Notification des changements ────────────────────────────
// Permet à une page affichée (ex: Accueil) de se mettre à jour en direct quand
// une instance est modifiée (temps de jeu, lancements, dernière session…)
// sans avoir à recharger tout son contenu.
const changeListeners = new Set<() => void>();

/** S'abonne aux changements d'instances (sauvegarde / suppression).
 * Retourne une fonction de désabonnement. */
export function onInstancesChanged(cb: () => void): () => void {
  changeListeners.add(cb);
  return () => changeListeners.delete(cb);
}

function notifyInstancesChanged(): void {
  changeListeners.forEach(cb => {
    try { cb(); } catch (e) { console.warn('Listener onInstancesChanged en erreur :', e); }
  });
}

export function getInstances(): Instance[] {
  return cache;
}

/** Charge toutes les instances depuis le disque (via Rust) et met à jour le cache. */
export async function loadInstances(): Promise<Instance[]> {
  try {
    const rawFiles: string[] = await invoke('list_instances');
    cache = rawFiles
      .map(raw => {
        try { return JSON.parse(raw) as Instance; }
        catch { return null; }
      })
      .filter((i): i is Instance => i !== null && !!i.id && !!i.name);
  } catch (e) {
    console.warn('Impossible de charger les instances :', e);
    cache = [];
  }
  return cache;
}

export async function saveInstance(instance: Instance): Promise<void> {
  await invoke('save_instance', { id: instance.id, content: JSON.stringify(instance, null, 2) });
  const idx = cache.findIndex(i => i.id === instance.id);
  if (idx >= 0) cache[idx] = instance;
  else          cache.push(instance);
  notifyInstancesChanged();
}

export async function deleteInstance(id: string): Promise<void> {
  const instance = cache.find(i => i.id === id);
  await invoke('delete_instance', { id });
  if (instance?.icon) {
    try { await invoke('delete_instance_icon', { filename: instance.icon }); }
    catch (e) { console.warn("Impossible de supprimer l'icône de l'instance :", e); }
  }
  cache = cache.filter(i => i.id !== id);
  notifyInstancesChanged();
}

export async function toggleFavorite(id: string): Promise<Instance | null> {
  const instance = cache.find(i => i.id === id);
  if (!instance) return null;
  instance.favorite = !instance.favorite;
  await saveInstance(instance);
  return instance;
}

export function getInstanceById(id: string): Instance | null {
  return cache.find(i => i.id === id) ?? null;
}

/** Agrège les statistiques globales (toutes instances confondues) pour
 * l'onglet Accueil : temps de jeu total, nombre de lancements total, et
 * l'instance la plus récemment jouée. */
export function getAggregateStats(): {
  totalPlayTimeMinutes: number;
  totalLaunches: number;
  lastPlayedInstance: Instance | null;
} {
  let totalPlayTimeMinutes = 0;
  let totalLaunches = 0;
  let lastPlayedInstance: Instance | null = null;

  for (const i of cache) {
    totalPlayTimeMinutes += i.playTimeMinutes ?? 0;
    totalLaunches += i.launchCount ?? 0;
    if (i.lastPlayed && (!lastPlayedInstance?.lastPlayed || i.lastPlayed > lastPlayedInstance.lastPlayed)) {
      lastPlayedInstance = i;
    }
  }

  return { totalPlayTimeMinutes, totalLaunches, lastPlayedInstance };
}

/** Fusionne un patch partiel dans une instance existante et sauvegarde. */
export async function updateInstance(id: string, patch: Partial<Instance>): Promise<Instance | null> {
  const instance = cache.find(i => i.id === id);
  if (!instance) return null;
  Object.assign(instance, patch);
  await saveInstance(instance);
  return instance;
}

/** Génère un identifiant unique simple pour une nouvelle instance. */
export function generateInstanceId(): string {
  return `inst-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

// ─── Images d'instance ───────────────────────────────────────
// Le champ `icon` d'une instance est un simple nom de fichier
// (ex: "myicon.png") pointant vers une image stockée directement
// dans .xoelauncher/instances/. On la lit en base64 via Rust et
// on met le résultat en cache pour éviter de la relire à chaque render.

const imageCache = new Map<string, string>();

/**
 * Résout le champ `icon` d'une instance en data URL affichable.
 * Retourne null si l'instance n'a pas d'icône ou si la lecture échoue
 * (le composant appelant doit alors afficher le fallback générique).
 */
export async function resolveInstanceImage(icon: string | undefined): Promise<string | null> {
  if (!icon) return null;
  if (imageCache.has(icon)) return imageCache.get(icon)!;

  try {
    const b64: string = await invoke('read_instance_image', { filename: icon });
    const ext = icon.toLowerCase().endsWith('.jpg') || icon.toLowerCase().endsWith('.jpeg')
      ? 'jpeg' : icon.toLowerCase().endsWith('.gif') ? 'gif' : 'png';
    const dataUrl = `data:image/${ext};base64,${b64}`;
    imageCache.set(icon, dataUrl);
    return dataUrl;
  } catch (e) {
    console.warn(`Image d'instance introuvable (${icon}) :`, e);
    return null;
  }
}

export function clearInstanceImageCache(icon?: string): void {
  if (icon) imageCache.delete(icon);
  else      imageCache.clear();
}
