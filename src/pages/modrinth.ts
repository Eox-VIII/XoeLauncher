// ============================================================
//  XoeLauncher — pages/modrinth.ts
//  Onglet Modrinth : recherche de projets (sous-onglets par type, filtres,
//  liste paginée). La page d'un projet est dans pages/modrinthProject.ts.
// ============================================================
import {
  INSTALL_FOLDER, KINDS, apiErrorMessage, categoryProjectType, kindOfProject, loadTags, loadersForKind,
  pluginLoaderGroups, pluginLoaders, searchProjects,
  type ProjectKind, type SearchHit, type SearchIndex, type Tags,
} from '../modrinth/api';
import {
  HEADER_LABELS, categoryLabel, compactNumber, envLabel, escapeHtml, instanceLoaderLabel, loaderLabel, relativeDate,
} from '../modrinth/format';
import { requestInstanceOpen } from '../pageContext';
import { disposeUserPage, renderUserPage } from './modrinthUser';
import { IC } from '../modrinth/icons';
import { dropdownHtml } from '../components/dropdown';
import { loaderIcon } from '../modrinth/loaderIcons';
import { sanitizeSvg } from '../modrinth/markdown';
import { INSTALLED_EVENT, installedProjects, type InstalledMap } from '../modrinth/installed';
import { openInstallDialog } from '../modrinth/installer';
import { activeTarget, applyInstanceFilters, mrState, resetFilters } from '../modrinth/state';
import { getInstanceById, loadInstances } from '../instances';
import { renderProjectPage, disposeProjectPage } from './modrinthProject';

let tags: Tags | null = null;
let seq = 0;
let searchTimer: ReturnType<typeof setTimeout> | null = null;
let gvSearch = '';
const collapsed = new Set<string>();
const expanded = new Set<string>();

const root = (): HTMLElement | null => document.getElementById('mr-root');
const scroller = (): HTMLElement | null => document.querySelector<HTMLElement>('.main');

// ─── Entrées publiques (voir main.ts) ────────────────────────

export function renderModrinth(): string {
  return `<div class="mr-root" id="mr-root"></div>`;
}

export async function initModrinth(): Promise<void> {
  await loadInstances().catch(() => {});
  window.addEventListener(INSTALLED_EVENT, onInstalled);
  installed = null; installedFor = '';   // à chaque arrivée sur l'onglet, on relit l'instance ciblée
  renderView();
}

export function disposeModrinth(): void {
  seq++;
  window.removeEventListener(INSTALLED_EVENT, onInstalled);
  if (searchTimer) { clearTimeout(searchTimer); searchTimer = null; }
  disposeProjectPage();
  disposeUserPage();
  mrState.scrollTop = scroller()?.scrollTop ?? 0;
}

// ─── Vue courante ────────────────────────────────────────────

function renderView(): void {
  const el = root();
  if (!el) return;
  if (mrState.view.type === 'user') {
    seq++;
    disposeProjectPage();
    renderUserPage(el, { username: mrState.view.username, tags, onBack: goBack, onOpenProject: openProject });
    scroller()?.scrollTo({ top: 0 });
  } else if (mrState.view.type === 'project') {
    seq++;
    renderProjectPage(el, {
      view: mrState.view,
      tags,
      onBack: goBack,
      onOpenProject: openProject,
      onOpenUser: openUser,
      onChangeView: v => { mrState.view = v; },
    });
    scroller()?.scrollTo({ top: 0 });
  } else {
    disposeProjectPage();
    renderBrowse(el);
    const top = mrState.scrollTop;
    if (top) requestAnimationFrame(() => scroller()?.scrollTo({ top }));
  }
}

function openProject(slug: string): void {
  if (mrState.view.type === 'browse') mrState.scrollTop = scroller()?.scrollTop ?? 0;
  mrState.history.push(mrState.view);
  mrState.view = { type: 'project', slug, tab: 'description' };
  renderView();
}

function openUser(username: string): void {
  if (mrState.view.type === 'browse') mrState.scrollTop = scroller()?.scrollTop ?? 0;
  mrState.history.push(mrState.view);
  mrState.view = { type: 'user', username };
  renderView();
}

function goBack(): void {
  if (mrState.history.length === 0 && mrState.returnTo) {
    const r = mrState.returnTo;
    mrState.returnTo = null; mrState.view = { type: 'browse' };
    requestInstanceOpen(r.instanceId, r.tab);
    window.dispatchEvent(new CustomEvent('xoe:navigate', { detail: 'instances' }));
    return;
  }
  const prev = mrState.history.pop() ?? { type: 'browse' as const };
  mrState.view = prev;
  renderView();
}

