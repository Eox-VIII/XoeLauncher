// ============================================================
//  XoeLauncher — pages/instances.ts
// ============================================================
import { appState, setState, getSelectedAccount } from '../state';
import { saveConfig } from '../config';
import { loadInstances, getInstances, getInstanceById, toggleFavorite, resolveInstanceImage } from '../instances';
import { openInstanceWizard } from './instanceWizard';
import { renderInstanceDetail, initInstanceDetail, setNextInitialTab } from './instanceDetail';
import { accountToLaunchAccount } from '../minecraft/launcher';
import { startLaunch, getLaunchState, subscribeLaunchState, cancelOrTerminateLaunch } from '../minecraft/launchState';
import { showToast } from '../toast';
import { invoke } from '@tauri-apps/api/core';
import { open as openFileDialog } from '@tauri-apps/plugin-dialog';
import { setViewedInstanceId, takePendingInstanceOpen } from '../pageContext';
import { refreshBottomLaunchBar } from '../components/launchBar';
import type { Instance, ModLoader } from '../types';
import { loaderIcon } from '../modrinth/loaderIcons';
import { dropdownHtml } from '../components/dropdown';

// ─── SVG ─────────────────────────────────────────────────────

const SVG = {
  upload: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>`,
  search: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
    stroke-linecap="round" stroke-linejoin="round">
    <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
  </svg>`,
  plus: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
    stroke-linecap="round" stroke-linejoin="round">
    <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
  </svg>`,
  star: `<svg viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.75"
    stroke-linecap="round" stroke-linejoin="round">
    <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
  </svg>`,
  play: `<svg viewBox="0 0 24 24"><polygon points="5 3 19 12 5 21 5 3"/></svg>`,
  stop: `<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>`,
  grid: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
    stroke-linecap="round" stroke-linejoin="round">
    <rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/>
    <rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>
  </svg>`,
  list: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
    stroke-linecap="round" stroke-linejoin="round">
    <line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/>
  </svg>`,
  image: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
    stroke-linecap="round" stroke-linejoin="round">
    <rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/>
    <polyline points="21 15 16 10 5 21"/>
  </svg>`,
  layers: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
    stroke-linecap="round" stroke-linejoin="round">
    <polygon points="12 2 2 7 12 12 22 7 12 2"/>
    <polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>
  </svg>`,
  sort: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
    stroke-linecap="round" stroke-linejoin="round">
    <line x1="4" y1="6" x2="14" y2="6"/><line x1="4" y1="12" x2="11" y2="12"/><line x1="4" y1="18" x2="8" y2="18"/>
    <polyline points="17 4 17 20"/><polyline points="14 17 17 20 20 17"/>
  </svg>`,
  chevron: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
    stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`,
  cube: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"
    stroke-linecap="round" stroke-linejoin="round">
    <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/>
    <polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/>
  </svg>`,
};

const LOADER_LABELS: Record<ModLoader, string> = {
  vanilla:  'Vanilla',
  fabric:   'Fabric',
  forge:    'Forge',
  quilt:    'Quilt',
  neoforge: 'NeoForge',
};

// ─── État local de la page (filtres/tri — non persistés) ─────

type SortKey = 'name' | 'lastPlayed' | 'mcVersion';

let searchQuery   = '';
let versionFilter = '';                   // '' = toutes
let loaderFilters = new Set<ModLoader>();  // vide = tous
let sortKey: SortKey = 'lastPlayed';

// ─── Helpers ─────────────────────────────────────────────────

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function relativeTime(iso?: string): string {
  if (!iso) return 'Jamais jouée';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return 'Jamais jouée';
  const diffSec = Math.max(0, (Date.now() - then) / 1000);

  if (diffSec < 60)          return "À l'instant";
  if (diffSec < 3600)        return `Il y a ${Math.floor(diffSec / 60)} min`;
  if (diffSec < 86400)       return `Il y a ${Math.floor(diffSec / 3600)} h`;
  if (diffSec < 86400 * 30)  return `Il y a ${Math.floor(diffSec / 86400)} j`;
  if (diffSec < 86400 * 365) return `Il y a ${Math.floor(diffSec / (86400 * 30))} mois`;
  return `Il y a ${Math.floor(diffSec / (86400 * 365))} an(s)`;
}

