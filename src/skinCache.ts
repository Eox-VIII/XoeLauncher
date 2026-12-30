// ============================================================
//  XoeLauncher — skinCache.ts
//  Cache des aperçus de skins (liste "Mes skins" + skins par défaut).
//
//  - Le chargement démarre au lancement du launcher, en arrière-plan, quel que
//    soit l'onglet affiché (voir startSkinPreload dans main.ts).
//  - Si l'utilisateur ouvre l'onglet Comptes pendant le chargement, celui-ci
//    passe au premier plan (plus rapide) et la page affiche les aperçus au fur
//    et à mesure — sans jamais bloquer la navigation.
//  - Les aperçus restent en mémoire tant que l'interface du launcher est
//    affichée ; ils sont déchargés quand le launcher passe en arrière-plan
//    (instance lancée) ou est fermé (voir unloadSkinCache).
//
//  Performance : un SEUL viewer WebGL (hors écran) est réutilisé pour tous les
//  aperçus d'un lot, puis détruit ; le rendu est manuel (pas de boucle
//  d'animation) et le traitement cède régulièrement la main à l'interface
//  (requestIdleCallback en arrière-plan, setTimeout(0) au premier plan).
// ============================================================
import { invoke } from '@tauri-apps/api/core';
import { SkinViewer } from 'skinview3d';
import type { DefaultSkin, SkinEntry } from './types';
import { defaultSkinKey, loadDefaultSkins, resolveSkinUrl } from './defaultSkins';

// ─── Skins par défaut ────────────────────────────────────────

const SKIN_NAMES = ['alex','ari','efe','kai','makena','noor','steve','sunny','zuri'] as const;

export const DEFAULT_SKINS: DefaultSkin[] = [
  ...SKIN_NAMES.map(n => ({
    name: n.charAt(0).toUpperCase() + n.slice(1),
    variant: 'wide' as const,
    url: defaultSkinKey('wide', n),
  })),
  ...SKIN_NAMES.map(n => ({
    name: n.charAt(0).toUpperCase() + n.slice(1) + ' (Slim)',
    variant: 'slim' as const,
    url: defaultSkinKey('slim', n),
  })),
];

/** Taille des aperçus générés (px). */
export const SNAPSHOT_W = 88;
export const SNAPSHOT_H = 148;

// ─── État ────────────────────────────────────────────────────

export type SkinCacheChange =
  | { kind: 'default'; key: string }   // un aperçu de skin par défaut est prêt
  | { kind: 'user'; key: string }      // un aperçu de skin utilisateur est prêt
  | { kind: 'user-list' }              // la liste "Mes skins" a changé
  | { kind: 'progress' }               // compteur de progression mis à jour
  | { kind: 'reset' };                 // cache déchargé

/** Aperçus prêts : '' = échec de génération (l'UI affiche une icône de repli). */
const defaultSnaps = new Map<string, string>();   // url      -> data URL
const userSnaps    = new Map<string, string>();   // filename -> data URL
let userSkins: SkinEntry[] | null = null;         // null = pas encore listée
let userSkinsError: string | null = null;         // échec de lecture de la liste

const listeners = new Set<(c: SkinCacheChange) => void>();

/** Incrémentée à chaque déchargement : annule les chargements en cours. */
let generation = 0;
let running = false;
let foreground = false;
let lastUnloadAt = 0;

function emit(c: SkinCacheChange): void {
  listeners.forEach(cb => {
    try { cb(c); } catch (e) { console.warn('Listener skinCache en erreur :', e); }
  });
}

