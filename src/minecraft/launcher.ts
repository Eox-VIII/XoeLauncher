// ============================================================
//  XoeLauncher — minecraft/launcher.ts
//  Orchestrateur : Java Runtime -> fichiers du jeu -> lancement du processus
// ============================================================
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { ensureJavaRuntime } from './javaRuntime';
import { downloadGameFiles } from './gameFiles';
import type { Instance, Account } from '../types';

export interface LaunchAccount {
  playerName:  string;
  playerUuid:  string;
  /** Compte Microsoft : le jeton est retrouvé côté Rust à partir de cet identifiant. */
  accountId:   string | null;
  userType:    'msa' | 'legacy';
}

/**
 * Convertit un compte de l'application en informations d'authentification
 * exploitables par le lancement du jeu. Pour un compte hors-ligne, l'UUID est
 * dérivé du pseudo via le même algorithme que le mode non-authentifié
 * officiel (voir generate_offline_uuid côté Rust).
 */
export async function accountToLaunchAccount(account: Account): Promise<LaunchAccount> {
  if (account.type === 'microsoft') {
    return {
      playerName:  account.username,
      playerUuid:  account.id,
      accountId:   account.id,
      userType:    'msa',
    };
  }
  const playerUuid: string = await invoke('generate_offline_uuid', { username: account.username });
  return {
    playerName:  account.username,
    playerUuid,
    accountId:   null,
    userType:    'legacy',
  };
}

interface GameExitedPayload {
  instance_id: string;
  exit_code:   number;
}

let runningInstanceId: string | null = null;
let runningPid: number | null = null;

const exitListeners = new Set<(instanceId: string, exitCode: number) => void>();

export function isAnyInstanceRunning(): boolean { return runningInstanceId !== null; }
export function getRunningInstanceId(): string | null { return runningInstanceId; }

/** S'abonne à la fin (naturelle ou forcée) d'une instance lancée. */
export function onGameExited(cb: (instanceId: string, exitCode: number) => void): () => void {
  exitListeners.add(cb);
  return () => exitListeners.delete(cb);
}

// Écoute une seule fois la fin naturelle du processus (émise par Rust) pour
// libérer l'état "en cours" et notifier les abonnés (UI de progression, etc.).
void listen<GameExitedPayload>('game-exited', event => {
  const { instance_id, exit_code } = event.payload;
  if (runningInstanceId === instance_id) {
    runningInstanceId = null;
    runningPid = null;
  }
  exitListeners.forEach(cb => cb(instance_id, exit_code));
});

/**
 * Lance une instance de bout en bout (Vanilla, Fabric, Quilt, Forge, NeoForge) : vérifie/télécharge le Java Runtime
 * requis, vérifie/télécharge le client, les librairies et les assets, puis
 * démarre le processus Java. Une seule instance peut être lancée à la fois.
 *
 * Émet des événements `launch-progress` pendant tout le processus (voir
 * onLaunchProgress dans javaRuntime.ts) et `game-exited` à la fin.
 */
export async function launchInstance(instance: Instance, account: LaunchAccount): Promise<void> {
  if (runningInstanceId) {
    throw new Error('Une instance est déjà en cours d\'exécution. Fermez-la avant d\'en lancer une autre.');
  }
  if (instance.modLoader !== 'vanilla' && !instance.modLoaderVersion) {
    throw new Error('Aucune version de mod loader définie pour cette instance.');
  }
  if (!instance.gameDir) {
    throw new Error('Aucun dossier de jeu défini pour cette instance.');
  }

  runningInstanceId = instance.id;

  try {
    const javaPath = await ensureJavaRuntime(instance.id, instance.minecraftVersion);
    const files    = await downloadGameFiles(
      instance.id, instance.minecraftVersion, instance.gameDir,
      instance.modLoader, instance.modLoaderVersion, javaPath,
    );

    const ramMinMB = instance.ramMinMB ?? 512;
    const ramMaxMB = instance.ramMaxMB ?? instance.ramMB ?? 4096;

    const pid: number = await invoke('launch_game', {
      instanceId:       instance.id,
      minecraftVersion: instance.minecraftVersion,
      gameDir:          instance.gameDir,
      javaPath,
      classpath:        files.classpath,
      nativesDir:       files.natives_dir,
      assetsDir:        files.assets_dir,
      assetIndexId:     files.asset_index_id,
      ramMinMb:         ramMinMB,
      ramMaxMb:         ramMaxMB,
      jvmArgs:          instance.jvmArgs ?? [],
      playerName:       account.playerName,
      playerUuid:       account.playerUuid,
      accountId:        account.accountId,
      userType:         account.userType,
      modLoader:        instance.modLoader,
      modLoaderVersion: instance.modLoaderVersion ?? null,
    });

    runningPid = pid;
  } catch (e) {
    // Le lancement a échoué avant même que le processus ne démarre
    // (téléchargement, résolution Java, etc.) — on libère l'état "en cours".
    if (runningInstanceId === instance.id) {
      runningInstanceId = null;
      runningPid = null;
    }
    throw e;
  }
}

/** Force l'arrêt de l'instance actuellement lancée (bouton Annuler / kill). */
export async function killRunningInstance(): Promise<void> {
  if (runningPid !== null) {
    try { await invoke('kill_game_process', { pid: runningPid }); }
    catch (e) { console.warn('Échec de la terminaison du processus :', e); }
  }
  runningInstanceId = null;
  runningPid = null;
}