function getFilteredSortedInstances(): Instance[] {
  let list = getInstances().slice();

  if (searchQuery.trim()) {
    const q = searchQuery.trim().toLowerCase();
    list = list.filter(i => i.name.toLowerCase().includes(q));
  }
  if (versionFilter) {
    list = list.filter(i => i.minecraftVersion === versionFilter);
  }
  if (loaderFilters.size > 0) {
    list = list.filter(i => loaderFilters.has(i.modLoader));
  }

  list.sort((a, b) => {
    // Les favoris remontent toujours en premier, quel que soit le tri choisi.
    if (a.favorite !== b.favorite) return a.favorite ? -1 : 1;

    switch (sortKey) {
      case 'name':
        return a.name.localeCompare(b.name, 'fr');
      case 'mcVersion':
        return b.minecraftVersion.localeCompare(a.minecraftVersion, undefined, { numeric: true });
      case 'lastPlayed':
      default: {
        const at = a.lastPlayed ? new Date(a.lastPlayed).getTime() : 0;
        const bt = b.lastPlayed ? new Date(b.lastPlayed).getTime() : 0;
        return bt - at;
      }
    }
  });

  return list;
}

function getUniqueVersions(): string[] {
  const versions = new Set(getInstances().map(i => i.minecraftVersion));
  return Array.from(versions).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
}

// ─── Rendu carte / ligne d'instance ────────────────────────────

function renderInstanceImage(instance: Instance, sizeClass: string): string {
  const modern = appState.instancesImageStyle === 'modern';
  const wrapClass = `instance-image-wrap ${sizeClass} ${modern ? 'modern' : 'classic'}`;
  const pos = instance.iconPosition ?? { x: 50, y: 50 };
  const pixelated = instance.pixelated !== false; // défaut true

  // On affiche toujours le fallback au premier rendu — si l'instance a une
  // icône personnalisée, hydrateInstanceImages() la remplacera dès que
  // le fichier aura été lu depuis .xoelauncher/instances/ (async).
  return `
    <div class="${wrapClass}" data-instance-image="${instance.id}"
         ${instance.icon ? `data-icon-file="${escapeHtml(instance.icon)}"` : ''}
         data-icon-pos-x="${pos.x}" data-icon-pos-y="${pos.y}"
         data-icon-pixelated="${pixelated}">
      <div class="instance-img-fallback">${SVG.cube}</div>
    </div>`;
}

/** Charge en arrière-plan les icônes personnalisées et les injecte dans le DOM une fois prêtes. */
async function hydrateInstanceImages(): Promise<void> {
  const nodes = Array.from(
    document.querySelectorAll<HTMLElement>('[data-icon-file]')
  );
  for (const node of nodes) {
    const filename  = node.dataset['iconFile'];
    if (!filename) continue;
    const posX      = node.dataset['iconPosX'] ?? '50';
    const posY      = node.dataset['iconPosY'] ?? '50';
    const pixelated = node.dataset['iconPixelated'] !== 'false';
    const dataUrl = await resolveInstanceImage(filename);
    if (!dataUrl) continue;
    // L'élément peut avoir disparu du DOM entre-temps (re-render pendant le chargement).
    if (!node.isConnected) continue;
    node.innerHTML = `<img src="${dataUrl}" alt="" class="instance-img ${pixelated ? '' : 'smooth'}"
      style="object-position:${posX}% ${posY}%" />`;
  }
}

function renderCard(instance: Instance): string {
  return `
    <div class="instance-card-item" data-instance-id="${instance.id}">
      ${renderInstanceImage(instance, 'card-image')}
      <div class="instance-card-content">
        <div class="instance-card-top">
          <span class="instance-name">${escapeHtml(instance.name)}</span>
          <button class="instance-fav-btn ${instance.favorite ? 'active' : ''}"
                  data-fav-id="${instance.id}" title="Favori">${SVG.star}</button>
        </div>
        <div class="instance-badges">
          <span class="badge-version">${escapeHtml(instance.minecraftVersion)}</span>
          <span class="badge-loader ${instance.modLoader}">${loaderIcon(instance.modLoader, 'mr-mask-sm')}${LOADER_LABELS[instance.modLoader]}</span>
        </div>
        <div class="instance-lastplayed">${relativeTime(instance.lastPlayed)}</div>
      </div>
      <button class="instance-play-btn card-position" data-play-id="${instance.id}" title="Jouer">
        ${SVG.play}
      </button>
    </div>`;
}