/** S'abonne aux changements du cache. Retourne une fonction de désabonnement. */
export function onSkinCacheChange(cb: (c: SkinCacheChange) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

// ─── Lecture ─────────────────────────────────────────────────

export function getDefaultSnapshot(url: string): string | undefined { return defaultSnaps.get(url); }
export function getUserSnapshot(filename: string): string | undefined { return userSnaps.get(filename); }
/** Liste des skins de l'utilisateur, ou null tant qu'elle n'a pas été lue. */
export function getUserSkins(): SkinEntry[] | null { return userSkins; }
/** Message d'erreur si la liste "Mes skins" n'a pas pu être lue, sinon null. */
export function getUserSkinsError(): string | null { return userSkinsError; }

/** Progression globale du chargement (liste utilisateur + skins par défaut). */
export function getSkinLoadProgress(): { done: number; total: number; loading: boolean } {
  const userTotal = userSkins?.length ?? 0;
  const userDone  = userSkins ? userSkins.filter(s => userSnaps.has(s.filename)).length : 0;
  return {
    done:    userDone + defaultSnaps.size,
    total:   userTotal + DEFAULT_SKINS.length,
    loading: running,
  };
}

/** true si tout est chargé (liste utilisateur lue + tous les aperçus prêts). */
function isFullyLoaded(): boolean {
  if (!userSkins) return false;
  if (defaultSnaps.size < DEFAULT_SKINS.length) return false;
  return userSkins.every(s => userSnaps.has(s.filename));
}

// ─── Priorité (arrière-plan / premier plan) ──────────────────

/** Premier plan = l'onglet Comptes est affiché : on charge plus vite. */
export function setSkinLoadForeground(value: boolean): void {
  foreground = value;
}

function yieldToUi(): Promise<void> {
  return new Promise(resolve => {
    if (foreground) { setTimeout(resolve, 0); return; }
    const ric = (window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    }).requestIdleCallback;
    if (ric) ric(() => resolve(), { timeout: 250 });
    else     setTimeout(resolve, 30);
  });
}

// ─── Génération des aperçus (un seul viewer réutilisé) ───────

interface Snapshotter {
  snap(skinUrl: string, slim: boolean): Promise<string>;
  dispose(): void;
}

function createSnapshotter(): Snapshotter {
  let canvas: HTMLCanvasElement | null = null;
  let viewer: SkinViewer | null = null;
  let failed = false;

  function ensure(): SkinViewer | null {
    if (viewer || failed) return viewer;
    try {
      // Le canvas doit être dans le DOM pour que WebGL fonctionne.
      canvas = document.createElement('canvas');
      canvas.width  = SNAPSHOT_W;
      canvas.height = SNAPSHOT_H;
      Object.assign(canvas.style, {
        position: 'fixed', left: '-9999px', top: '-9999px',
        width: `${SNAPSHOT_W}px`, height: `${SNAPSHOT_H}px`,
        opacity: '0', pointerEvents: 'none',
      });
      document.body.appendChild(canvas);

      viewer = new SkinViewer({
        canvas,
        width: SNAPSHOT_W,
        height: SNAPSHOT_H,
        renderPaused: true,           // rendu manuel : aucune boucle d'animation
        preserveDrawingBuffer: true,  // toDataURL() fiable juste après render()
      });
      viewer.controls.enabled = false;
      viewer.animation = null;
      viewer.renderer.setClearAlpha(0);
      viewer.renderer.setClearColor(0x000000, 0);

      // Angle légèrement de 3/4
      viewer.camera.position.set(18, 6, 30);
      viewer.camera.lookAt(0, 0, 0);
      viewer.camera.updateProjectionMatrix();
    } catch (e) {
      console.warn('Impossible de créer le viewer d\'aperçus de skins :', e);
      failed = true;
      dispose();
    }
    return viewer;
  }

  function dispose(): void {
    try { viewer?.dispose(); } catch { /* ignoré */ }
    viewer = null;
    canvas?.remove();
    canvas = null;
  }

  return {
    async snap(skinUrl, slim) {
      const v = ensure();
      if (!v || !canvas) return '';
      try {
        await v.loadSkin(skinUrl, { model: slim ? 'slim' : 'default' });
        v.render();
        return canvas.toDataURL('image/png');
      } catch {
        return '';
      }
    },
    dispose,
  };
}

// ─── Chargement ──────────────────────────────────────────────

