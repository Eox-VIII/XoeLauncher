// ============================================================
//  XoeLauncher — modrinth/installer.ts
//  Fenêtre « Télécharger » d'un projet Modrinth : choix de l'instance (mods,
//  packs de ressources, shaders), dépendances, dossier manuel, modpacks.
// ============================================================
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open as openFolderDialog } from '@tauri-apps/plugin-dialog';
import {
  INSTALL_FOLDER, apiErrorMessage, getProjectVersions, getProjects, getVersion, loadTags, loaderClass, sortLoaders,
  type Project, type ProjectKind, type Tags, type Version, type VersionFile,
} from './api';
import { loaderIcon } from './loaderIcons';
import { dropdownHtml } from '../components/dropdown';
import { escapeHtml, fileSize, groupGameVersions, instanceLoaderLabel, loaderLabel } from './format';
import { IC } from './icons';
import { INSTALLED_EVENT, installedProjects, invalidateScan, type InstalledMap } from './installed';
import { loadersForInstance, mrState } from './state';
import { getInstances, resolveInstanceImage } from '../instances';
import { openInstanceWizard } from '../pages/instanceWizard';
import { showToast } from '../toast';
import type { Instance, ModLoader } from '../types';

// ─── Choix de version ────────────────────────────────────────

export function primaryFile(v: Version): VersionFile | null {
  return v.files.find(f => f.primary) ?? v.files[0] ?? null;
}

/** Meilleure version : release d'abord, puis bêta, puis alpha (l'API trie du plus récent au plus ancien). */
export function pickBest(versions: Version[]): Version | null {
  return versions.find(v => v.version_type === 'release')
    ?? versions.find(v => v.version_type === 'beta')
    ?? versions[0] ?? null;
}

function matches(v: Version, kind: ProjectKind, inst: Instance): boolean {
  if (!v.game_versions.includes(inst.minecraftVersion)) return false;
  if (kind !== 'mod') return true;
  const wanted = loadersForInstance(inst.modLoader);
  return wanted.some(l => v.loaders.includes(l));
}

/** Pourquoi une instance ne peut pas recevoir ce type de contenu (null = elle le peut). */
function instanceBlocker(kind: ProjectKind, inst: Instance): string | null {
  if (!inst.gameDir) return 'Aucun dossier de jeu';
  if (kind === 'mod' && inst.modLoader === 'vanilla') return 'Instance sans mod loader';
  if (kind === 'shader' && inst.modLoader === 'vanilla') return 'Instance sans mod loader';
  return null;
}

// ─── Dépendances ─────────────────────────────────────────────

interface DepItem {
  project: { id: string; title: string; icon_url: string | null };
  version: Version | null;          // null = aucune version compatible
  type: 'required' | 'optional';
  checked: boolean;
}

async function resolveDependencies(
  main: Version, filter: { loaders?: string[]; gameVersions?: string[] }, installed: Set<string>,
): Promise<DepItem[]> {
  const seen = new Set<string>([main.project_id]);
  const found: { projectId: string; version: Version | null; type: 'required' | 'optional' }[] = [];

  let frontier: { dep: Version['dependencies'][number]; type: 'required' | 'optional' }[] =
    main.dependencies.filter(d => d.dependency_type === 'required' || d.dependency_type === 'optional')
      .map(d => ({ dep: d, type: d.dependency_type as 'required' | 'optional' }));

  for (let depth = 0; depth < 3 && frontier.length; depth++) {
    const next: typeof frontier = [];
    const resolved = await Promise.all(frontier.map(async ({ dep, type }) => {
      try {
        let version: Version | null = null;
        let projectId = dep.project_id;
        if (dep.version_id) { version = await getVersion(dep.version_id); projectId = version.project_id; }
        if (!projectId) return null;
        if (seen.has(projectId)) return null;
        seen.add(projectId);
        if (!version) version = pickBest(await getProjectVersions(projectId, filter));
        return { projectId, version, type };
      } catch { return null; }
    }));
    for (const r of resolved) {
      if (!r) continue;
      found.push(r);
      if (r.version && r.type === 'required') {
        for (const d of r.version.dependencies) {
          if (d.dependency_type === 'required') next.push({ dep: d, type: 'required' });
        }
      }
    }
    frontier = next;
  }

  const todo = found.filter(f => !installed.has(f.projectId));
  if (todo.length === 0) return [];
  let projects: Project[] = [];
  try { projects = await getProjects(todo.map(f => f.projectId)); } catch { /* titres de repli ci-dessous */ }
  return todo.map(f => {
    const p = projects.find(x => x.id === f.projectId);
    return {
      project: { id: f.projectId, title: p?.title ?? f.projectId, icon_url: p?.icon_url ?? null },
      version: f.version, type: f.type, checked: f.type === 'required' && !!f.version,
    };
  });
}