function renderRow(instance: Instance): string {
  return `
    <div class="instance-row-item" data-instance-id="${instance.id}">
      ${renderInstanceImage(instance, 'row-image')}
      <div class="instance-row-content">
        <span class="instance-name">${escapeHtml(instance.name)}</span>
        <div class="instance-badges">
          <span class="badge-version">${escapeHtml(instance.minecraftVersion)}</span>
          <span class="badge-loader ${instance.modLoader}">${loaderIcon(instance.modLoader, 'mr-mask-sm')}${LOADER_LABELS[instance.modLoader]}</span>
        </div>
      </div>
      <div class="instance-row-lastplayed">${relativeTime(instance.lastPlayed)}</div>
      <button class="instance-play-btn row-position" data-play-id="${instance.id}" title="Jouer">
        ${SVG.play}
      </button>
      <button class="instance-fav-btn ${instance.favorite ? 'active' : ''}"
              data-fav-id="${instance.id}" title="Favori">${SVG.star}</button>
    </div>`;
}

// ─── Toolbar (filtres, recherche, tri, vues) ──────────────────

function renderToolbar(): string {
  const versions = getUniqueVersions();
  const loaders: ModLoader[] = ['vanilla', 'fabric', 'forge', 'quilt', 'neoforge'];

  const sortLabels: Record<SortKey, string> = {
    name:       'Nom (A-Z)',
    lastPlayed: 'Dernière jouée',
    mcVersion:  'Version Minecraft',
  };

  return `
    <div class="instances-toolbar" id="instances-toolbar">
      <div class="instances-page-header">
        <p class="page-eyebrow">Bibliothèque</p>
        <h1 class="page-title">Instances</h1>
      </div>

      <div class="toolbar-row-1">
        <div class="search-box">
          ${SVG.search}
          <input type="text" id="instance-search" placeholder="Rechercher une instance…"
                 value="${escapeHtml(searchQuery)}" autocomplete="off" spellcheck="false" />
        </div>

        <button class="btn-import-instance" id="btn-import-instance" title="Créer une instance à partir d'un fichier .mrpack">
          ${SVG.upload}<span>Importer une instance</span>
        </button>
        <button class="btn-create-instance" id="btn-create-instance">
          ${SVG.plus}<span>Créer une instance</span>
        </button>
      </div>

      <div class="toolbar-row-2">
        <div class="filter-chips" id="loader-filter-chips">
          ${loaders.map(l => `
            <button class="filter-chip ${loaderFilters.has(l) ? 'active' : ''}" data-loader="${l}">
              ${loaderIcon(l, 'mr-mask-sm')}${LOADER_LABELS[l]}
            </button>`).join('')}
        </div>

        ${dropdownHtml('version-filter-select', {
          items: [{ value: '', label: 'Toutes les versions' }, ...versions.map(v => ({ value: v }))],
          value: versionFilter,
        })}

        <div class="toolbar-spacer"></div>

        ${dropdownHtml('sort-dropdown', {
          items: (Object.keys(sortLabels) as SortKey[]).map(k => ({ value: k, label: sortLabels[k] })),
          value: sortKey, icon: SVG.sort, alignRight: true,
        })}

        <button class="btn-icon-toggle" id="btn-toggle-image-style"
                title="Style d'image : ${appState.instancesImageStyle === 'modern' ? 'Moderne' : 'Classique'}">
          ${SVG.image}
        </button>

        <button class="btn-icon-toggle" id="btn-toggle-view"
                title="Affichage : ${appState.instancesViewMode === 'grid' ? 'Grille' : 'Liste'}">
          ${appState.instancesViewMode === 'grid' ? SVG.grid : SVG.list}
        </button>
      </div>
    </div>`;
}

// ─── Rendu liste d'instances ────────────────────────────────

function renderInstancesList(): string {
  const list = getFilteredSortedInstances();

  if (getInstances().length === 0) {
    return `
      <div class="instances-empty-state">
        ${SVG.layers}
        <p>Aucune instance pour le moment.</p>
        <span>Créez votre première instance pour commencer à jouer.</span>
      </div>`;
  }

  if (list.length === 0) {
    return `
      <div class="instances-empty-state">
        ${SVG.search}
        <p>Aucun résultat.</p>
        <span>Essayez d'ajuster vos filtres ou votre recherche.</span>
      </div>`;
  }

  if (appState.instancesViewMode === 'grid') {
    return `<div class="instances-grid" id="instances-container">${list.map(renderCard).join('')}</div>`;
  }
  return `<div class="instances-list" id="instances-container">${list.map(renderRow).join('')}</div>`;
}

// ─── Rendu page complète ───────────────────────────────────

