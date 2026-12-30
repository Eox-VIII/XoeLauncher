// ============================================================
//  XoeLauncher — capes.ts
//  Capes du compte Minecraft : récupération (API Mojang via Rust), activation,
//  et aperçus 3D statiques (vue de dos) pour la liste de l'onglet Comptes.
// ============================================================
import { invoke } from '@tauri-apps/api/core';
import { SkinViewer } from 'skinview3d';
import { refreshAccount } from './auth';
import { saveConfig } from './config';
import { appState } from './state';
import type { Account } from './types';

export interface Cape { id: string; alias: string; url: string; active: boolean; }
export type CapeMode = 'cape' | 'elytra';

export const CAPE_SNAP_W = 88;
export const CAPE_SNAP_H = 148;

/** Nom lisible d'une cape à partir de son alias Mojang (« Minecon2016 » → « Minecon 2016 »). */
export function capeLabel(c: Cape): string {
  const a = (c.alias || '').trim();
  if (!a) return 'Cape';
  return a.replace(/([a-z])([A-Z0-9])/g, '$1 $2').replace(/([0-9])([A-Za-z])/g, '$1 $2');
}

// ─── Récupération / activation ───────────────────────────────

const isAuthError = (e: unknown): boolean => /HTTP 40[13]/.test(String(e));

/** Exécute `call` (le backend ajoute lui-même le jeton du compte) ; sur 401/403 rafraîchit le jeton et réessaie une fois. */
async function withToken<T>(account: Account, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (e) {
    if (!isAuthError(e)) throw e;
    const refreshed = await refreshAccount(account);
    if (!refreshed) throw new Error('Session expirée : reconnectez-vous à ce compte.');
    await saveConfig();
    return await call();
  }
}

export function fetchCapes(account: Account): Promise<Cape[]> {
  return withToken(account, () => invoke<Cape[]>('fetch_capes', { accountId: account.id }));
}

/** Active la cape `capeId` (ou aucune si null) et met à jour le compte local. Renvoie la liste à jour. */
export async function applyCape(account: Account, capeId: string | null): Promise<Cape[]> {
  const list = await withToken(account, () =>
    invoke<Cape[]>('set_active_cape', { accountId: account.id, capeId }));
  const active = list.find(c => c.active);
  // Le jeton a pu être rafraîchi (objet de compte remplacé) : on met à jour l'exemplaire courant.
  const current = appState.accounts.find(a => a.id === account.id) ?? account;
  current.capeUrl = active?.url;
  await saveConfig();
  return list;
}

// ─── Aperçus statiques ───────────────────────────────────────

const snaps = new Map<string, string>();
export const capeSnapKey = (skinUrl: string, capeUrl: string | null, mode: CapeMode): string =>
  `${skinUrl.length > 200 ? skinUrl.length + skinUrl.slice(-40) : skinUrl}|${capeUrl ?? 'none'}|${capeUrl ? mode : 'x'}`;
export const getCapeSnapshot = (key: string): string | undefined => snaps.get(key);
export function clearCapeSnapshots(): void { snaps.clear(); }

export interface CapeSnapshotter {
  snap(skinUrl: string, slim: boolean, capeUrl: string | null, mode: CapeMode): Promise<string>;
  dispose(): void;
}

/** Un seul viewer hors écran, rendu manuel, caméra derrière le joueur. */
export function createCapeSnapshotter(): CapeSnapshotter {
  let canvas: HTMLCanvasElement | null = null;
  let viewer: SkinViewer | null = null;
  let failed = false;

  const ensure = (): SkinViewer | null => {
    if (viewer || failed) return viewer;
    try {
      canvas = document.createElement('canvas');
      canvas.width = CAPE_SNAP_W; canvas.height = CAPE_SNAP_H;
      Object.assign(canvas.style, {
        position: 'fixed', left: '-9999px', top: '-9999px',
        width: `${CAPE_SNAP_W}px`, height: `${CAPE_SNAP_H}px`, opacity: '0', pointerEvents: 'none',
      });
      document.body.appendChild(canvas);
      viewer = new SkinViewer({
        canvas, width: CAPE_SNAP_W, height: CAPE_SNAP_H, renderPaused: true, preserveDrawingBuffer: true,
      });
      viewer.controls.enabled = false;
      viewer.animation = null;
      viewer.renderer.setClearAlpha(0);
      viewer.renderer.setClearColor(0x000000, 0);
      // Vue de dos, légèrement de 3/4
      viewer.camera.position.set(-18, 6, -30);
      viewer.camera.lookAt(0, 0, 0);
      viewer.camera.updateProjectionMatrix();
    } catch (e) {
      console.warn('Impossible de créer le viewer d\'aperçus de capes :', e);
      failed = true;
      dispose();
    }
    return viewer;
  };

  const dispose = (): void => {
    try { viewer?.dispose(); } catch { /* ignoré */ }
    viewer = null;
    canvas?.remove();
    canvas = null;
  };

  return {
    async snap(skinUrl, slim, capeUrl, mode) {
      const v = ensure();
      if (!v || !canvas) return '';
      try {
        await v.loadSkin(skinUrl, { model: slim ? 'slim' : 'default' });
        if (capeUrl) await v.loadCape(capeUrl, { backEquipment: mode });
        else v.resetCape();
        v.render();
        const url = canvas.toDataURL('image/png');
        snaps.set(capeSnapKey(skinUrl, capeUrl, mode), url);
        return url;
      } catch {
        return '';
      }
    },
    dispose,
  };
}
