// ============================================================
//  XoeLauncher — pages/instanceTabs/content.ts
//  Logique partagée : Mods / Packs de ressources / Shaders
// ============================================================
import { invoke } from '@tauri-apps/api/core';
import { open as openFileDialog } from '@tauri-apps/plugin-dialog';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { showToast } from '../../toast';
import { openModrinthForInstance, openModrinthProject } from '../../modrinth/state';
import { scanInstance } from '../../modrinth/installed';
import type { ProjectKind } from '../../modrinth/api';
import type { Instance, ContentItem, ContentKind } from '../../types';

const MODRINTH_KIND: Record<ContentKind, ProjectKind> = { mods: 'mod', resourcepacks: 'resourcepack', shaderpacks: 'shader' };

const KIND_CONFIG: Record<ContentKind, {
  folder: string; ext: string; label: string; singular: string; listCommand: string;
}> = {
  mods:          { folder: 'mods',          ext: 'jar', label: 'Mods',               singular: 'mod',                listCommand: 'list_mods' },
  resourcepacks: { folder: 'resourcepacks', ext: 'zip', label: 'Packs de ressources', singular: 'pack de ressources', listCommand: 'list_resourcepacks' },
  shaderpacks:   { folder: 'shaderpacks',   ext: 'zip', label: 'Shaders',             singular: 'shader',             listCommand: 'list_shaderpacks' },
};

const SVG = {
  plus: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
    stroke-linecap="round" stroke-linejoin="round">
    <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
  </svg>`,
  trash: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
    stroke-linecap="round" stroke-linejoin="round">
    <polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
    <path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/>
  </svg>`,
  file: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"
    stroke-linecap="round" stroke-linejoin="round">
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>
  </svg>`,
  upload: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"
    stroke-linecap="round" stroke-linejoin="round">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
    <polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>
  </svg>`,
};

let items: ContentItem[] = [];
let boundInstance: Instance;
let boundKind: ContentKind;
let dragUnlisten: (() => void) | null = null;

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ─── Rendu ───────────────────────────────────────────────────

export function renderContentTab(_instance: Instance, kind: ContentKind): string {
  const cfg = KIND_CONFIG[kind];
  const addLabel = kind === 'mods' ? 'Ajouter un mod' : `Ajouter un ${cfg.singular}`;

  return `
    <div class="tab-section">
      <div class="content-tab-header">
        <p class="tab-section-label">${cfg.label}<span class="content-scan" id="content-scan" hidden>Identification Modrinth…</span></p>
        <button class="btn-create-instance content-add-btn" id="content-add-btn">
          ${SVG.plus}<span>${addLabel}</span>
        </button>
      </div>
      <div class="content-list" id="content-list">
        <div class="skin-cards-loading">Analyse du dossier ${cfg.folder}…</div>
      </div>
    </div>

    <div class="modal-overlay hidden" id="content-add-modal">
      <div class="modal-card content-add-card">
        <h2 class="modal-title">${addLabel}</h2>
        <p class="modal-sub">Formats acceptés : <strong>.${cfg.ext}</strong></p>
        <div class="content-dropzone" id="content-dropzone">
          ${SVG.upload}
          <p>Glissez-déposez vos fichiers .${cfg.ext} ici</p>
          <span class="content-dropzone-or">ou</span>
          <button type="button" class="btn-primary" id="content-browse-btn">Parcourir…</button>
        </div>
        <button type="button" class="content-modrinth-btn" id="content-modrinth-btn">
          <span>Chercher sur Modrinth</span>
        </button>
        <div class="modal-actions">
          <button class="btn-ghost" id="content-add-cancel">Fermer</button>
        </div>
      </div>
    </div>`;
}