export function renderInstances(): string {
  return `
    ${renderToolbar()}
    <div class="instances-body" id="instances-body">
      ${renderInstancesList()}
    </div>`;
}

// ─── Mises à jour partielles ────────────────────────────────

function rerenderList(): void {
  const body = document.getElementById('instances-body');
  if (!body) return;
  body.innerHTML = renderInstancesList();
  bindListEvents();
  void hydrateInstanceImages();
}

function rerenderToolbar(): void {
  const toolbar = document.getElementById('instances-toolbar');
  if (!toolbar) return;
  const tmp = document.createElement('div');
  tmp.innerHTML = renderToolbar();
  toolbar.replaceWith(tmp.firstElementChild!);
  bindToolbarEvents();
}

// ─── Events ──────────────────────────────────────────────────

function bindListEvents(): void {
  document.querySelectorAll<HTMLElement>('.instance-fav-btn').forEach(btn => {
    btn.addEventListener('click', async e => {
      e.stopPropagation();
      const id = btn.dataset['favId']!;
      const updated = await toggleFavorite(id);
      if (updated) rerenderList();
    });
  });

  document.querySelectorAll<HTMLElement>('.instance-play-btn').forEach(btn => {
    btn.addEventListener('click', async e => {
      e.stopPropagation();
      const id = btn.dataset['playId'];
      if (!id) return;
      const launch = getLaunchState();
      if (launch.active && launch.instanceId === id) {
        void cancelOrTerminateLaunch();
      } else {
        void handlePlayClick(id);
      }
    });
  });

  // Clic sur une carte/ligne (hors boutons favori/jouer) → ouvre la page
  // détail de l'instance, en remplaçant le contenu de l'onglet (pas d'overlay).
  document.querySelectorAll<HTMLElement>('.instance-card-item, .instance-row-item').forEach(el => {
    el.addEventListener('click', () => {
      const id = el.dataset['instanceId'];
      if (id) openInstanceDetailView(id);
    });
  });

  updatePlayButtonsLockState();
}

/**
 * Met à jour tous les boutons Jouer de la liste selon l'état de lancement :
 * l'instance en cours affiche un bouton Terminer/Annuler (icône stop),
 * toujours cliquable ; toutes les autres sont désactivées.
 */
function updatePlayButtonsLockState(): void {
  const launch = getLaunchState();
  document.querySelectorAll<HTMLButtonElement>('.instance-play-btn').forEach(btn => {
    const id = btn.dataset['playId'];
    const isRunningOne = launch.active && id === launch.instanceId;
    const locked = launch.active && !isRunningOne;

    btn.disabled = locked;
    btn.classList.toggle('locked', locked);
    btn.classList.toggle('is-stop', isRunningOne);

    // Ce callback est appelé à chaque tick de progression : on ne réécrit
    // l'icône / le titre QUE si le mode du bouton change. Réécrire le SVG à
    // chaque tick faisait perdre le clic (l'élément pressé disparaissait entre
    // mousedown et mouseup), ce qui rendait le bouton Terminer inopérant
    // pendant un téléchargement.
    const mode = isRunningOne
      ? (launch.status === 'running' ? 'stop' : 'cancel')
      : (locked ? `locked:${launch.instanceName}` : 'play');
    if (btn.dataset['mode'] === mode) return;
    btn.dataset['mode'] = mode;

    if (isRunningOne) {
      btn.innerHTML = SVG.stop;
      btn.title = mode === 'stop' ? 'Terminer' : 'Annuler';
    } else {
      btn.innerHTML = SVG.play;
      btn.title = locked ? `${launch.instanceName} est déjà en cours` : 'Jouer';
    }
  });
}

async function handlePlayClick(instanceId: string): Promise<void> {
  if (getLaunchState().active) return; // sécurité — verrou déjà géré par l'UI

  const instance = getInstanceById(instanceId);
  if (!instance) return;

  const account = getSelectedAccount();
  if (!account) {
    showToast('Sélectionnez un compte dans l\'onglet Comptes avant de jouer.', true);
    return;
  }

  try {
    const launchAccount = await accountToLaunchAccount(account);
    await startLaunch(instance, launchAccount);
  } catch (e) {
    showToast(`Erreur au lancement : ${e instanceof Error ? e.message : String(e)}`, true);
  }
}

// Tient les boutons Jouer de la liste à jour en temps réel (verrouillage
// pendant qu'une autre instance tourne, déverrouillage à la fin).
subscribeLaunchState(() => updatePlayButtonsLockState());

