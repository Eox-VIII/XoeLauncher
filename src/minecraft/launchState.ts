// ============================================================
//  XoeLauncher — minecraft/launchState.ts
//  État global réactif du lancement en cours (source de vérité pour l'UI)
// ============================================================
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { onLaunchProgress } from './javaRuntime';
import { onGameExited, killRunningInstance, launchInstance as orchestratorLaunch } from './launcher';
import type { LaunchAccount } from './launcher';
import { appState } from '../state';
import { unloadSkinCache, reloadSkinCacheAfterUnload } from '../skinCache';
import { getInstanceById, updateInstance } from '../instances';
import { addLauncherLog, addSeparator } from '../console/consoleStore';
import type { Instance, PostLaunchBehavior } from '../types';

const LOADER_NAMES: Record<string, string> = {
  vanilla: 'Vanilla', fabric: 'Fabric', forge: 'Forge', quilt: 'Quilt', neoforge: 'NeoForge',
};

function describeInstance(i: Instance): string {
  const loader = LOADER_NAMES[i.modLoader] ?? i.modLoader;
  return `Minecraft ${i.minecraftVersion} · ${loader}${i.modLoader !== 'vanilla' && i.modLoaderVersion ? ' ' + i.modLoaderVersion : ''}`;
}

function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}

export type LaunchStage = 'java_runtime' | 'client_jar' | 'mod_loader' | 'libraries' | 'assets' | 'launching' | 'running';

// Chaque étape compte pour une fraction égale du pourcentage global.
const BASE_STEPS: LaunchStage[] = ['java_runtime', 'client_jar', 'libraries', 'assets', 'launching'];
// Forge / NeoForge ont une étape d'installation supplémentaire (processeurs Java).
const FORGE_STEPS: LaunchStage[] = ['java_runtime', 'client_jar', 'mod_loader', 'libraries', 'assets', 'launching'];
let stepOrder: LaunchStage[] = BASE_STEPS;

export const STAGE_LABELS: Record<LaunchStage, string> = {
  java_runtime: 'Java Runtime',
  client_jar:   'Client Minecraft',
  mod_loader:   'Mod loader',
  libraries:    'Librairies',
  assets:       'Ressources',
  launching:    'Démarrage du jeu',
  running:      'Instance lancée',
};

export function getStageDisplayText(s: LaunchUIState): string {
  if (s.status === 'running') {
    return s.windowDetected ? 'Instance en cours' : 'Instance lancée';
  }
  if (s.stage === 'launching') return STAGE_LABELS.launching;
  if (s.stage === 'mod_loader') return 'Installation : Mod loader';
  const prefix = s.action === 'downloading' ? 'Téléchargement' : 'Vérification';
  return `${prefix} : ${STAGE_LABELS[s.stage]}`;
}

export interface LaunchUIState {
  active:         boolean;
  instanceId:     string | null;
  instanceName:   string;
  stage:          LaunchStage;
  action:         'checking' | 'downloading';
  currentBytes:   number;
  totalBytes:     number;
  overallPercent: number;
  status:         'idle' | 'downloading' | 'launching' | 'running';
  windowDetected: boolean;
}

/** Quantité affichée sous la jauge : octets, ou « étapes » pour l'installation du mod loader. */
export function formatProgressAmount(s: LaunchUIState): string {
  if (s.stage === 'mod_loader') return `Étape ${Math.round(s.currentBytes)} / ${Math.round(s.totalBytes)}`;
  return `${formatBytes(s.currentBytes)} / ${formatBytes(s.totalBytes)}`;
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 Mo';
  const mo = bytes / (1024 * 1024);
  if (mo < 1) return `${Math.max(1, Math.round(bytes / 1024))} Ko`;
  if (mo < 1000) return `${mo.toFixed(mo < 10 ? 1 : 0)} Mo`;
  return `${(mo / 1024).toFixed(2)} Go`;
}

const idleState: LaunchUIState = {
  active: false, instanceId: null, instanceName: '', stage: 'java_runtime',
  action: 'checking', currentBytes: 0, totalBytes: 0, overallPercent: 0,
  status: 'idle', windowDetected: false,
};