function renderItemRow(item: ContentItem): string {
  const icon = item.icon_base64 && /^[A-Za-z0-9+/=]+$/.test(item.icon_base64)
    ? `<img src="data:image/png;base64,${item.icon_base64}" class="content-item-icon" alt="" />`
    : `<div class="content-item-icon-fallback">${SVG.file}</div>`;

  return `
    <div class="content-item-row" data-filename="${escapeHtml(item.filename)}">
      ${icon}
      <span class="content-item-name">${escapeHtml(item.name)}</span>
      <button class="content-item-delete" data-filename="${escapeHtml(item.filename)}" title="Supprimer">
        ${SVG.trash}
      </button>
    </div>`;
}

// ─── Chargement / liste ──────────────────────────────────────

async function loadAndRenderList(): Promise<void> {
  const list = document.getElementById('content-list');
  if (!list) return;
  const cfg = KIND_CONFIG[boundKind];

  if (!boundInstance.gameDir) {
    list.innerHTML = `<div class="content-empty-state">Aucun dossier de jeu défini pour cette instance.</div>`;
    return;
  }

  try {
    items = await invoke<ContentItem[]>(cfg.listCommand, { gameDir: boundInstance.gameDir });
  } catch (e) {
    list.innerHTML = `<div class="content-empty-state">Erreur : ${escapeHtml(String(e))}</div>`;
    return;
  }

  if (items.length === 0) {
    list.innerHTML = `<div class="content-empty-state">Aucun ${cfg.singular} trouvé dans <code>${cfg.folder}</code>.</div>`;
    return;
  }

  list.innerHTML = items.map(renderItemRow).join('');
  bindItemEvents();
  void labelModrinthFiles();
}

let scanToken = 0;

/** En arrière-plan : reconnaît les fichiers qui viennent de Modrinth et leur ajoute une étiquette. */
async function labelModrinthFiles(): Promise<void> {
  const my = ++scanToken;
  const status = document.getElementById('content-scan');
  if (status) status.hidden = false;
  try {
    const files = await scanInstance(boundInstance, KIND_CONFIG[boundKind].folder, true);
    if (my !== scanToken) return;
    const known = new Map(files.filter(f => f.version).map(f => [f.filename, f]));
    document.querySelectorAll<HTMLElement>('.content-item-row').forEach(row => {
      const f = known.get(row.dataset['filename'] ?? '');
      const v = f?.version;
      if (!f || !v || row.querySelector('.content-mr-badge')) return;
      // Pas d'icône dans le fichier : on prend celle du projet sur Modrinth.
      const fallback = row.querySelector('.content-item-icon-fallback');
      if (fallback && f.project?.icon_url) {
        const img = document.createElement('img');
        img.className = 'content-item-icon content-item-icon-mr';
        img.alt = ''; img.referrerPolicy = 'no-referrer'; img.src = f.project.icon_url;
        img.addEventListener('error', () => img.replaceWith(fallback), { once: true });
        fallback.replaceWith(img);
      }
      const badge = document.createElement('button');
      badge.className = 'content-mr-badge';
      badge.title = `Vient de Modrinth (version ${v.version_number}) — ouvrir la page du projet`;
      badge.innerHTML = '<span>Modrinth</span>';
      badge.addEventListener('click', () => openModrinthProject(v.project_id, { instanceId: boundInstance.id, tab: boundKind }));
      row.querySelector('.content-item-delete')?.insertAdjacentElement('beforebegin', badge);
    });
  } catch (e) {
    console.warn('Identification Modrinth impossible :', e);
  } finally {
    if (my === scanToken && status) status.hidden = true;
  }
}

function bindItemEvents(): void {
  document.querySelectorAll<HTMLElement>('.content-item-delete').forEach(btn => {
    btn.addEventListener('click', async () => {
      const filename = btn.dataset['filename']!;
      try {
        await invoke('delete_content_file', {
          gameDir: boundInstance.gameDir,
          subfolder: KIND_CONFIG[boundKind].folder,
          filename,
        });
        showToast('Supprimé.');
        await loadAndRenderList();
      } catch (e) { showToast(`Erreur : ${String(e)}`, true); }
    });
  });
}

// ─── Modale d'ajout (parcourir + drag & drop natif) ────────────

