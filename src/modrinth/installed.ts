// ============================================================
//  XoeLauncher — modrinth/installed.ts
//  Analyse du contenu d'une instance (mods / packs de ressources / shaders) :
//  empreinte SHA-1 de chaque fichier, puis identification auprès de Modrinth.
//  Sert au popup de téléchargement, aux boutons « Installé » de la recherche
//  et aux étiquettes Modrinth de l'onglet Contenu d'une instance.
// ============================================================
import { invoke } from '@tauri-apps/api/core';
import { getProjects, versionsFromHashes } from './api';
import type { Instance } from '../types';

/** Version Modrinth réduite à ce dont le launcher a besoin (gardée sur disque). */
export interface MiniVersion { id: string; project_id: string; version_number: string; }
export interface MiniProject { title: string; icon_url: string | null; }

export interface ScannedFile {
  filename: string;
  sha1: string;
  /** Version Modrinth correspondant au fichier (null : fichier inconnu de Modrinth ou hors-ligne). */
  version: MiniVersion | null;
  /** Projet Modrinth du fichier (titre, icône) quand il est connu. */
  project: MiniProject | null;
}

// ─── Mémoire persistante des labels Modrinth ─────────────────
// Un fichier est identifié par son empreinte SHA-1 : tant que l'empreinte ne change pas, son identité
// Modrinth ne change pas. On ne réinterroge donc l'API que pour les empreintes nouvelles (fichier
// ajouté ou modifié). Un fichier « inconnu de Modrinth » est revérifié au bout de 24 h.
const HASH_KEY = 'xoe.mr.hashes.v1';
const PROJ_KEY = 'xoe.mr.projects.v1';
const NEG_TTL = 24 * 3600_000;
const PROJ_TTL = 7 * 24 * 3600_000;
const MAX_ENTRIES = 6000;

type HashEntry = { at: number; v: MiniVersion | null };
type ProjEntry = { at: number; p: MiniProject };

function loadStore<T>(key: string): Record<string, T> {
  try { return JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, T>; } catch { return {}; }
}
function saveStore<T>(key: string, data: Record<string, T & { at: number }>): void {
  try {
    const keys = Object.keys(data);
    if (keys.length > MAX_ENTRIES) {
      keys.sort((a, b) => data[a]!.at - data[b]!.at).slice(0, keys.length - MAX_ENTRIES).forEach(k => delete data[k]);
    }
    localStorage.setItem(key, JSON.stringify(data));
  } catch { /* stockage plein ou indisponible : on continue sans mémoire */ }
}

async function identify(files: { filename: string; sha1: string }[]): Promise<ScannedFile[]> {
  const hashes = loadStore<HashEntry>(HASH_KEY);
  const projects = loadStore<ProjEntry>(PROJ_KEY);
  const now = Date.now();

  // 1) Empreintes à (re)vérifier : nouvelles, ou « inconnues » depuis plus de 24 h.
  const todo = [...new Set(files.map(f => f.sha1))].filter(h => {
    const e = hashes[h];
    return !e || (e.v === null && now - e.at > NEG_TTL);
  });
  if (todo.length > 0) {
    try {
      for (let i = 0; i < todo.length; i += 400) {
        const chunk = todo.slice(i, i + 400);
        const found = await versionsFromHashes(chunk);
        for (const h of chunk) {
          const v = found[h];
          hashes[h] = { at: now, v: v ? { id: v.id, project_id: v.project_id, version_number: v.version_number } : null };
        }
      }
    } catch (e) { console.warn('Identification Modrinth impossible :', e); }
    saveStore(HASH_KEY, hashes);
  }

  // 2) Infos des projets (titre, icône) manquantes ou anciennes.
  const need = [...new Set(files.map(f => hashes[f.sha1]?.v?.project_id).filter((x): x is string => !!x))]
    .filter(id => !projects[id] || now - projects[id]!.at > PROJ_TTL);
  if (need.length > 0) {
    try {
      for (let i = 0; i < need.length; i += 50) {
        for (const p of await getProjects(need.slice(i, i + 50))) {
          projects[p.id] = { at: now, p: { title: p.title, icon_url: p.icon_url ?? null } };
        }
      }
      saveStore(PROJ_KEY, projects);
    } catch (e) { console.warn('Infos des projets Modrinth indisponibles :', e); }
  }

  return files.map(f => {
    const v = hashes[f.sha1]?.v ?? null;
    return { filename: f.filename, sha1: f.sha1, version: v, project: v ? projects[v.project_id]?.p ?? null : null };
  });
}

export interface InstalledEntry { filenames: string[]; versionIds: string[]; }
/** project_id → fichiers installés pour ce projet. */
export type InstalledMap = Map<string, InstalledEntry>;

const TTL = 30_000;
const cache = new Map<string, { at: number; promise: Promise<ScannedFile[]> }>();

const keyOf = (inst: Instance, folder: string): string => `${inst.gameDir}|${folder}`;

/** Analyse un dossier d'instance. Résultat gardé 30 s ; `fresh` force une nouvelle analyse. */
export function scanInstance(inst: Instance, folder: string, fresh = false): Promise<ScannedFile[]> {
  if (!inst.gameDir) return Promise.resolve([]);
  const key = keyOf(inst, folder);
  const hit = cache.get(key);
  if (hit && !fresh && Date.now() - hit.at < TTL) return hit.promise;

  const promise = (async (): Promise<ScannedFile[]> => {
    const files = await invoke<{ filename: string; sha1: string }[]>('modrinth_hash_dir', { gameDir: inst.gameDir, subfolder: folder });
    if (files.length === 0) return [];
    return identify(files);
  })();
  const entry = { at: Date.now(), promise };
  cache.set(key, entry);
  promise.catch(() => { if (cache.get(key) === entry) cache.delete(key); });
  return promise;
}

/** À appeler après toute modification du dossier (téléchargement, suppression, ajout). */
export function invalidateScan(inst: Instance, folder: string): void {
  cache.delete(keyOf(inst, folder));
}

export function toProjectMap(files: ScannedFile[]): InstalledMap {
  const map: InstalledMap = new Map();
  for (const f of files) {
    if (!f.version) continue;
    const e = map.get(f.version.project_id) ?? { filenames: [], versionIds: [] };
    e.filenames.push(f.filename); e.versionIds.push(f.version.id);
    map.set(f.version.project_id, e);
  }
  return map;
}

/** Même chose, sans lever d'erreur (dossier illisible → rien d'installé). */
export async function installedProjects(inst: Instance, folder: string, fresh = false): Promise<InstalledMap> {
  try { return toProjectMap(await scanInstance(inst, folder, fresh)); }
  catch (e) { console.warn('Contenu installé illisible :', e); return new Map(); }
}

/** Émis quand un téléchargement Modrinth vient de modifier une instance. */
export const INSTALLED_EVENT = 'xoe:mr-installed';