// ─── Téléchargements ─────────────────────────────────────────

interface Job {
  id: string; label: string; file: VersionFile;
  destDir: string; subfolder: string | null; remove: string[];
}

let counter = 0;
const newId = (): string => `mr-${Date.now().toString(36)}-${counter++}`;

async function runJobs(jobs: Job[], onProgress: (label: string, fraction: number, index: number) => void): Promise<void> {
  let current: Job | null = null;
  let idx = 0;
  const unlisten = await listen<{ id: string; done: number; total: number }>('modrinth-download-progress', e => {
    if (!current || e.payload.id !== current.id) return;
    onProgress(current.label, e.payload.total ? e.payload.done / e.payload.total : 0, idx);
  });
  try {
    for (idx = 0; idx < jobs.length; idx++) {
      current = jobs[idx]!;
      onProgress(current.label, 0, idx);
      await invoke('modrinth_download', {
        id: current.id, url: current.file.url, sha512: current.file.hashes.sha512,
        destDir: current.destDir, subfolder: current.subfolder,
        filename: current.file.filename, removeFiles: current.remove,
      });
    }
  } finally { unlisten(); }
}

// ─── Fenêtre ─────────────────────────────────────────────────

export type ProjectRef = Pick<Project, 'id' | 'slug' | 'title' | 'icon_url'>;

export interface InstallRequest {
  project: ProjectRef;
  kind: ProjectKind;
  versions?: Version[];         // toutes les versions du projet (du plus récent au plus ancien) ; chargées sinon
  preset?: Version;             // version choisie depuis l'onglet Versions
  quick?: Instance;             // installation directe dans cette instance (bouton de la liste)
}

type Target = { type: 'instance'; inst: Instance } | { type: 'folder'; dir: string };

let overlay: HTMLElement | null = null;
let keyHandler: ((e: KeyboardEvent) => void) | null = null;
let busy = false;

export function closeInstallDialog(): void {
  if (busy) return;
  overlay?.remove(); overlay = null;
  if (keyHandler) { document.removeEventListener('keydown', keyHandler, true); keyHandler = null; }
}

function sortGameVersions(list: string[], tags: Tags | null): string[] {
  const order = new Map((tags?.gameVersions ?? []).map((g, i) => [g.version, i]));
  return [...list].sort((a, b) => (order.get(a) ?? 9999) - (order.get(b) ?? 9999));
}

function versionLabel(v: Version, tags: Tags | null): string {
  const games = groupGameVersions(v.game_versions, tags?.gameVersions ?? []);
  const g = (games.length ? games : v.game_versions).slice(0, 3).join(', ');
  const l = v.loaders.filter(x => x !== 'minecraft').map(loaderLabel).join(', ');
  return `${v.version_number} — ${g}${l ? ` · ${l}` : ''}`;
}

