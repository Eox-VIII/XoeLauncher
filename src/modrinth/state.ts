// ============================================================
//  XoeLauncher — modrinth/state.ts
//  État de l'onglet Modrinth conservé pendant la session : filtres de
//  recherche, projet affiché, instance « cible ». Permet de quitter la page
//  (autre onglet du launcher) et de la retrouver telle quelle.
// ============================================================
import { getInstanceById } from '../instances';
import type { Instance } from '../types';
import type { ProjectKind, SearchIndex } from './api';

export type ProjectTab = 'description' | 'gallery' | 'changelog' | 'versions';

export interface BrowseState {
  kind: ProjectKind;
  query: string;
  index: SearchIndex;
  perPage: number;
  page: number;                 // 1-based
  gameVersions: string[];
  loaders: string[];
  categories: string[];
  environment: ('client' | 'server')[];
  openSource: boolean;
  showAllVersions: boolean;
  layout: 'list' | 'gallery';
}

export type ModrinthView =
  | { type: 'browse' }
  | { type: 'project'; slug: string; tab: ProjectTab; versionId?: string }
  | { type: 'user'; username: string };

function freshBrowse(): BrowseState {
  return {
    kind: 'mod', query: '', index: 'relevance', perPage: 20, page: 1,
    gameVersions: [], loaders: [], categories: [], environment: [], openSource: false,
    showAllVersions: false, layout: 'list',
  };
}

export const mrState = {
  browse: freshBrowse(),
  view: { type: 'browse' } as ModrinthView,
  /** Pile des vues précédentes (bouton Retour). */
  history: [] as ModrinthView[],
  /** Instance pour laquelle l'utilisateur cherche du contenu (venu d'un onglet d'instance). */
  targetInstanceId: null as string | null,
  scrollTop: 0,
  /** Page d'instance à rouvrir quand on quitte un projet ouvert depuis son étiquette « Modrinth ». */
  returnTo: null as { instanceId: string; tab: string } | null,
};

export function resetFilters(): void {
  const b = mrState.browse;
  b.query = ''; b.page = 1; b.gameVersions = []; b.loaders = []; b.categories = [];
  b.environment = []; b.openSource = false;
}

/** Loaders de Modrinth acceptés par un loader d'instance (Quilt charge aussi les mods Fabric). */
export function loadersForInstance(loader: Instance['modLoader']): string[] {
  if (loader === 'vanilla') return [];
  return loader === 'quilt' ? ['quilt', 'fabric'] : [loader];
}

/** Les modpacks et les plugins ne dépendent pas d'une instance : le ciblage y est suspendu. */
export function kindUsesInstance(kind: ProjectKind): boolean {
  return kind !== 'modpack' && kind !== 'plugin';
}

/** Instance ciblée, si le sous-onglet courant s'y prête. */
export function activeTarget(): Instance | null {
  if (!mrState.targetInstanceId || !kindUsesInstance(mrState.browse.kind)) return null;
  return getInstanceById(mrState.targetInstanceId) ?? null;
}

/** Préremplit (ou vide, pour modpacks / plugins) les filtres selon l'instance ciblée. */
export function applyInstanceFilters(kind: ProjectKind): void {
  const inst = mrState.targetInstanceId ? getInstanceById(mrState.targetInstanceId) : null;
  if (!inst) return;
  const b = mrState.browse;
  if (!kindUsesInstance(kind)) { b.gameVersions = []; b.loaders = []; return; }
  b.gameVersions = [inst.minecraftVersion];
  b.loaders = kind === 'mod' ? loadersForInstance(inst.modLoader) : [];
}

/** Ouvre l'onglet Modrinth avec les filtres d'une instance déjà remplis. */
export function openModrinthForInstance(instance: Instance, kind: ProjectKind): void {
  const b = mrState.browse;
  b.kind = kind;
  resetFilters();
  mrState.targetInstanceId = instance.id;
  applyInstanceFilters(kind);
  mrState.view = { type: 'browse' };
  mrState.history = [];
  mrState.returnTo = null;
  window.dispatchEvent(new CustomEvent('xoe:navigate', { detail: 'modrinth' }));
}

/** Ouvre directement la page d'un projet Modrinth (lien interne d'une description). */
export function openModrinthProject(slug: string, returnTo?: { instanceId: string; tab: string }): void {
  if (returnTo) { mrState.history = []; mrState.returnTo = returnTo; }
  else if (mrState.view.type === 'project') mrState.history.push(mrState.view);
  else mrState.history.push({ type: 'browse' });
  mrState.view = { type: 'project', slug, tab: 'description' };
  window.dispatchEvent(new CustomEvent('xoe:navigate', { detail: 'modrinth' }));
}