async function openAddModal(): Promise<void> {
  const modal = document.getElementById('content-add-modal');
  if (!modal) return;

  // Déplace la modale en enfant direct de #app : sinon, en restant dans
  // .content-list (qui vit dans .main, zone défilable), une position:fixed
  // se centre sur la portion actuellement scrollée plutôt que sur la
  // fenêtre entière — l'utilisateur devait alors faire défiler la liste
  // pour la voir. Même technique "portail" que pour les menus du wizard.
  if (modal.parentElement?.id !== 'app') {
    const appEl = document.getElementById('app') ?? document.body;
    appEl.appendChild(modal);
    modal.classList.add('content-modal-portal');
  }

  modal.classList.remove('hidden');
  modal.classList.add('visible');

  // Le drag & drop natif de Tauri fournit de vrais chemins fichiers
  // (contrairement à l'API HTML5 DataTransfer, qui ne les expose jamais
  // par sécurité dans un navigateur classique).
  try {
    const webview = getCurrentWebview();
    dragUnlisten = await webview.onDragDropEvent(async (event) => {
      const dropzone = document.getElementById('content-dropzone');
      if (event.payload.type === 'over') {
        dropzone?.classList.add('drag-over');
      } else if (event.payload.type === 'drop') {
        dropzone?.classList.remove('drag-over');
        await addFiles(event.payload.paths);
      } else {
        dropzone?.classList.remove('drag-over');
      }
    });
  } catch (e) {
    console.warn('Drag & drop natif indisponible :', e);
  }
}

function closeAddModal(): void {
  const modal = document.getElementById('content-add-modal');
  modal?.classList.remove('visible');
  modal?.classList.add('hidden');
  if (dragUnlisten) { dragUnlisten(); dragUnlisten = null; }
}

/** Retire toute modale précédemment déplacée dans #app — appelé avant
 * chaque (re)liage d'onglet pour éviter les doublons d'id orphelins. */
function cleanupModalPortal(): void {
  document.querySelectorAll('.content-modal-portal').forEach(el => el.remove());
}

async function browseForFiles(): Promise<void> {
  const cfg = KIND_CONFIG[boundKind];
  try {
    const selected = await openFileDialog({
      multiple: true,
      filters: [{ name: cfg.label, extensions: [cfg.ext] }],
    });
    if (!selected) return;
    const paths = Array.isArray(selected) ? selected : [selected];
    await addFiles(paths);
  } catch (e) {
    console.warn('Sélection de fichiers annulée ou échouée :', e);
  }
}

async function addFiles(paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  const cfg = KIND_CONFIG[boundKind];

  if (!boundInstance.gameDir) {
    showToast('Aucun dossier de jeu défini pour cette instance.', true);
    return;
  }

  try {
    const copied: string[] = await invoke('copy_files_to_dir', {
      paths,
      gameDir: boundInstance.gameDir,
      subfolder: cfg.folder,
      allowedExt: cfg.ext,
    });
    if (copied.length === 0) {
      showToast(`Aucun fichier .${cfg.ext} valide dans la sélection.`, true);
    } else {
      showToast(`${copied.length} fichier(s) ajouté(s).`);
      closeAddModal();
      await loadAndRenderList();
    }
  } catch (e) {
    showToast(`Erreur : ${String(e)}`, true);
  }
}

// ─── Init ────────────────────────────────────────────────────

export async function bindContentTab(instance: Instance, kind: ContentKind): Promise<void> {
  boundInstance = instance;
  boundKind = kind;

  cleanupModalPortal();
  await loadAndRenderList();

  document.getElementById('content-add-btn')?.addEventListener('click', openAddModal);
  document.getElementById('content-add-cancel')?.addEventListener('click', closeAddModal);
  document.getElementById('content-browse-btn')?.addEventListener('click', browseForFiles);
  document.getElementById('content-modrinth-btn')?.addEventListener('click', () => {
    closeAddModal();
    cleanupModalPortal();
    openModrinthForInstance(boundInstance, MODRINTH_KIND[boundKind]);
  });
}
