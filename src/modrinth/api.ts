// ============================================================
//  XoeLauncher — modrinth/api.ts
//  Accès à l'API Modrinth v2 (via le backend Rust, qui fixe le User-Agent
//  exigé par Modrinth) : recherche, projets, versions, étiquettes.
// ============================================================
import { invoke } from '@tauri-apps/api/core';

// ─── Types de projets ────────────────────────────────────────

/** Les six onglets de Modrinth (Mods, Resource Packs, Data Packs, Shaders, Modpacks, Plugins). */
export type ProjectKind = 'mod' | 'resourcepack' | 'datapack' | 'shader' | 'modpack' | 'plugin';

export const KINDS: { key: ProjectKind; label: string }[] = [
  { key: 'mod',          label: 'Mods' },
  { key: 'resourcepack', label: 'Packs de ressources' },
  { key: 'datapack',     label: 'Data Packs' },
  { key: 'shader',       label: 'Shaders' },
  { key: 'modpack',      label: 'Modpacks' },
  { key: 'plugin',       label: 'Plugins' },
];

export const KIND_SINGULAR: Record<ProjectKind, string> = {
  mod: 'mod', resourcepack: 'pack de ressources', datapack: 'data pack',
  shader: 'shader', modpack: 'modpack', plugin: 'plugin',
};

/** Sous-dossier d'instance où s'installe chaque type (absent = pas d'installation directe). */
export const INSTALL_FOLDER: Partial<Record<ProjectKind, string>> = {
  mod: 'mods', resourcepack: 'resourcepacks', shader: 'shaderpacks',
};

// ─── Modèles d'API ───────────────────────────────────────────

export interface SearchHit {
  project_id: string;
  project_type: string;
  slug: string;
  author: string;
  title: string;
  description: string;
  categories: string[];
  display_categories: string[];
  versions: string[];
  downloads: number;
  follows: number;
  icon_url: string | null;
  date_created: string;
  date_modified: string;
  latest_version?: string;
  license?: string;
  client_side: string;
  server_side: string;
  gallery?: string[];
  featured_gallery?: string | null;
  color?: number | null;
}

export interface SearchResponse {
  hits: SearchHit[];
  offset: number;
  limit: number;
  total_hits: number;
}

export interface GalleryImage {
  url: string;
  raw_url?: string;
  featured: boolean;
  title: string | null;
  description: string | null;
  created: string;
  ordering: number;
}

export interface Project {
  id: string;
  slug: string;
  project_type: string;
  team: string;
  title: string;
  description: string;
  body: string;
  categories: string[];
  additional_categories: string[];
  client_side: string;
  server_side: string;
  downloads: number;
  followers: number;
  icon_url: string | null;
  color: number | null;
  issues_url: string | null;
  source_url: string | null;
  wiki_url: string | null;
  discord_url: string | null;
  donation_urls: { id: string; platform: string; url: string }[];
  license: { id: string; name: string; url: string | null };
  published: string;
  updated: string;
  gallery: GalleryImage[];
  game_versions: string[];
  loaders: string[];
  versions: string[];
  status: string;
}

export interface VersionFile {
  hashes: { sha1: string; sha512: string };
  url: string;
  filename: string;
  primary: boolean;
  size: number;
  file_type?: string | null;
}

export interface VersionDependency {
  version_id: string | null;
  project_id: string | null;
  file_name: string | null;
  dependency_type: 'required' | 'optional' | 'incompatible' | 'embedded';
}

export interface Version {
  id: string;
  project_id: string;
  author_id: string;
  name: string;
  version_number: string;
  changelog: string | null;
  dependencies: VersionDependency[];
  game_versions: string[];
  version_type: 'release' | 'beta' | 'alpha';
  loaders: string[];
  featured: boolean;
  date_published: string;
  downloads: number;
  files: VersionFile[];
}

export interface TeamMember {
  team_id: string;
  role: string;
  ordering: number;
  user: { id: string; username: string; avatar_url: string | null; };
}

export interface CategoryTag { name: string; icon: string; project_type: string; header: string; }
export interface LoaderTag { name: string; icon: string; supported_project_types: string[]; }
export interface GameVersionTag { version: string; version_type: 'release' | 'snapshot' | 'alpha' | 'beta'; date: string; major: boolean; }

