// ============================================================
//  XoeLauncher — oldImport.ts
//  Import des données de l'ancienne version de XoeLauncher
//  (dossier <utilisateur>/.xoelauncher : instances, skins, paramètres).
// ============================================================
import { invoke } from '@tauri-apps/api/core';
import { appState, setState } from './state';
import { saveConfig } from './config';
import { getInstances, saveInstance } from './instances';
import { reloadUserSkins } from './skinCache';
import type { Instance, ModLoader, PostLaunchBehavior } from './types';

export interface OldInstance {
  id: string; name: string; minecraftVersion: string; modLoader: string; modLoaderVersion: string;
  gameDir: string; ramMin: number | null; ramMax: number | null; javaPath: string; extraArgs: string;
  createdAt: string; launchCount: number; iconFile: string | null; gameDirInsideRoot: boolean;
}
export interface OldSkin { filename: string; name: string; }
export interface OldScan {
  path: string; instances: OldInstance[]; skins: OldSkin[];
  settings: Record<string, unknown> | null;
}

/** Réglages de l'ancienne version pouvant être repris tels quels. */
export interface ImportableSetting {
  key: 'close_on_launch' | 'default_ram';
  label: string;
  value: string;
}

export const detectOldLauncher = (): Promise<string | null> => invoke('detect_old_launcher');
export const scanOldLauncher   = (path: string): Promise<OldScan> => invoke('scan_old_launcher', { path });
export const deleteOldLauncher = (path: string): Promise<void> => invoke('delete_old_launcher', { path });

/** Liste les paramètres de l'ancien launcher compatibles avec cette version. */
export function importableSettings(scan: OldScan): ImportableSetting[] {
  const s = scan.settings ?? {};
  const out: ImportableSetting[] = [];
  if (typeof s['close_on_launch'] === 'boolean') {
    out.push({
      key: 'close_on_launch',
      label: 'Comportement après le lancement',
      value: s['close_on_launch'] ? 'Fermer le launcher' : 'Garder ouvert',
    });
  }
  if (typeof s['default_ram'] === 'number' && s['default_ram'] >= 512) {
    out.push({ key: 'default_ram', label: 'RAM maximale par défaut des instances', value: `${s['default_ram']} Mo` });
  }
  return out;
}

export interface ImportSelection {
  instanceIds: string[];
  skinFiles: string[];
  settingKeys: ImportableSetting['key'][];
}

export interface ImportReport {
  instancesImported: number;
  instancesSkipped: string[];    // « nom (raison) »
  skinsAdded: number;
  skinsTotal: number;
  settingsApplied: string[];
  errors: string[];
}

const LOADERS: ModLoader[] = ['vanilla', 'fabric', 'forge', 'quilt', 'neoforge'];

function slugify(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** Convertit une ancienne instance en instance de cette version (sans icône). */
export function convertInstance(old: OldInstance, id: string, favorite: boolean, minecraftDir: string): Instance {
  const loader = LOADERS.find(l => l === old.modLoader.toLowerCase()) ?? 'vanilla';
  const created = old.createdAt ? new Date(old.createdAt) : null;
  const gameDir = old.gameDir.trim()
    ? old.gameDir
    : `${minecraftDir.replace(/[\\/]+$/, '')}/instances/${slugify(old.name) || id}`;
  const args = old.extraArgs.trim().split(/\s+/).filter(Boolean);

  const inst: Instance = {
    id,
    name: old.name,
    minecraftVersion: old.minecraftVersion,
    modLoader: loader,
    favorite,
    createdAt: created && !isNaN(created.getTime()) ? created.toISOString() : new Date().toISOString(),
    gameDir,
    launchCount: old.launchCount,
  };
  if (loader !== 'vanilla' && old.modLoaderVersion) inst.modLoaderVersion = old.modLoaderVersion;
  if (old.ramMin) inst.ramMinMB = old.ramMin;
  if (old.ramMax) inst.ramMaxMB = old.ramMax;
  if (args.length) inst.jvmArgs = args;
  return inst;
}

export async function runImport(scan: OldScan, sel: ImportSelection): Promise<ImportReport> {
  const report: ImportReport = {
    instancesImported: 0, instancesSkipped: [], skinsAdded: 0, skinsTotal: sel.skinFiles.length,
    settingsApplied: [], errors: [],
  };
  const favorites = new Set(
    Array.isArray(scan.settings?.['instance_favorites'])
      ? (scan.settings!['instance_favorites'] as unknown[]).filter((x): x is string => typeof x === 'string')
      : [],
  );

  // ── Instances ──
  if (sel.instanceIds.length > 0) {
    const minecraftDir = await invoke<string>('get_minecraft_dir').catch(() => '');
    for (const old of scan.instances.filter(i => sel.instanceIds.includes(i.id))) {
      try {
        if (!old.minecraftVersion) { report.instancesSkipped.push(`${old.name} (version de Minecraft manquante)`); continue; }
        if (getInstances().some(i => i.id === old.id)) { report.instancesSkipped.push(`${old.name} (déjà importée)`); continue; }

        const inst = convertInstance(old, old.id, favorites.has(old.id), minecraftDir);
        if (old.iconFile) {
          const ext = (old.iconFile.split('.').pop() || 'png').toLowerCase();
          const dest = `${inst.id}-icon.${ext}`;
          await invoke('import_old_instance_icon', { root: scan.path, iconFile: old.iconFile, destFilename: dest });
          inst.icon = dest;
          inst.iconPosition = { x: 50, y: 50 };
          inst.pixelated = true;
        }
        await saveInstance(inst);
        report.instancesImported++;
      } catch (e) {
        report.errors.push(`Instance « ${old.name} » : ${String(e)}`);
      }
    }
  }

  // ── Skins ──
  if (sel.skinFiles.length > 0) {
    try {
      report.skinsAdded = await invoke<number>('import_old_skins', { root: scan.path, filenames: sel.skinFiles });
      await reloadUserSkins(true);
    } catch (e) {
      report.errors.push(`Skins : ${String(e)}`);
    }
  }

  // ── Paramètres ──
  if (sel.settingKeys.length > 0) {
    const s = scan.settings ?? {};
    for (const item of importableSettings(scan).filter(i => sel.settingKeys.includes(i.key))) {
      if (item.key === 'close_on_launch') {
        const behavior: PostLaunchBehavior = s['close_on_launch'] ? 'close' : 'keep_open';
        setState({ postLaunchBehavior: behavior });
      } else if (item.key === 'default_ram') {
        const ram = s['default_ram'] as number;
        const d = appState.instanceDefaults;
        setState({ instanceDefaults: { ...d, ramMaxMB: ram, ramMinMB: Math.min(d.ramMinMB, ram) } });
      }
      report.settingsApplied.push(`${item.label} : ${item.value}`);
    }
    try { await saveConfig(); } catch (e) { report.errors.push(`Paramètres : ${String(e)}`); }
  }
  return report;
}
