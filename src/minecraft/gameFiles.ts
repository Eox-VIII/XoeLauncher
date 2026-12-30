// ============================================================
//  XoeLauncher — minecraft/gameFiles.ts
//  Téléchargement du client.jar, des librairies et des assets
// ============================================================
import { invoke } from '@tauri-apps/api/core';

export interface GameFilesResult {
  client_jar_path: string;
  natives_dir:     string;
  classpath:       string[];
  assets_dir:      string;
  asset_index_id:  string;
}

/**
 * Télécharge (ou vérifie/complète, fichier par fichier via SHA-1) tout ce qui
 * est nécessaire pour lancer une version Vanilla : client.jar, librairies
 * applicables à la plateforme courante (+ natives extraites), et l'ensemble
 * des assets référencés par l'assetIndex de cette version.
 *
 * Émet des événements `launch-progress` (stage: "client_jar" | "libraries" |
 * "assets") pendant toute l'opération — voir onLaunchProgress() dans
 * javaRuntime.ts pour s'y abonner.
 */
export async function downloadGameFiles(
  instanceId: string,
  minecraftVersion: string,
  gameDir: string,
  modLoader?: string,
  modLoaderVersion?: string,
  javaPath?: string,
): Promise<GameFilesResult> {
  // Fabric / Quilt : le backend récupère le profil du loader et ses librairies.
  // Forge / NeoForge : il installe aussi le loader (Java `javaPath`, sans console).
  return invoke<GameFilesResult>('download_game_files', {
    instanceId, minecraftVersion, gameDir,
    modLoader: modLoader ?? null,
    modLoaderVersion: modLoaderVersion ?? null,
    javaPath: javaPath ?? null,
  });
}