// ─── Requêtes ────────────────────────────────────────────────

function enc(v: string): string { return encodeURIComponent(v); }

export function apiGet<T>(path: string): Promise<T> {
  return invoke<T>('modrinth_request', { method: 'GET', path });
}
export function apiPost<T>(path: string, body: unknown): Promise<T> {
  return invoke<T>('modrinth_request', { method: 'POST', path, body });
}

/** Message lisible pour une erreur d'API. */
export function apiErrorMessage(e: unknown): string {
  const s = String(e);
  if (/HTTP 429/.test(s)) return 'Trop de requêtes envoyées à Modrinth : patientez quelques secondes puis réessayez.';
  if (/HTTP 404/.test(s)) return 'Introuvable sur Modrinth.';
  if (/HTTP 5\d\d/.test(s)) return 'Modrinth rencontre un problème temporaire. Réessayez dans un instant.';
  return s.replace(/^Error:\s*/, '');
}

export type SearchIndex = 'relevance' | 'downloads' | 'follows' | 'newest' | 'updated';

export function searchProjects(params: {
  query: string; facets: string[][]; index: SearchIndex; offset: number; limit: number;
}): Promise<SearchResponse> {
  const q = new URLSearchParams();
  if (params.query.trim()) q.set('query', params.query.trim());
  if (params.facets.length) q.set('facets', JSON.stringify(params.facets));
  q.set('index', params.index);
  q.set('offset', String(params.offset));
  q.set('limit', String(params.limit));
  return apiGet<SearchResponse>(`/search?${q.toString()}`);
}

const projectCache = new Map<string, Project>();

export async function getProject(idOrSlug: string): Promise<Project> {
  const hit = projectCache.get(idOrSlug);
  if (hit) return hit;
  const p = await apiGet<Project>(`/project/${enc(idOrSlug)}`);
  projectCache.set(p.id, p); projectCache.set(p.slug, p);
  return p;
}

export function getProjects(ids: string[]): Promise<Project[]> {
  return apiGet<Project[]>(`/projects?ids=${enc(JSON.stringify(ids))}`);
}

export function getProjectVersions(idOrSlug: string, filter?: { loaders?: string[]; gameVersions?: string[] }): Promise<Version[]> {
  const q = new URLSearchParams();
  if (filter?.loaders?.length) q.set('loaders', JSON.stringify(filter.loaders));
  if (filter?.gameVersions?.length) q.set('game_versions', JSON.stringify(filter.gameVersions));
  const qs = q.toString();
  return apiGet<Version[]>(`/project/${enc(idOrSlug)}/version${qs ? `?${qs}` : ''}`);
}

export function getVersion(id: string): Promise<Version> {
  return apiGet<Version>(`/version/${enc(id)}`);
}

export function getVersions(ids: string[]): Promise<Version[]> {
  return apiGet<Version[]>(`/versions?ids=${enc(JSON.stringify(ids))}`);
}

export function getProjectMembers(idOrSlug: string): Promise<TeamMember[]> {
  return apiGet<TeamMember[]>(`/project/${enc(idOrSlug)}/members`);
}

/** Retrouve les versions Modrinth correspondant à des empreintes SHA-1 de fichiers. */
export function versionsFromHashes(hashes: string[]): Promise<Record<string, Version>> {
  if (hashes.length === 0) return Promise.resolve({});
  return apiPost<Record<string, Version>>('/version_files', { hashes, algorithm: 'sha1' });
}

// ─── Étiquettes (catégories, loaders, versions du jeu) ───────

export interface Tags {
  categories: CategoryTag[];
  loaders: LoaderTag[];
  gameVersions: GameVersionTag[];
}

let tagsPromise: Promise<Tags> | null = null;

export function loadTags(): Promise<Tags> {
  if (!tagsPromise) {
    tagsPromise = Promise.all([
      apiGet<CategoryTag[]>('/tag/category'),
      apiGet<LoaderTag[]>('/tag/loader'),
      apiGet<GameVersionTag[]>('/tag/game_version'),
    ]).then(([categories, loaders, gameVersions]) => ({ categories, loaders, gameVersions }))
      .catch(e => { tagsPromise = null; throw e; });
  }
  return tagsPromise;
}