async function loadAll(gen: number): Promise<void> {
  const snapshotter = createSnapshotter();
  const cancelled = () => gen !== generation;

  try {
    // 1. Skins de l'utilisateur (liste + aperçus), prioritaires : peu nombreux.
    await loadUserSkinsInternal(gen, snapshotter, false);
    if (cancelled()) return;

    // 2. Skins par défaut — chargés même si la liste est repliée dans l'UI.
    //    Ils viennent du client.jar de Mojang (voir defaultSkins.ts) ; en cas
    //    d'échec (hors-ligne…), l'interface affiche l'icône de repli.
    const haveDefaults = await loadDefaultSkins();
    if (cancelled()) return;
    for (const s of DEFAULT_SKINS) {
      if (cancelled()) return;
      if (defaultSnaps.has(s.url)) continue;
      await yieldToUi();
      if (cancelled()) return;
      const img = haveDefaults ? await snapshotter.snap(resolveSkinUrl(s.url), s.variant === 'slim') : '';
      if (cancelled()) return;
      defaultSnaps.set(s.url, img);
      emit({ kind: 'default', key: s.url });
      emit({ kind: 'progress' });
    }
  } finally {
    snapshotter.dispose();
  }
}

async function loadUserSkinsInternal(
  gen: number,
  snapshotter: Snapshotter,
  invalidate: boolean,
): Promise<void> {
  const cancelled = () => gen !== generation;

  let list: SkinEntry[] = [];
  let error: string | null = null;
  try {
    list = await invoke<SkinEntry[]>('list_skins');
  } catch (e) {
    console.warn('Impossible de lister les skins :', e);
    error = String(e);
  }
  if (cancelled()) return;
  userSkinsError = error;

  if (invalidate) userSnaps.clear();
  // Oublie les aperçus des skins qui n'existent plus.
  const names = new Set(list.map(s => s.filename));
  for (const k of [...userSnaps.keys()]) if (!names.has(k)) userSnaps.delete(k);

  userSkins = list;
  emit({ kind: 'user-list' });
  emit({ kind: 'progress' });

  for (const s of list) {
    if (cancelled()) return;
    if (userSnaps.has(s.filename)) continue;
    await yieldToUi();
    if (cancelled()) return;

    let img = '';
    try {
      const b64: string = await invoke('read_file_base64', { path: s.path });
      if (cancelled()) return;
      img = await snapshotter.snap(`data:image/png;base64,${b64}`, false);
    } catch { /* fichier illisible : icône de repli */ }
    if (cancelled()) return;

    userSnaps.set(s.filename, img);
    emit({ kind: 'user', key: s.filename });
    emit({ kind: 'progress' });
  }
}

/**
 * Démarre (si besoin) le chargement des aperçus. Sans effet si tout est déjà
 * chargé ou si un chargement est en cours — on peut donc l'appeler sans risque
 * à chaque entrée dans l'onglet Comptes, au démarrage ou au retour de focus.
 */
export function startSkinPreload(): void {
  if (running || isFullyLoaded()) return;
  running = true;
  const gen = generation;
  void loadAll(gen)
    .catch(e => console.warn('Échec du chargement des skins :', e))
    .finally(() => {
      // Un déchargement a pu démarrer un autre cycle entre-temps.
      if (gen === generation) { running = false; emit({ kind: 'progress' }); }
    });
}

/**
 * Recharge la liste "Mes skins" (après ajout / suppression / enregistrement).
 * `invalidate` : jette aussi les aperçus existants (le contenu d'un fichier a
 * pu être remplacé sous le même nom). Les skins par défaut ne sont pas touchés.
 */
export async function reloadUserSkins(invalidate = false): Promise<void> {
  const gen = generation;
  const snapshotter = createSnapshotter();
  try {
    await loadUserSkinsInternal(gen, snapshotter, invalidate);
  } finally {
    snapshotter.dispose();
  }
}

/**
 * Décharge tous les aperçus et interrompt tout chargement en cours — à appeler
 * quand l'interface n'est plus affichée (launcher en arrière-plan, fermeture).
 */
export function unloadSkinCache(): void {
  generation++;
  running = false;
  lastUnloadAt = Date.now();
  defaultSnaps.clear();
  userSnaps.clear();
  userSkins = null;
  userSkinsError = null;
  emit({ kind: 'reset' });
}

/** Relance le chargement quand l'interface réapparaît (focus), en ignorant un
 * focus parasite juste après un déchargement volontaire. */
export function resumeSkinPreloadOnFocus(): void {
  if (Date.now() - lastUnloadAt < 1500) return;
  startSkinPreload();
}

/** Relance le chargement après un déchargement : quand la fenêtre est ré-affichée. */
export function reloadSkinCacheAfterUnload(): void {
  startSkinPreload();
}