let state: LaunchUIState = { ...idleState };
const listeners = new Set<(s: LaunchUIState) => void>();

/** Horodatage du moment où le processus a réellement démarré ("running") —
 * utilisé pour calculer le temps de jeu écoulé quand il se termine. */
let runStartedAt: number | null = null;

let activeBehavior: PostLaunchBehavior | null = null;

function setState(patch: Partial<LaunchUIState>): void {
  state = { ...state, ...patch };
  listeners.forEach(l => l(state));
}

export function getLaunchState(): LaunchUIState {
  return state;
}

/** S'abonne aux changements d'état — appelé immédiatement avec l'état courant. */
export function subscribeLaunchState(cb: (s: LaunchUIState) => void): () => void {
  listeners.add(cb);
  cb(state);
  return () => listeners.delete(cb);
}

function computeOverallPercent(stage: LaunchStage, sub: number): number {
  const idx = stepOrder.indexOf(stage);
  if (idx < 0) return state.overallPercent;
  return Math.min(100, ((idx + Math.min(1, Math.max(0, sub))) / stepOrder.length) * 100);
}

void onLaunchProgress(payload => {
  if (state.instanceId !== payload.instance_id) return;
  const stage = payload.stage as LaunchStage;
  const sub = payload.total_bytes > 0 ? payload.current_bytes / payload.total_bytes : 0;
  setState({
    stage,
    action: payload.action === 'downloading' ? 'downloading' : 'checking',
    currentBytes: payload.current_bytes,
    totalBytes: payload.total_bytes,
    overallPercent: computeOverallPercent(stage, sub),
  });
});

void listen<{ instance_id: string }>('game-window-detected', event => {
  if (state.instanceId === event.payload.instance_id) {
    setState({ windowDetected: true });
  }
});

onGameExited(async (instanceId, exitCode) => {
  {
    const name = getInstanceById(instanceId)?.name ?? instanceId;
    const duration = runStartedAt !== null ? ` — durée de la session : ${formatDuration(Date.now() - runStartedAt)}` : '';
    addSeparator('end', `Fermeture de « ${name} » — code de sortie ${exitCode}${duration}`);
  }
  // Cumule le temps de jeu écoulé sur CETTE session, avant de réinitialiser
  // l'état — que la fin soit naturelle (le joueur quitte le jeu) ou forcée
  // (bouton Terminer / kill_game_process, qui déclenche aussi cet événement
  // une fois le processus effectivement tué côté Rust).
  //
  // Important : on ATTEND que la mise à jour soit appliquée avant setState(),
  // pour que les abonnés (ex: page détail d'instance) qui se re-rendent en
  // réaction à cet événement affichent déjà les stats à jour, sans course.
  if (runStartedAt !== null) {
    const elapsedMinutes = (Date.now() - runStartedAt) / 60000;
    const current = getInstanceById(instanceId);
    if (current && elapsedMinutes > 0) {
      await updateInstance(instanceId, {
        playTimeMinutes: (current.playTimeMinutes ?? 0) + elapsedMinutes,
      });
    }
    runStartedAt = null;
  }

  if (state.instanceId === instanceId) {
    setState({ ...idleState });
  }

  if (activeBehavior === 'background') {
    try {
      await invoke('show_main_window');
      // L'interface est de retour : on recharge la liste de skins.
      reloadSkinCacheAfterUnload();
    } catch (e) { console.warn('Impossible de réafficher la fenêtre :', e); }
  }
  activeBehavior = null;
});