// ─── Classification des projets ──────────────────────────────

const FALLBACK_PLUGIN_LOADERS = ['paper', 'spigot', 'bukkit', 'folia', 'purpur', 'sponge', 'bungeecord', 'geyser', 'velocity', 'waterfall'];

/** Ordre d'affichage voulu : les loaders les plus courants d'abord. */
const LOADER_PRIORITY = ['fabric', 'forge', 'neoforge', 'quilt'];
export function sortLoaders(names: string[]): string[] {
  const rank = (n: string): number => { const i = LOADER_PRIORITY.indexOf(n); return i < 0 ? 99 : i; };
  return [...names].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/** Plugins : « Loader » (serveurs) et « Plateforme » (proxys), comme sur le site. */
const PLUGIN_PLATFORMS = ['bungeecord', 'geyser', 'velocity', 'waterfall'];
const PLUGIN_SERVER_ORDER = ['paper', 'spigot', 'bukkit', 'folia', 'purpur', 'sponge'];
export function pluginLoaderGroups(tags: Tags | null): { loaders: string[]; platforms: string[] } {
  const all = pluginLoaders(tags);
  const platforms = PLUGIN_PLATFORMS.filter(n => all.includes(n));
  const loaders = all.filter(n => !PLUGIN_PLATFORMS.includes(n));
  const rank = (n: string): number => { const i = PLUGIN_SERVER_ORDER.indexOf(n); return i < 0 ? 99 : i; };
  return { loaders: loaders.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)), platforms };
}

export type LoaderClass = 'mod' | 'datapack' | 'plugin' | 'other';
/** À quoi sert un loader : lance des mods, est un data pack, ou cible un serveur de plugins. */
export function loaderClass(name: string, tags: Tags | null): LoaderClass {
  if (name === 'datapack') return 'datapack';
  if (pluginLoaders(tags).includes(name)) return 'plugin';
  if (modLoaders(tags).includes(name)) return 'mod';
  return 'other';
}

export function pluginLoaders(tags: Tags | null): string[] {
  const fromTags = tags?.loaders.filter(l => l.supported_project_types.includes('plugin')).map(l => l.name) ?? [];
  return fromTags.length ? fromTags : FALLBACK_PLUGIN_LOADERS;
}

/** Loaders de mods : ceux qui supportent « mod » sans être des loaders de plugins ni « datapack ». */
export function modLoaders(tags: Tags | null): string[] {
  const plugin = new Set(pluginLoaders(tags));
  const fromTags = tags?.loaders
    .filter(l => l.supported_project_types.includes('mod') && !plugin.has(l.name) && l.name !== 'datapack')
    .map(l => l.name) ?? [];
  return sortLoaders(fromTags.length ? fromTags : ['fabric', 'forge', 'neoforge', 'quilt']);
}

export function loadersForKind(kind: ProjectKind, tags: Tags | null): string[] {
  switch (kind) {
    case 'mod':     return modLoaders(tags);
    case 'plugin':  return pluginLoaders(tags);
    case 'modpack': return sortLoaders(tags?.loaders.filter(l => l.supported_project_types.includes('modpack')).map(l => l.name) ?? ['fabric', 'forge', 'neoforge', 'quilt']);
    case 'shader':  return tags?.loaders.filter(l => l.supported_project_types.includes('shader')).map(l => l.name) ?? ['iris', 'optifine', 'canvas', 'vanilla'];
    default:        return [];
  }
}

/** Déduit l'onglet d'un projet à partir de son type d'API et de ses loaders. */
export function kindOfProject(projectType: string, loaders: string[], tags: Tags | null): ProjectKind {
  if (projectType === 'datapack' || projectType === 'plugin') return projectType;
  if (projectType !== 'mod') return projectType as ProjectKind;
  if (loaders.length && loaders.every(l => l === 'datapack')) return 'datapack';
  const plugin = new Set(pluginLoaders(tags));
  if (loaders.length && loaders.every(l => plugin.has(l))) return 'plugin';
  return 'mod';
}

/** Type de catégories de l'API correspondant à un onglet. */
export function categoryProjectType(kind: ProjectKind): string {
  return kind === 'datapack' || kind === 'plugin' ? 'mod' : kind;
}