/** Revient à la liste des instances depuis la page détail (bouton retour). */
export function goToInstanceList(): void {
  setViewedInstanceId(null);
  const main = document.getElementById('main-content');
  if (!main) return;
  main.innerHTML = renderInstances();
  bindToolbarEvents();
  bindListEvents();
  void hydrateInstanceImages();
  refreshBottomLaunchBar();
}

function openInstanceDetailView(id: string): void {
  const instance = getInstanceById(id);
  if (!instance) return;
  setViewedInstanceId(id);
  const main = document.getElementById('main-content');
  if (!main) return;
  main.innerHTML = renderInstanceDetail(instance);
  void initInstanceDetail(instance, goToInstanceList);
  refreshBottomLaunchBar();
}

function bindToolbarEvents(): void {
  const searchInput = document.getElementById('instance-search') as HTMLInputElement | null;
  searchInput?.addEventListener('input', () => {
    searchQuery = searchInput.value;
    rerenderList();
  });

  document.querySelectorAll<HTMLElement>('.filter-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      const loader = chip.dataset['loader'] as ModLoader;
      if (loaderFilters.has(loader)) loaderFilters.delete(loader);
      else                            loaderFilters.add(loader);
      chip.classList.toggle('active');
      rerenderList();
    });
  });

  const versionSelect = document.getElementById('version-filter-select') as HTMLSelectElement | null;
  versionSelect?.addEventListener('change', () => {
    versionFilter = versionSelect.value;
    rerenderList();
  });

  const sortSelect = document.getElementById('sort-dropdown') as HTMLSelectElement | null;
  sortSelect?.addEventListener('change', () => {
    sortKey = sortSelect.value as SortKey;
    rerenderList();
  });

  document.getElementById('btn-toggle-image-style')?.addEventListener('click', async () => {
    const next = appState.instancesImageStyle === 'modern' ? 'classic' : 'modern';
    setState({ instancesImageStyle: next });
    await saveConfig();
    rerenderToolbar();
    rerenderList();
  });

  document.getElementById('btn-toggle-view')?.addEventListener('click', async () => {
    const next = appState.instancesViewMode === 'grid' ? 'list' : 'grid';
    setState({ instancesViewMode: next });
    await saveConfig();
    rerenderToolbar();
    rerenderList();
  });

  document.getElementById('btn-import-instance')?.addEventListener('click', () => { void importMrpack(); });

  document.getElementById('btn-create-instance')?.addEventListener('click', () => {
    openInstanceWizard(async () => {
      await loadInstances();
      rerenderToolbar();
      rerenderList();
    });
  });
}

/** Crée une instance à partir d'un .mrpack local : même parcours qu'un modpack téléchargé depuis Modrinth. */
async function importMrpack(): Promise<void> {
  let picked: string | string[] | null;
  try {
    picked = await openFileDialog({ multiple: false, filters: [{ name: 'Modpack Modrinth', extensions: ['mrpack'] }] });
  } catch (e) { showToast(`Sélection impossible : ${String(e)}`, true); return; }
  const source = Array.isArray(picked) ? picked[0] : picked;
  if (!source) return;
  const id = `local-${Date.now().toString(36)}`;
  try {
    const info = await invoke<{
      path: string; name: string; summary: string; versionId: string;
      minecraft: string; loader: string; loaderVersion: string; fileCount: number;
    }>('mrpack_import_local', { id, source });
    const loader = (['fabric', 'forge', 'quilt', 'neoforge'].includes(info.loader) ? info.loader : 'vanilla') as ModLoader;
    await openInstanceWizard(async () => {
      await loadInstances();
      rerenderToolbar();
      rerenderList();
    }, {
      name: info.name || source.split(/[\\/]/).pop()!.replace(/\.mrpack$/i, ''),
      minecraftVersion: info.minecraft, modLoader: loader, modLoaderVersion: info.loaderVersion,
      iconUrl: null, mrpack: { id, path: info.path },
    });
  } catch (e) {
    showToast(`Modpack inutilisable : ${String(e)}`, true);
  }
}

// ─── Init page ────────────────────────────────────────────────

export async function initInstances(): Promise<void> {
  setViewedInstanceId(null);
  await loadInstances();
  const body = document.getElementById('instances-body');
  if (body) body.innerHTML = renderInstancesList();
  bindToolbarEvents();
  bindListEvents();
  void hydrateInstanceImages();
  const pending = takePendingInstanceOpen();
  if (pending && getInstanceById(pending.id)) { setNextInitialTab(pending.tab); openInstanceDetailView(pending.id); }
}