/** Démarre le lancement complet d'une instance et pilote l'état global. */
export async function startLaunch(instance: Instance, account: LaunchAccount): Promise<void> {
  if (state.active) {
    throw new Error('Une instance est déjà en cours de lancement ou d\'exécution.');
  }

  addSeparator('start', `Lancement de « ${instance.name} » — ${describeInstance(instance)} — ${new Date().toLocaleString('fr-FR')}`);
  addLauncherLog(`Lancement demandé pour « ${instance.name} » (${describeInstance(instance)}) avec le compte ${account.playerName} (${account.userType === 'msa' ? 'Microsoft' : 'hors-ligne'})`);
  addLauncherLog(`RAM : ${instance.ramMinMB ?? 512}–${instance.ramMaxMB ?? instance.ramMB ?? 4096} Mo — arguments JVM personnalisés : ${(instance.jvmArgs ?? []).length}`);

  stepOrder = instance.modLoader === 'forge' || instance.modLoader === 'neoforge' ? FORGE_STEPS : BASE_STEPS;
  setState({
    active: true,
    instanceId: instance.id,
    instanceName: instance.name,
    stage: 'java_runtime',
    currentBytes: 0,
    totalBytes: 0,
    overallPercent: 0,
    status: 'downloading',
  });

  try {
    await orchestratorLaunch(instance, account);
    runStartedAt = Date.now();

    // Incrémente le compteur de lancements et met à jour "Dernière session"
    // uniquement une fois le processus réellement démarré (pas en cas
    // d'échec de téléchargement ou d'annulation avant ce point). On attend
    // que la mutation soit appliquée AVANT setState(), pour que les abonnés
    // (page détail, etc.) affichent déjà les stats à jour dès leur re-render.
    const current = getInstanceById(instance.id);
    await updateInstance(instance.id, {
      launchCount: (current?.launchCount ?? 0) + 1,
      lastPlayed: new Date().toISOString(),
    });

    setState({ stage: 'running', status: 'running', overallPercent: 100 });
    addLauncherLog(`Instance « ${instance.name} » démarrée — le jeu est en cours d'exécution`);

    if (appState.consoleAutoSwitch) {
      addLauncherLog('Bascule automatique vers l\'onglet Console (paramètre activé)');
      window.dispatchEvent(new CustomEvent('xoe:navigate', { detail: 'console' }));
    }

    // Applique le comportement choisi dans Paramètres → Après le lancement
    // d'un jeu, une seule fois, dès que le processus a réellement démarré.
    activeBehavior = appState.postLaunchBehavior;
    try {
      const labels: Record<string, string> = { close: 'fermeture du launcher', background: 'mise en arrière-plan du launcher', keep_open: 'launcher laissé ouvert' };
      addLauncherLog(`Comportement après lancement : ${labels[appState.postLaunchBehavior] ?? appState.postLaunchBehavior}`);
      await invoke('apply_post_launch_behavior', { behavior: appState.postLaunchBehavior });
      // Launcher mis en arrière-plan (fenêtre masquée) : l'interface n'est plus
      // affichée, on décharge la liste de skins pour libérer la mémoire.
      if (appState.postLaunchBehavior === 'background') unloadSkinCache();
    } catch (e) {
      console.warn('Impossible d\'appliquer le comportement post-lancement :', e);
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (message.includes('__CANCELLED__')) {
      addLauncherLog('Lancement annulé par l\'utilisateur', 'warn');
      addSeparator('end', `Lancement de « ${instance.name} » annulé`);
      setState({ ...idleState });
      return;
    }
    addLauncherLog(`Échec du lancement : ${message}`, 'error');
    addSeparator('end', `Lancement de « ${instance.name} » interrompu (erreur)`);
    setState({ ...idleState });
    throw e;
  }
}

/**
 * Bouton Annuler / Terminer selon la phase :
 * - pendant le téléchargement : annulation coopérative côté Rust
 * - une fois le jeu lancé ("running") : termine le processus (kill)
 */
export async function cancelOrTerminateLaunch(): Promise<void> {
  if (!state.instanceId) return;

  if (state.status === 'running') {
    // Ne PAS réinitialiser l'état ici : killRunningInstance() provoque la
    // fin du processus côté Rust, qui émettra "game-exited" — c'est ce
    // handler qui enregistre le temps de jeu écoulé puis réinitialise l'état.
    // Le réinitialiser prématurément ici ferait perdre cette dernière session.
    addLauncherLog('Arrêt forcé du jeu demandé par l\'utilisateur', 'warn');
    await killRunningInstance();
  } else {
    addLauncherLog('Annulation du lancement demandée…', 'warn');
    try {
      await invoke('cancel_launch', { instanceId: state.instanceId });
    } catch (e) {
      console.warn('Échec de la demande d\'annulation :', e);
    }
  }
}