// ─── Page de recherche ───────────────────────────────────────

const SORTS: { key: SearchIndex; label: string }[] = [
  { key: 'relevance', label: 'Pertinence' },
  { key: 'downloads', label: 'Téléchargements' },
  { key: 'follows',   label: 'Abonnés' },
  { key: 'newest',    label: 'Récemment publiés' },
  { key: 'updated',   label: 'Récemment mis à jour' },
];
const PER_PAGE = [5, 10, 15, 20, 50, 100];

const PLACEHOLDER: Record<ProjectKind, string> = {
  mod: 'Rechercher des mods…', resourcepack: 'Rechercher des packs de ressources…',
  datapack: 'Rechercher des data packs…', shader: 'Rechercher des shaders…',
  modpack: 'Rechercher des modpacks…', plugin: 'Rechercher des plugins…',
};

function renderBrowse(el: HTMLElement): void {
  const b = mrState.browse;
  el.innerHTML = `
    <div class="mr-browse">
      <nav class="mr-kinds" id="mr-kinds">
        ${KINDS.map(k => `<button class="mr-kind ${b.kind === k.key ? 'active' : ''}" data-kind="${k.key}">${k.label}</button>`).join('')}
      </nav>
      <div id="mr-context"></div>
      <div class="mr-body">
        <aside class="mr-filters" id="mr-filters"></aside>
        <section class="mr-main">
          <label class="mr-search">${IC.search}
            <input type="text" id="mr-q" value="${escapeHtml(b.query)}" placeholder="${PLACEHOLDER[b.kind]}" autocomplete="off" spellcheck="false" />
          </label>
          <div class="mr-controls">
            <label class="mr-select-label">Trier par
              ${dropdownHtml('mr-sort', { items: SORTS.map(s => ({ value: s.key, label: s.label })), value: b.index })}
            </label>
            <label class="mr-select-label">Afficher
              ${dropdownHtml('mr-per', { items: PER_PAGE.map(n => ({ value: String(n) })), value: String(b.perPage) })}
            </label>
            <button class="mr-icon-btn" id="mr-layout" title="Changer l'affichage">${b.layout === 'list' ? IC.grid : IC.list}</button>
            <div class="mr-pager" id="mr-pager-top"></div>
          </div>
          <div id="mr-results" class="mr-results"></div>
          <div class="mr-pager mr-pager-bottom" id="mr-pager-bottom"></div>
        </section>
      </div>
    </div>`;

  renderContext();
  bindBrowse(el);
  void ensureTagsThenSearch();
}

function renderContext(): void {
  const el = document.getElementById('mr-context');
  if (!el) return;
  if (mrState.targetInstanceId && !getInstanceById(mrState.targetInstanceId)) mrState.targetInstanceId = null;
  const inst = activeTarget();
  if (!inst) { el.innerHTML = ''; return; }
  el.innerHTML = `
    <div class="mr-context">
      <span>Contenu pour l'instance <b>${escapeHtml(inst.name)}</b>
        <em>${escapeHtml(inst.minecraftVersion)} · ${escapeHtml(instanceLoaderLabel(inst.modLoader))}</em></span>
      <button class="mr-context-close" id="mr-ctx-clear" title="Ne plus cibler cette instance">${IC.close}</button>
    </div>`;
  document.getElementById('mr-ctx-clear')?.addEventListener('click', () => {
    mrState.targetInstanceId = null; installed = null; renderContext(); renderFilters();
    if (lastHits) renderHits(lastHits);
  });
}

async function ensureTagsThenSearch(): Promise<void> {
  const results = document.getElementById('mr-results');
  if (!tags) {
    if (results) results.innerHTML = `<div class="mr-state">Chargement…</div>`;
    try { tags = await loadTags(); }
    catch (e) { showError(e); renderFilters(); return; }
  }
  renderFilters();
  void runSearch();
}

function showError(e: unknown): void {
  const results = document.getElementById('mr-results');
  if (!results) return;
  const offline = !navigator.onLine;
  results.innerHTML = `
    <div class="mr-state mr-state-error">
      <p>${offline ? 'Vous êtes hors-ligne : Modrinth est inaccessible.' : escapeHtml(apiErrorMessage(e))}</p>
      <button class="btn-ghost" id="mr-retry">${IC.refresh}<span>Réessayer</span></button>
    </div>`;
  document.getElementById('mr-retry')?.addEventListener('click', () => void ensureTagsThenSearch());
}

