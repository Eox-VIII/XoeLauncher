// ============================================================
//  XoeLauncher — minecraft/javaRuntime.ts
//  Résolution et téléchargement du Java Runtime requis pour une version
// ============================================================
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';

export interface LaunchProgressPayload {
  instance_id:   string;
  stage:         string; // 'java_runtime' | 'client_jar' | 'libraries' | 'assets'
  action:        string; // 'checking' (vérification SHA-1) | 'downloading' (téléchargement réel)
  file_name:     string;
  current_bytes: number;
  total_bytes:   number;
  files_done:    number;
  files_total:   number;
}

/**
 * S'assure que le Java Runtime requis par `minecraftVersion` est présent et
 * valide (chaque fichier est vérifié par SHA-1, retéléchargé si besoin),
 * puis retourne le chemin de l'exécutable java à utiliser pour le lancement.
 */
export async function ensureJavaRuntime(instanceId: string, minecraftVersion: string): Promise<string> {
  return invoke<string>('ensure_java_runtime', { instanceId, minecraftVersion });
}

/** Récupère le JSON détaillé (brut) d'une version Minecraft précise. */
export async function getVersionJson(versionId: string): Promise<unknown> {
  const raw: string = await invoke('get_version_json', { versionId });
  return JSON.parse(raw);
}

/**
 * S'abonne aux événements de progression émis pendant le téléchargement
 * (Java Runtime pour l'instant, puis jeu/assets/librairies dans les étapes
 * suivantes). Retourne une fonction de désabonnement.
 */
export async function onLaunchProgress(cb: (p: LaunchProgressPayload) => void): Promise<UnlistenFn> {
  return listen<LaunchProgressPayload>('launch-progress', event => cb(event.payload));
}