export async function openInstallDialog(req: InstallRequest): Promise<void> {
  closeInstallDialog();
  const { project, kind } = req;

  overlay = document.createElement('div');
  overlay.className = 'modal-overlay visible mr-dialog-overlay';
  (document.getElementById('app') ?? document.body).appendChild(overlay);
  overlay.addEventListener('mousedown', e => { if (e.target === overlay) closeInstallDialog(); });
  keyHandler = e => { if (e.key === 'Escape') { e.stopPropagation(); closeInstallDialog(); } };
  document.addEventListener('keydown', keyHandler, true);

  const header = (title: string): string => `
    <div class="mr-dlg-head">
      ${project.icon_url ? `<img class="mr-icon mr-icon-sm" src="${escapeHtml(project.icon_url)}" alt="" referrerpolicy="no-referrer" />` : `<div class="mr-icon mr-icon-sm mr-icon-empty">${IC.box}</div>`}
      <div class="mr-dlg-title"><h2>${title}</h2><span>${escapeHtml(project.title)}</span></div>
      <button class="mr-dlg-close" id="mr-dlg-close" title="Fermer">${IC.close}</button>
    </div>`;
  const bindClose = (): void => overlay?.querySelector('#mr-dlg-close')?.addEventListener('click', closeInstallDialog);
  const renderBusy = (label: string, fraction: number | null, step = ''): void => {
    if (!overlay) return;
    overlay.innerHTML = `
      <div class="mr-dialog mr-dialog-busy">
        ${header('Téléchargement')}
        <div class="mr-dlg-body">
          <p class="mr-busy-label">${escapeHtml(label)}</p>
          <div class="mr-progress ${fraction === null ? 'indeterminate' : ''}"><div class="mr-progress-bar" style="width:${Math.round((fraction ?? 0.35) * 100)}%"></div></div>
          <p class="mr-dlg-hint">${escapeHtml(step)}</p>
        </div>
      </div>`;
    bindClose();
  };

  renderBusy('Chargement des versions…', null);
  const tags = await loadTags().catch(() => null);
  let versions: Version[];
  try { versions = req.versions ?? await getProjectVersions(project.slug); }
  catch (e) { showToast(`Versions introuvables : ${apiErrorMessage(e)}`, true); closeInstallDialog(); return; }
  if (!overlay) return;   // fermée pendant le chargement
  if (versions.length === 0) { showToast('Ce projet n\'a aucune version téléchargeable.', true); closeInstallDialog(); return; }

  const folderName = INSTALL_FOLDER[kind] ?? null;                // sous-dossier d'instance ; absent = dossier manuel seulement
  const canUseInstances = kind !== 'modpack' && !!folderName;
  const instances = canUseInstances ? getInstances() : [];

  const st = {
    gv: '', loader: '', versionId: req.preset?.id ?? '', filter: '',
    installed: new Map<string, InstalledMap>(),
    scanning: canUseInstances && instances.length > 0,
  };

  // Préremplissage d'après la recherche en cours (version du jeu / loader déjà filtrés)
  if (!req.preset) {
    const b = mrState.browse;
    const gvs = new Set(versions.flatMap(v => v.game_versions));
    const lds = new Set(versions.flatMap(v => v.loaders));
    st.gv = b.gameVersions.find(g => gvs.has(g)) ?? '';
    st.loader = b.loaders.find(l => lds.has(l)) ?? '';
    if (st.gv && st.loader && !versions.some(v => v.game_versions.includes(st.gv) && v.loaders.includes(st.loader))) st.loader = '';
  }

  // ── Versions filtrées par les deux listes déroulantes ──
  const vers = (): Version[] => versions.filter(v =>
    (!st.gv || v.game_versions.includes(st.gv)) && (!st.loader || v.loaders.includes(st.loader)));
  const gvOptions = (): string[] => sortGameVersions([...new Set(
    versions.filter(v => !st.loader || v.loaders.includes(st.loader)).flatMap(v => v.game_versions))], tags);
  const loaderOptions = (): string[] => sortLoaders([...new Set(
    versions.filter(v => !st.gv || v.game_versions.includes(st.gv)).flatMap(v => v.loaders))].filter(l => l !== 'minecraft'));
  const selected = (): Version | null => vers().find(v => v.id === st.versionId) ?? null;
  /** Version retenue pour un téléchargement sans instance : choix explicite, sinon la plus récente. */
  const effective = (): Version | null => selected() ?? pickBest(vers());
  const versionFor = (inst: Instance): Version | null =>
    selected() ?? pickBest(vers().filter(v => matches(v, kind, inst)));

  const loaderCls = (): ReturnType<typeof loaderClass> | null => st.loader ? loaderClass(st.loader, tags) : null;
  /** Les instances ne reçoivent que des mods (ou packs / shaders) : pas de plugin ni de data pack. */
  const instancesVisible = (): boolean => {
    if (!canUseInstances) return false;
    if (kind !== 'mod') return true;
    const c = loaderCls();
    return c === null || c === 'mod';
  };
  const instanceFits = (i: Instance): boolean => {
    if (st.gv && i.minecraftVersion !== st.gv) return false;
    if (kind === 'mod' && st.loader && !loadersForInstance(i.modLoader).includes(st.loader)) return false;
    return true;
  };

  // ── Écran principal ──
  const selectHtml = (id: string, label: string, options: [string, string][], cur: string): string => `
    <label class="mr-dlg-field"><span>${label}</span>
      ${dropdownHtml(id, { items: options.map(([value, label]) => ({ value, label })), value: cur, full: true })}
    </label>`;

  const renderMain = (): void => {
    if (!overlay) return;
    const isModpack = kind === 'modpack';
    const list = vers();
    const loaders = loaderOptions();
    const chosen = selected();
    const latest = pickBest(list);

    const gvSel = selectHtml('mr-dlg-gv', 'Version du jeu', [['', 'Toutes les versions'], ...gvOptions().map(g => [g, g] as [string, string])], st.gv);
    const loaderSel = loaders.length > 1
      ? selectHtml('mr-dlg-loader', 'Loader', [['', 'Tous'], ...loaders.map(l => [l, loaderLabel(l)] as [string, string])], st.loader)
      : '';
    const verSel = selectHtml('mr-dlg-version', isModpack ? 'Version du modpack' : 'Version',
      [['', latest ? `Dernière version — ${versionLabel(latest, tags)}` : 'Aucune version'],
       ...list.map(v => [v.id, versionLabel(v, tags)] as [string, string])], chosen ? chosen.id : '');

    let body = `<div class="mr-dlg-selects ${loaderSel ? '' : 'single'}">${gvSel}${loaderSel}</div>${verSel}`;
    const final = effective();

    if (isModpack) {
      body += `
        <p class="mr-dlg-hint">Un modpack devient une instance : le launcher télécharge ses mods, copie sa configuration et prérègle la version du jeu et le loader.</p>
        <div class="mr-dlg-actions">
          <button class="btn-primary" id="mr-dlg-create" ${final ? '' : 'disabled'}>${IC.plus}<span>Créer une instance</span></button>
          <button class="btn-ghost" id="mr-dlg-folder" ${final ? '' : 'disabled'}>${IC.folder}<span>Télécharger le .mrpack dans un dossier…</span></button>
        </div>`;
    } else if (instancesVisible()) {
      const q = st.filter.trim().toLowerCase();
      const rows = instances
        .filter(i => instanceFits(i) && (!q || i.name.toLowerCase().includes(q)))
        .map(i => ({ i, blocker: instanceBlocker(kind, i), v: versionFor(i) }))
        .sort((a, b) =>
          Number(b.i.id === mrState.targetInstanceId) - Number(a.i.id === mrState.targetInstanceId)
          || Number(!!b.v && !b.blocker) - Number(!!a.v && !a.blocker)
          || a.i.name.localeCompare(b.i.name));
      let listHtml: string;
      if (instances.length === 0) listHtml = `<div class="mr-state">Aucune instance. Créez-en une, ou téléchargez dans un dossier.</div>`;
      else if (st.scanning) listHtml = `<div class="mr-state mr-state-loading"><span class="mr-spinner"></span>Vérification des instances…</div>`;
      else if (rows.length === 0) listHtml = `<div class="mr-state">Aucune instance ne correspond à ces critères.</div>`;
      else listHtml = rows.map(({ i, blocker, v }) => instanceRow(i, blocker, v, chosen !== null)).join('');
      body += `
        <div class="mr-f-search mr-dlg-search">${IC.search}<input type="text" id="mr-dlg-filter" value="${escapeHtml(st.filter)}" placeholder="Rechercher une instance…" autocomplete="off" /></div>
        <div class="mr-dlg-list" id="mr-dlg-list">${listHtml}</div>
        <div class="mr-dlg-actions">
          <button class="btn-ghost" id="mr-dlg-folder" ${final ? '' : 'disabled'}>${IC.folder}<span>Télécharger dans un dossier…</span></button>
        </div>`;
    } else {
      const c = loaderCls();
      const hint = c === 'plugin' || kind === 'plugin'
        ? 'Les plugins se placent sur un serveur : choisissez le dossier de destination (par exemple le dossier <code>plugins</code> de votre serveur).'
        : c === 'datapack' || kind === 'datapack'
          ? 'Les data packs se placent dans le dossier <code>datapacks</code> d\'un monde : choisissez le dossier de destination.'
          : 'Choisissez le dossier de destination.';
      body += `
        <p class="mr-dlg-hint">${hint}</p>
        <div class="mr-dlg-actions">
          <button class="btn-primary" id="mr-dlg-folder" ${final ? '' : 'disabled'}>${IC.folder}<span>Choisir un dossier et télécharger…</span></button>
        </div>`;
    }

    overlay.innerHTML = `<div class="mr-dialog">${header('Télécharger')}<div class="mr-dlg-body">${body}</div></div>`;
    bindClose();
    bindMain();
    void fillIcons();
  };

  const instanceRow = (i: Instance, blocker: string | null, v: Version | null, explicit: boolean): string => {
    const m = st.installed.get(i.id)?.get(project.id);
    const fits = !!v && matches(v, kind, i);
    let status = '';
    let btn: string;
    if (blocker) { status = `<span class="mr-inst-note">${escapeHtml(blocker)}</span>`; btn = `<button class="btn-ghost" disabled>Indisponible</button>`; }
    else if (!v) { status = `<span class="mr-inst-note">Aucune version compatible</span>`; btn = `<button class="btn-ghost" disabled>Incompatible</button>`; }
    else if (!fits) { status = `<span class="mr-inst-note">Version non compatible avec cette instance</span>`; btn = `<button class="btn-ghost" disabled>Incompatible</button>`; }
    else if (m && m.versionIds.includes(v.id)) { status = `<span class="mr-inst-installed">${IC.check}Déjà installé</span>`; btn = `<button class="btn-ghost" disabled>Installé</button>`; }
    else if (m) { status = `<span class="mr-inst-update">Installé — autre version</span>`; btn = `<button class="btn-primary" data-install="${i.id}">Remplacer</button>`; }
    else btn = `<button class="btn-primary" data-install="${i.id}">${IC.download}<span>Installer</span></button>`;
    void explicit;
    return `
      <div class="mr-inst-row ${blocker || !v || !fits ? 'disabled' : ''}">
        <div class="mr-inst-img" data-img="${i.id}">${IC.box}</div>
        <div class="mr-inst-info">
          <b>${escapeHtml(i.name)}</b>
          <span class="mr-inst-meta">${escapeHtml(i.minecraftVersion)} · ${loaderIcon(i.modLoader, 'mr-mask-sm')}${escapeHtml(instanceLoaderLabel(i.modLoader))}${v && fits && !blocker ? ` · v${escapeHtml(v.version_number)}` : ''}</span>
          ${status}
        </div>
        ${btn}
      </div>`;
  };

  const fillIcons = async (): Promise<void> => {
    for (const i of instances) {
      const url = await resolveInstanceImage(i.icon).catch(() => null);
      const el = overlay?.querySelector<HTMLElement>(`[data-img="${i.id}"]`);
      if (url && el) el.innerHTML = `<img src="${url}" alt="" />`;
    }
  };

  const bindMain = (): void => {
    const root = overlay!;
    root.querySelector<HTMLSelectElement>('#mr-dlg-gv')?.addEventListener('change', e => {
      st.gv = (e.target as HTMLSelectElement).value; st.versionId = ''; renderMain();
    });
    root.querySelector<HTMLSelectElement>('#mr-dlg-loader')?.addEventListener('change', e => {
      st.loader = (e.target as HTMLSelectElement).value; st.versionId = ''; renderMain();
    });
    root.querySelector<HTMLSelectElement>('#mr-dlg-version')?.addEventListener('change', e => {
      st.versionId = (e.target as HTMLSelectElement).value; renderMain();
    });
    const filter = root.querySelector<HTMLInputElement>('#mr-dlg-filter');
    filter?.addEventListener('input', () => {
      st.filter = filter.value;
      renderMain();
      const f = overlay?.querySelector<HTMLInputElement>('#mr-dlg-filter');
      f?.focus(); f?.setSelectionRange(f.value.length, f.value.length);
    });
    root.querySelectorAll<HTMLElement>('[data-install]').forEach(b => b.addEventListener('click', () => {
      const inst = instances.find(i => i.id === b.dataset['install']);
      if (inst) void start({ type: 'instance', inst });
    }));
    root.querySelector('#mr-dlg-folder')?.addEventListener('click', async () => {
      try {
        const dir = await openFolderDialog({ directory: true, multiple: false, title: 'Choisir le dossier de destination' });
        if (typeof dir === 'string' && dir) void start({ type: 'folder', dir });
      } catch (e) { showToast(`Dossier inaccessible : ${String(e)}`, true); }
    });
    root.querySelector('#mr-dlg-create')?.addEventListener('click', () => void createFromModpack());
  };

  // ── Dépendances ──
  const back = (): void => { if (req.quick) closeInstallDialog(); else renderMain(); };

  const start = async (target: Target, forced?: Version): Promise<void> => {
    const version = forced ?? (target.type === 'instance' ? versionFor(target.inst) : effective());
    if (!version) { showToast('Aucune version sélectionnée.', true); return; }
    const file = primaryFile(version);
    if (!file) { showToast('Cette version ne contient aucun fichier.', true); return; }

    let deps: DepItem[] = [];
    if (kind !== 'modpack' && version.dependencies.length) {
      renderBusy('Recherche des dépendances…', null);
      busy = true;
      try {
        const installedIds = target.type === 'instance' ? new Set(st.installed.get(target.inst.id)?.keys() ?? []) : new Set<string>();
        const filter = target.type === 'instance'
          ? { loaders: kind === 'mod' ? loadersForInstance(target.inst.modLoader) : undefined, gameVersions: [target.inst.minecraftVersion] }
          : { loaders: kind === 'mod' ? version.loaders : undefined, gameVersions: version.game_versions.slice(-1) };
        deps = await resolveDependencies(version, filter, installedIds);
      } catch (e) { console.warn('Dépendances :', e); }
      busy = false;
    }
    if (deps.length) renderDeps(target, file, deps);
    else void download(target, file, []);
  };

  const renderDeps = (target: Target, file: VersionFile, deps: DepItem[]): void => {
    if (!overlay) return;
    overlay.innerHTML = `
      <div class="mr-dialog">
        ${header('Dépendances')}
        <div class="mr-dlg-body">
          <p class="mr-dlg-hint">${escapeHtml(project.title)} a besoin d'autres projets pour fonctionner. Cochez ceux à installer en même temps.</p>
          <div class="mr-dlg-list">
            ${deps.map((d, i) => `
              <label class="mr-dep ${d.version ? '' : 'disabled'}">
                <input type="checkbox" data-dep="${i}" ${d.checked ? 'checked' : ''} ${d.version ? '' : 'disabled'} />
                <span class="mr-box">${IC.check}</span>
                ${d.project.icon_url ? `<img class="mr-icon mr-icon-xs" src="${escapeHtml(d.project.icon_url)}" alt="" referrerpolicy="no-referrer" />` : `<div class="mr-icon mr-icon-xs mr-icon-empty">${IC.box}</div>`}
                <div class="mr-inst-info"><b>${escapeHtml(d.project.title)}</b>
                  <span>${d.version ? `v${escapeHtml(d.version.version_number)}` : 'Aucune version compatible'}</span></div>
                <em class="mr-dep-type ${d.type}">${d.type === 'required' ? 'Requise' : 'Optionnelle'}</em>
              </label>`).join('')}
          </div>
          <div class="mr-dlg-actions">
            <button class="btn-ghost" id="mr-dep-back">${req.quick ? 'Annuler' : 'Retour'}</button>
            <button class="btn-primary" id="mr-dep-go">${IC.download}<span>Télécharger</span></button>
          </div>
        </div>
      </div>`;
    bindClose();
    overlay.querySelectorAll<HTMLInputElement>('[data-dep]').forEach(c => c.addEventListener('change', () => {
      deps[Number(c.dataset['dep'])]!.checked = c.checked;
    }));
    overlay.querySelector('#mr-dep-back')?.addEventListener('click', back);
    overlay.querySelector('#mr-dep-go')?.addEventListener('click', () => void download(target, file, deps.filter(d => d.checked && d.version)));
  };

  // ── Téléchargement ──
  const download = async (target: Target, file: VersionFile, deps: DepItem[]): Promise<void> => {
    const destDir = target.type === 'instance' ? target.inst.gameDir! : target.dir;
    const subfolder = target.type === 'instance' ? folderName : null;
    const installedMap = target.type === 'instance' ? st.installed.get(target.inst.id) : undefined;

    const jobs: Job[] = [{
      id: newId(), label: project.title, file, destDir, subfolder,
      remove: installedMap?.get(project.id)?.filenames ?? [],
    }];
    for (const d of deps) {
      const f = d.version ? primaryFile(d.version) : null;
      if (!d.version || !f) continue;
      jobs.push({ id: newId(), label: d.project.title, file: f, destDir, subfolder, remove: installedMap?.get(d.project.id)?.filenames ?? [] });
    }

    busy = true;
    try {
      await runJobs(jobs, (label, fraction, index) =>
        renderBusy(label, fraction, jobs.length > 1 ? `Fichier ${index + 1} sur ${jobs.length}` : fileSize(file.size)));
      busy = false;
      const where = target.type === 'instance' ? `dans « ${target.inst.name} »` : 'dans le dossier choisi';
      showToast(jobs.length > 1 ? `${jobs.length} fichiers téléchargés ${where}.` : `${project.title} téléchargé ${where}.`);
      if (target.type === 'instance' && folderName) {
        invalidateScan(target.inst, folderName);
        window.dispatchEvent(new CustomEvent(INSTALLED_EVENT));
      }
      closeInstallDialog();
    } catch (e) {
      busy = false;
      showToast(`Téléchargement impossible : ${apiErrorMessage(e)}`, true);
      if (req.quick) closeInstallDialog(); else renderMain();
    }
  };

  // ── Modpack → instance ──
  const createFromModpack = async (): Promise<void> => {
    const version = effective(); const file = version ? primaryFile(version) : null;
    if (!version || !file) return;
    const id = newId();
    busy = true;
    renderBusy('Téléchargement du modpack…', 0);
    const unlisten = await listen<{ id: string; done: number; total: number }>('modrinth-download-progress', e => {
      if (e.payload.id === id && e.payload.total) renderBusy('Téléchargement du modpack…', e.payload.done / e.payload.total, fileSize(file.size));
    });
    try {
      const info = await invoke<{
        path: string; name: string; summary: string; versionId: string;
        minecraft: string; loader: string; loaderVersion: string; fileCount: number;
      }>('mrpack_prepare', { id, url: file.url, sha512: file.hashes.sha512 });
      busy = false;
      closeInstallDialog();
      const loader = (['fabric', 'forge', 'quilt', 'neoforge'].includes(info.loader) ? info.loader : 'vanilla') as ModLoader;
      await openInstanceWizard(() => {
        window.dispatchEvent(new CustomEvent('xoe:navigate', { detail: 'instances' }));
      }, {
        name: info.name || project.title,
        minecraftVersion: info.minecraft, modLoader: loader, modLoaderVersion: info.loaderVersion,
        iconUrl: project.icon_url, mrpack: { id, path: info.path },
      });
    } catch (e) {
      busy = false;
      showToast(`Modpack inutilisable : ${apiErrorMessage(e)}`, true);
      renderMain();
    } finally { unlisten(); }
  };

  // ── Démarrage ──
  if (req.quick) {
    // Bouton « Télécharger » de la liste : meilleure version pour l'instance, sans passer par l'écran de choix.
    const inst = req.quick;
    st.installed.set(inst.id, await installedProjects(inst, folderName!));
    const v = pickBest(versions.filter(x => matches(x, kind, inst)));
    if (!v) { showToast(`Aucune version de ${project.title} compatible avec « ${inst.name} ».`, true); closeInstallDialog(); return; }
    if (st.installed.get(inst.id)?.get(project.id)) { showToast(`${project.title} est déjà installé dans « ${inst.name} ».`); closeInstallDialog(); return; }
    await start({ type: 'instance', inst }, v);
    return;
  }

  renderMain();
  if (st.scanning) {
    await Promise.all(instances.map(async i => { st.installed.set(i.id, await installedProjects(i, folderName!, true)); }));
    st.scanning = false;
    if (overlay && !busy) renderMain();
  }
}