// ─── Événements ──────────────────────────────────────────────

function triggerSearch(resetPage = true): void {
  if (resetPage) mrState.browse.page = 1;
  void runSearch();
}

function bindBrowse(el: HTMLElement): void {
  const b = mrState.browse;

  el.querySelector('#mr-kinds')?.addEventListener('click', e => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-kind]');
    if (!btn) return;
    const kind = btn.dataset['kind'] as ProjectKind;
    if (kind === b.kind) return;
    b.kind = kind; b.loaders = []; b.categories = []; b.page = 1; b.environment = [];
    // Un changement de type garde la version du jeu, la recherche et le tri ;
    // une instance ciblée remplit (ou, pour modpacks / plugins, vide) ses filtres.
    applyInstanceFilters(kind);
    renderBrowse(el);
  });

  const input = el.querySelector<HTMLInputElement>('#mr-q');
  input?.addEventListener('input', () => {
    b.query = input.value;
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => triggerSearch(), 300);
  });

  el.querySelector<HTMLSelectElement>('#mr-sort')?.addEventListener('change', e => {
    b.index = (e.target as HTMLSelectElement).value as SearchIndex; triggerSearch();
  });
  el.querySelector<HTMLSelectElement>('#mr-per')?.addEventListener('change', e => {
    b.perPage = Number((e.target as HTMLSelectElement).value); triggerSearch();
  });
  el.querySelector('#mr-layout')?.addEventListener('click', () => {
    b.layout = b.layout === 'list' ? 'gallery' : 'list';
    const btn = el.querySelector('#mr-layout');
    if (btn) btn.innerHTML = b.layout === 'list' ? IC.grid : IC.list;
    if (lastHits) renderHits(lastHits);
  });

  el.querySelector('.mr-main')?.addEventListener('click', e => {
    const page = (e.target as HTMLElement).closest<HTMLElement>('[data-page]');
    if (page && !page.hasAttribute('disabled')) {
      b.page = Number(page.dataset['page']);
      scroller()?.scrollTo({ top: 0, behavior: 'smooth' });
      triggerSearch(false);
      return;
    }
    const dl = (e.target as HTMLElement).closest<HTMLElement>('[data-quick]');
    if (dl) {
      e.stopPropagation();
      if (!dl.hasAttribute('disabled')) quickInstall(dl.dataset['quick']!);
      return;
    }
    if ((e.target as HTMLElement).closest('.mr-card-installed')) return;
    const card = (e.target as HTMLElement).closest<HTMLElement>('[data-slug]');
    if (card) openProject(card.dataset['slug']!);
  });

  el.querySelector('#mr-filters')?.addEventListener('click', onFilterClick);
}

function toggle<T>(arr: T[], v: T): T[] {
  return arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v];
}

function onFilterClick(e: Event): void {
  const t = e.target as HTMLElement;
  const b = mrState.browse;
  const q = (sel: string) => t.closest<HTMLElement>(sel);

  const head = q('[data-group]');
  if (head && !q('input')) {
    const g = head.dataset['group']!;
    if (collapsed.has(g)) collapsed.delete(g); else collapsed.add(g);
    renderFilters();
    return;
  }
  const more = q('[data-more]');
  if (more) {
    const g = more.dataset['more']!;
    if (expanded.has(g)) expanded.delete(g); else expanded.add(g);
    renderFilters();
    return;
  }
  const gv = lockedVersion() ? null : q('[data-gv]');
  if (gv) { b.gameVersions = toggle(b.gameVersions, gv.dataset['gv']!); }
  const ld = lockedLoader() ? null : q('[data-loader]');
  if (ld) { b.loaders = toggle(b.loaders, ld.dataset['loader']!); }
  const ct = q('[data-cat]');
  if (ct) { b.categories = toggle(b.categories, ct.dataset['cat']!); }
  const ev = q('[data-env]');
  if (ev) { b.environment = toggle(b.environment, ev.dataset['env'] as 'client' | 'server'); }
  if (q('[data-os]')) { b.openSource = !b.openSource; }
  if (q('#mr-reset')) { const k = b.kind; resetFilters(); b.kind = k; gvSearch = ''; }
  if (q('[data-gvall]') && !lockedVersion()) { b.showAllVersions = !b.showAllVersions; renderFilters(); return; }

  if (gv || ld || ct || ev || q('[data-os]') || q('#mr-reset')) {
    b.page = 1;
    renderFilters();
    void runSearch();
  }
}

// ─── Filtres ─────────────────────────────────────────────────

/** Filtres imposés par l'instance ciblée : visibles mais non modifiables. */
function lockedVersion(): boolean { return activeTarget() !== null; }
function lockedLoader(): boolean { return activeTarget() !== null && mrState.browse.kind === 'mod'; }

function hasActiveFilters(): boolean {
  const b = mrState.browse;
  return b.gameVersions.length > 0 || b.loaders.length > 0 || b.categories.length > 0
    || b.environment.length > 0 || b.openSource;
}

function group(id: string, title: string, inner: string, locked = false): string {
  const isCollapsed = collapsed.has(id);
  return `
    <div class="mr-fgroup ${isCollapsed ? 'collapsed' : ''} ${locked ? 'locked' : ''}">
      <button class="mr-fgroup-head" data-group="${id}"><span>${title}${locked ? `<em class="mr-lock">Défini par l'instance</em>` : ''}</span>${IC.chevron}</button>
      <div class="mr-fgroup-body">${inner}</div>
    </div>`;
}

function limited(id: string, items: string[], max = 8): string {
  if (items.length <= max) return items.join('');
  const open = expanded.has(id);
  return items.slice(0, open ? items.length : max).join('')
    + `<button class="mr-more" data-more="${id}">${open ? 'Afficher moins' : `Afficher plus (${items.length - max})`}</button>`;
}

function gameVersionItems(): string {
  const b = mrState.browse;
  const all = tags?.gameVersions ?? [];
  const q = gvSearch.trim().toLowerCase();
  const list = all.filter(v =>
    (b.showAllVersions || v.version_type === 'release' || b.gameVersions.includes(v.version))
    && (!q || v.version.toLowerCase().includes(q)));
  if (list.length === 0) return `<div class="mr-f-empty">Aucune version</div>`;
  if (lockedVersion()) list.sort((x, y) => Number(b.gameVersions.includes(y.version)) - Number(b.gameVersions.includes(x.version)));
  return limited('gv', list.map(v => `
    <button class="mr-f-item ${b.gameVersions.includes(v.version) ? 'active' : ''}" data-gv="${escapeHtml(v.version)}">
      <span>${escapeHtml(v.version)}</span>${b.gameVersions.includes(v.version) ? IC.check : ''}
    </button>`), 8);
}

function renderFilters(): void {
  const aside = document.getElementById('mr-filters');
  if (!aside) return;
  const b = mrState.browse;
  const parts: string[] = [];

  if (!tags) {
    aside.innerHTML = '';
    return;
  }

  if (hasActiveFilters() && !activeTarget()) {
    parts.push(`<button class="mr-reset" id="mr-reset">${IC.close}<span>Réinitialiser les filtres</span></button>`);
  }

  // Version du jeu
  parts.push(group('gv', 'Version du jeu', `
    <div class="mr-f-search">${IC.search}<input type="text" id="mr-gv-search" ${lockedVersion() ? 'disabled' : ''} value="${escapeHtml(gvSearch)}" placeholder="Rechercher…" autocomplete="off" /></div>
    <div class="mr-f-list" id="mr-gv-list">${gameVersionItems()}</div>
    <button class="mr-f-check" data-gvall="1"><span class="mr-box ${b.showAllVersions ? 'on' : ''}">${IC.check}</span>Afficher toutes les versions</button>`, lockedVersion()));

  // Loader (pour les plugins : « Loader » et « Plateforme », comme sur le site)
  const loaderItem = (name: string): string => {
    const tag = tags!.loaders.find(l => l.name === name);
    return `<button class="mr-f-item ${b.loaders.includes(name) ? 'active' : ''}" data-loader="${escapeHtml(name)}">
      <span class="mr-f-icon">${loaderIcon(name, '', tag?.icon)}</span><span>${escapeHtml(loaderLabel(name))}</span>
      ${b.loaders.includes(name) ? IC.check : ''}</button>`;
  };
  const loaders = loadersForKind(b.kind, tags);
  if (b.kind === 'plugin') {
    const g = pluginLoaderGroups(tags);
    parts.push(group('loader', 'Loader', g.loaders.map(loaderItem).join('')));
    if (g.platforms.length) parts.push(group('platform', 'Plateforme', g.platforms.map(loaderItem).join('')));
  } else if (loaders.length) {
    parts.push(group('loader', 'Loader', limited('loader', loaders.map(loaderItem), 8), lockedLoader()));
  }

  // Catégories (par en-tête : catégories, fonctionnalités, résolutions…)
  const ptype = categoryProjectType(b.kind);
  const cats = tags.categories.filter(c => (c.project_type === ptype || c.project_type === b.kind) && c.name !== 'datapack' && !loaders.includes(c.name) && !pluginLoaders(tags).includes(c.name))
    .filter((c, i, arr) => arr.findIndex(x => x.name === c.name) === i);
  const headers = [...new Set(cats.map(c => c.header))];
  for (const h of headers) {
    const items = cats.filter(c => c.header === h).map(c => `
      <button class="mr-f-item ${b.categories.includes(c.name) ? 'active' : ''}" data-cat="${escapeHtml(c.name)}">
        <span class="mr-f-icon">${sanitizeSvg(c.icon)}</span><span>${escapeHtml(categoryLabel(c.name))}</span>
        ${b.categories.includes(c.name) ? IC.check : ''}</button>`);
    parts.push(group(`cat-${h}`, HEADER_LABELS[h] ?? escapeHtml(h), limited(`cat-${h}`, items)));
  }

  // Environnement
  if (b.kind === 'mod' || b.kind === 'modpack') {
    parts.push(group('env', 'Environnement', `
      <button class="mr-f-item ${b.environment.includes('client') ? 'active' : ''}" data-env="client"><span class="mr-f-icon">${IC.monitor}</span><span>Client</span>${b.environment.includes('client') ? IC.check : ''}</button>
      <button class="mr-f-item ${b.environment.includes('server') ? 'active' : ''}" data-env="server"><span class="mr-f-icon">${IC.server}</span><span>Serveur</span>${b.environment.includes('server') ? IC.check : ''}</button>`));
  }

  // Divers
  parts.push(group('misc', 'Autres', `
    <button class="mr-f-item ${b.openSource ? 'active' : ''}" data-os="1"><span class="mr-f-icon">${IC.code}</span><span>Open source</span>${b.openSource ? IC.check : ''}</button>`));

  aside.innerHTML = parts.join('');

  const gvInput = aside.querySelector<HTMLInputElement>('#mr-gv-search');
  gvInput?.addEventListener('input', () => {
    gvSearch = gvInput.value;
    const l = document.getElementById('mr-gv-list');
    if (l) l.innerHTML = gameVersionItems();
  });
}

// ─── Recherche ───────────────────────────────────────────────

/** Facettes communes (hors type de projet) : ET entre groupes, OU dans un groupe. */
function filterFacets(): string[][] {
  const b = mrState.browse;
  const f: string[][] = [];
  if (b.loaders.length) f.push(b.loaders.map(l => `categories:${l}`));
  if (b.gameVersions.length) f.push(b.gameVersions.map(v => `versions:${v}`));
  for (const c of b.categories) f.push([`categories:${c}`]);
  for (const e of b.environment) f.push([`${e}_side:optional`, `${e}_side:required`]);
  if (b.openSource) f.push(['open_source:true']);
  return f;
}

/**
 * Variantes de facettes de type pour un onglet. Les data packs et les plugins sont des « types » de projet
 * à part sur le site (un même projet peut être mod + plugin + data pack) : on essaie d'abord le filtre
 * `project_types`, puis `project_type`, puis l'ancienne méthode par loaders.
 */
function typeVariants(): string[][][] {
  const b = mrState.browse;
  switch (b.kind) {
    case 'datapack': return [
      [['project_types:datapack']], [['project_type:datapack']], [['project_type:mod'], ['categories:datapack']],
    ];
    case 'plugin': return [
      [['project_types:plugin']], [['project_type:plugin']],
      [['project_type:mod'], pluginLoaders(tags).map(l => `categories:${l}`)],
    ];
    default: return [[[`project_type:${b.kind}`]]];
  }
}
const goodVariant: Partial<Record<ProjectKind, number>> = {};

let lastHits: SearchHit[] | null = null;

async function runSearch(): Promise<void> {
  const my = ++seq;
  const b = mrState.browse;
  const results = document.getElementById('mr-results');
  if (!results) return;
  results.classList.add('loading');

  try {
    const variants = typeVariants();
    const first = goodVariant[b.kind] ?? 0;
    const order = [first, ...variants.map((_, i) => i).filter(i => i !== first)];
    let res = null as Awaited<ReturnType<typeof searchProjects>> | null;
    let firstError: unknown = null;
    for (const i of order) {
      try {
        const r = await searchProjects({
          query: b.query, facets: [...variants[i]!, ...filterFacets()], index: b.index,
          offset: (b.page - 1) * b.perPage, limit: b.perPage,
        });
        if (my !== seq) return;
        if (res === null) res = r;
        if (r.total_hits > 0) { res = r; goodVariant[b.kind] = i; break; }
      } catch (e) {
        if (my !== seq) return;
        firstError ??= e;
        if (variants.length === 1) throw e;
      }
    }
    if (!res) throw firstError;
    void loadInstalledForTarget();
    results.classList.remove('loading');
    lastHits = res.hits;
    renderHits(res.hits);
    const pages = Math.max(1, Math.ceil(res.total_hits / b.perPage));
    for (const id of ['mr-pager-top', 'mr-pager-bottom']) {
      const el = document.getElementById(id);
      if (el) el.innerHTML = pagerHtml(b.page, pages);
    }
  } catch (e) {
    if (my !== seq) return;
    results.classList.remove('loading');
    lastHits = null;
    showError(e);
    for (const id of ['mr-pager-top', 'mr-pager-bottom']) {
      const el = document.getElementById(id);
      if (el) el.innerHTML = '';
    }
  }
}

function pagerHtml(page: number, pages: number): string {
  if (pages <= 1) return '';
  const nums = new Set<number>([1, pages, page - 1, page, page + 1]);
  const sorted = [...nums].filter(n => n >= 1 && n <= pages).sort((a, c) => a - c);
  let out = `<button class="mr-page" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>${IC.left}</button>`;
  let prev = 0;
  for (const n of sorted) {
    if (n - prev > 1) out += `<span class="mr-page-gap">…</span>`;
    out += `<button class="mr-page ${n === page ? 'active' : ''}" data-page="${n}">${n}</button>`;
    prev = n;
  }
  out += `<button class="mr-page" data-page="${page + 1}" ${page >= pages ? 'disabled' : ''}>${IC.right}</button>`;
  return out;
}

// ─── Cartes de résultats ─────────────────────────────────────

function tagsHtml(h: SearchHit): string {
  const loaderNames = new Set(tags?.loaders.map(l => l.name) ?? []);
  const kind = kindOfProject(h.project_type, h.categories.filter(c => loaderNames.has(c)), tags);
  const out: string[] = [];
  const env = kind === 'mod' || kind === 'modpack' ? envLabel(h.client_side, h.server_side) : null;
  if (env) {
    const ic = env === 'Client' ? IC.monitor : env === 'Serveur' ? IC.server : IC.both;
    out.push(`<span class="mr-tag">${ic}${env}</span>`);
  }
  for (const c of h.display_categories ?? []) {
    if (loaderNames.has(c)) continue;
    const tag = tags?.categories.find(t => t.name === c);
    out.push(`<span class="mr-tag">${tag ? sanitizeSvg(tag.icon) : ''}${escapeHtml(categoryLabel(c))}</span>`);
  }
  for (const l of h.categories) {
    if (!loaderNames.has(l) || l === 'datapack') continue;
    const tag = tags?.loaders.find(t => t.name === l);
    out.push(`<span class="mr-tag mr-tag-loader ml-${escapeHtml(l)}">${loaderIcon(l, 'mr-mask-sm', tag?.icon)}${escapeHtml(loaderLabel(l))}</span>`);
  }
  return out.join('');
}

function iconHtml(h: SearchHit, cls = ''): string {
  return h.icon_url
    ? `<img class="mr-icon ${cls}" src="${escapeHtml(h.icon_url)}" alt="" loading="lazy" referrerpolicy="no-referrer" />`
    : `<div class="mr-icon mr-icon-empty ${cls}">${IC.box}</div>`;
}

function statsHtml(h: SearchHit): string {
  return `
    <span title="Téléchargements">${IC.download}<b>${compactNumber(h.downloads)}</b></span>
    <span title="Abonnés">${IC.heart}<b>${compactNumber(h.follows)}</b></span>
    <span class="mr-stat-date" title="Dernière mise à jour">${IC.clock}${escapeHtml(relativeDate(h.date_modified))}</span>`;
}

// ─── Installation rapide (venu d'une instance) ───────────────

let installed: InstalledMap | null = null;
let installedFor = '';

/** Analyse (en arrière-plan) le dossier de l'instance ciblée pour afficher « Installé » dans la liste. */
async function loadInstalledForTarget(fresh = false): Promise<void> {
  const inst = activeTarget();
  const folder = INSTALL_FOLDER[mrState.browse.kind];
  if (!inst || !folder) { installed = null; installedFor = ''; return; }
  const key = `${inst.id}|${folder}`;
  if (!fresh && installedFor === key && installed) return;
  fresh = fresh || installedFor !== key;   // nouvelle instance ou nouveau dossier : on relit le disque
  installed = null; installedFor = key;
  if (lastHits) renderHits(lastHits);
  const map = await installedProjects(inst, folder, fresh);
  if (installedFor !== key) return;
  installed = map;
  if (lastHits) renderHits(lastHits);
}

function onInstalled(): void { void loadInstalledForTarget(true); }

function quickInstall(slugOrId: string): void {
  const inst = activeTarget();
  const hit = lastHits?.find(h => h.project_id === slugOrId);
  if (!inst || !hit) return;
  void openInstallDialog({
    project: { id: hit.project_id, slug: hit.slug, title: hit.title, icon_url: hit.icon_url },
    kind: mrState.browse.kind, quick: inst,
  });
}

/** Bouton « Télécharger » / pastille « Installé » d'une carte (uniquement quand une instance est ciblée). */
function installControl(h: SearchHit): string {
  if (!activeTarget() || !INSTALL_FOLDER[mrState.browse.kind]) return '';
  if (installed === null) return `<button class="mr-card-dl" disabled title="Vérification de l'instance…">${IC.refresh}</button>`;
  if (installed.has(h.project_id)) return `<span class="mr-card-installed">${IC.check}Installé</span>`;
  return `<button class="mr-card-dl" data-quick="${escapeHtml(h.project_id)}" title="Télécharger dans l'instance">${IC.download}<span>Télécharger</span></button>`;
}

function renderHits(hits: SearchHit[]): void {
  const results = document.getElementById('mr-results');
  if (!results) return;
  const b = mrState.browse;
  if (hits.length === 0) {
    results.innerHTML = `<div class="mr-state">Aucun résultat. Essayez d'autres mots-clés ou retirez des filtres.</div>`;
    return;
  }
  if (b.layout === 'gallery') {
    results.className = 'mr-results mr-gallery';
    results.innerHTML = hits.map(h => {
      const banner = h.featured_gallery
        ? `<div class="mr-gcard-banner" style="background-image:url('${escapeHtml(h.featured_gallery)}')"></div>`
        : `<div class="mr-gcard-banner mr-gcard-banner-empty"></div>`;
      return `
        <article class="mr-gcard" data-slug="${escapeHtml(h.slug)}">
          ${banner}
          <div class="mr-gcard-body">
            ${iconHtml(h, 'mr-icon-sm')}
            <div class="mr-gcard-title"><span class="mr-card-name">${escapeHtml(h.title)}</span><span class="mr-by">par ${escapeHtml(h.author)}</span></div>
            <p class="mr-card-desc">${escapeHtml(h.description)}</p>
            <div class="mr-card-tags">${tagsHtml(h)}</div>
            <div class="mr-card-stats mr-card-stats-inline">${statsHtml(h)}</div>
            ${installControl(h) ? `<div class="mr-gcard-action">${installControl(h)}</div>` : ''}
          </div>
        </article>`;
    }).join('');
    return;
  }
  results.className = 'mr-results';
  results.innerHTML = hits.map(h => `
    <article class="mr-card" data-slug="${escapeHtml(h.slug)}">
      ${iconHtml(h)}
      <div class="mr-card-main">
        <div class="mr-card-title"><span class="mr-card-name">${escapeHtml(h.title)}</span><span class="mr-by">par ${escapeHtml(h.author)}</span></div>
        <p class="mr-card-desc">${escapeHtml(h.description)}</p>
        <div class="mr-card-tags">${tagsHtml(h)}</div>
      </div>
      <div class="mr-card-side">
        <div class="mr-card-stats">${statsHtml(h)}</div>
        ${installControl(h)}
      </div>
    </article>`).join('');
}
