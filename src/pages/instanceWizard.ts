// ============================================================
//  XoeLauncher — pages/instanceWizard.ts
//  Assistant de création d'instance en 3 étapes
// ============================================================
import { getInstanceDefaults, applyDefaultsToNewInstance } from '../gameOptions/defaults';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open as openFolderDialog } from '@tauri-apps/plugin-dialog';
import { showToast } from '../toast';
import { saveInstance, generateInstanceId } from '../instances';
import {
  getVersionManifest, filterReleases, filterSnapshots, filterHistorical,
  type MojangVersionEntry,
} from '../minecraft/versionManifest';
import {
  listLoaderVersions, pickDefaultLoaderVersion,
  type LoaderVersion, type RealLoader,
} from '../minecraft/loaderVersions';
import type { Instance, ModLoader } from '../types';
import { loaderIcon } from '../modrinth/loaderIcons';
import { dropdownHtml } from '../components/dropdown';

// ─── Mod loaders ─────────────────────────────────────────────
// Les versions de chaque loader sont récupérées en ligne (minecraft/loaderVersions.ts),
// uniquement celles compatibles avec la version de Minecraft choisie.

const LOADER_LABELS: Record<ModLoader, string> = {
  vanilla: 'Vanilla', fabric: 'Fabric', forge: 'Forge', quilt: 'Quilt', neoforge: 'NeoForge',
};

// ─── SVG ─────────────────────────────────────────────────────

const SVG = {
  close: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
    stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,
  upload: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
    stroke-linecap="round" stroke-linejoin="round">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
    <polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>
  </svg>`,
  grid: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
    stroke-linecap="round" stroke-linejoin="round">
    <rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/>
    <rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>
  </svg>`,
  search: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
    stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>`,
  chevron: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
    stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`,
  folder: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
    stroke-linecap="round" stroke-linejoin="round">
    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
  </svg>`,
  check: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"
    stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`,
  cube: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"
    stroke-linecap="round" stroke-linejoin="round">
    <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/>
    <polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/>
  </svg>`,
};

// ─── État du wizard ──────────────────────────────────────────

interface IconFile { dataUrl: string; bytes: Uint8Array; ext: string; }

interface WizardState {
  step: 1 | 2 | 3;
  name: string;
  icon: IconFile | null;
  iconPos: { x: number; y: number };
  pixelated: boolean;
  showSnapshots: boolean;
  showHistorical: boolean;
  minecraftVersion: string;
  modLoader: ModLoader;
  modLoaderVersion: string;
  gameDir: string;
  gameDirCustom: boolean;
  ramMB: number;
  minecraftDir: string;              // dossier .minecraft détecté, résolu à l'ouverture du wizard
  mcVersions: MojangVersionEntry[];  // manifeste Mojang, résolu à l'ouverture du wizard
  loaderData: Partial<Record<RealLoader, LoaderData>>;  // versions de loaders pour loaderDataMc
  loaderDataMc: string;              // version de Minecraft pour laquelle loaderData a été demandé
  presetMc: string;                  // version de Minecraft imposée par un modpack (vide sinon)
  presetLoaderVersion: string;       // version de loader demandée par un modpack (vide sinon)
  mrpack: { id: string; path: string } | null;  // modpack Modrinth à installer après la création
}

/** Valeurs préremplies quand l'assistant est ouvert depuis un modpack Modrinth. */
export interface WizardPreset {
  name: string;
  minecraftVersion: string;
  modLoader: ModLoader;
  modLoaderVersion: string;
  iconUrl?: string | null;
  mrpack: { id: string; path: string };
}

interface LoaderData { status: 'loading' | 'ok' | 'error'; items: LoaderVersion[]; error?: string; }

function freshState(): WizardState {
  return {
    step: 1,
    name: '',
    icon: null,
    iconPos: { x: 50, y: 50 },
    pixelated: true,
    showSnapshots: false,
    showHistorical: false,
    minecraftVersion: '',
    modLoader: 'vanilla',
    modLoaderVersion: '',
    gameDir: '',
    gameDirCustom: false,
    ramMB: getInstanceDefaults().ramMaxMB,
    minecraftDir: '',
    mcVersions: [],
    loaderData: {},
    loaderDataMc: '',
    presetMc: '',
    presetLoaderVersion: '',
    mrpack: null,
  };
}

let wiz: WizardState = freshState();
let onCreatedCallback: (() => void) | null = null;

// ─── Helpers ─────────────────────────────────────────────────

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function slugify(name: string): string {
  return name.trim().toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'instance';
}

/** Joint des segments de chemin en devinant le séparateur utilisé par la base
 * (rétro-slash détecté ⇒ chemin Windows, sinon slash Unix). */
function joinPath(base: string, ...parts: string[]): string {
  const sep = base.includes('\\') ? '\\' : '/';
  const cleanBase = base.replace(/[\\/]+$/, '');
  return [cleanBase, ...parts].join(sep);
}

/** Chemin absolu par défaut du dossier de jeu, basé sur le .minecraft détecté. */
function defaultGameDir(name: string): string {
  const slug = slugify(name) || 'instance';
  if (!wiz.minecraftDir) return `.minecraft/instances/${slug}`; // repli si pas encore résolu
  return joinPath(wiz.minecraftDir, 'instances', slug);
}

/** Facteur de zoom actuel de l'interface (voir pages/settings.ts). */
// ─── Ouverture / fermeture ───────────────────────────────────

export async function openInstanceWizard(onCreated: () => void, preset?: WizardPreset): Promise<void> {
  wiz = freshState();
  onCreatedCallback = onCreated;

  // Résout en parallèle le dossier .minecraft détecté (pour l'étape 3) et le
  // manifeste des versions Minecraft (pour le sélecteur de version à l'étape 2),
  // avant le premier rendu.
  const [minecraftDir, mcVersions] = await Promise.all([
    invoke<string>('get_minecraft_dir').catch(e => {
      console.warn('Détection du dossier .minecraft impossible :', e);
      return '';
    }),
    getVersionManifest(),
  ]);
  wiz.minecraftDir = minecraftDir;
  wiz.mcVersions = mcVersions;
  if (preset) await applyPreset(preset);

  let modal = document.getElementById('instance-wizard-modal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'instance-wizard-modal';
    // Attaché à #app (et non document.body) pour hériter du zoom
    // appliqué par les Paramètres → Taille de l'interface.
    const appEl = document.getElementById('app') ?? document.body;
    appEl.appendChild(modal);
  }
  modal.className = 'modal-overlay visible wizard-overlay';
  render();
}

/** Convertit une image distante en PNG (les icônes Modrinth sont souvent en WebP). */
async function iconFromUrl(url: string): Promise<IconFile | null> {
  try {
    const res = await invoke<{ base64: string; ext: string }>('modrinth_fetch_image', { url });
    const raw = Uint8Array.from(atob(res.base64), c => c.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([raw]));
    const canvas = document.createElement('canvas');
    canvas.width = bmp.width; canvas.height = bmp.height;
    canvas.getContext('2d')!.drawImage(bmp, 0, 0);
    const blob: Blob | null = await new Promise(r => canvas.toBlob(r, 'image/png'));
    if (!blob) return null;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return { dataUrl: await bytesToDataUrl(bytes, 'image/png'), bytes, ext: 'png' };
  } catch (e) {
    console.warn("Icône du modpack indisponible :", e);
    return null;
  }
}

async function applyPreset(p: WizardPreset): Promise<void> {
  wiz.name = p.name.slice(0, 48);
  wiz.minecraftVersion = p.minecraftVersion;
  wiz.presetMc = p.minecraftVersion;
  wiz.modLoader = p.modLoader;
  wiz.presetLoaderVersion = p.modLoaderVersion;
  wiz.mrpack = p.mrpack;
  const entry = wiz.mcVersions.find(v => v.id === p.minecraftVersion);
  if (entry?.type === 'snapshot') wiz.showSnapshots = true;
  else if (entry && entry.type !== 'release') wiz.showHistorical = true;
  if (p.iconUrl) wiz.icon = await iconFromUrl(p.iconUrl);
}

function discardMrpack(): void {
  if (!wiz.mrpack) return;
  void invoke('mrpack_cleanup', { path: wiz.mrpack.path }).catch(() => {});
  wiz.mrpack = null;
}

function closeWizard(): void {
  const modal = document.getElementById('instance-wizard-modal');
  if (!modal) return;
  discardMrpack();
  cleanupPortalMenus();
  modal.className = 'modal-overlay hidden wizard-overlay';
  modal.innerHTML = '';
}

// ─── Rendu principal ─────────────────────────────────────────

function render(): void {
  const modal = document.getElementById('instance-wizard-modal');
  if (!modal) return;

  cleanupPortalMenus();

  modal.innerHTML = `
    <div class="wizard-card">
      <div class="wizard-header">
        <div>
          <p class="wizard-eyebrow">Nouvelle instance</p>
          <h2 class="wizard-title">${stepTitle()}</h2>
        </div>
        <button class="wizard-close" id="wiz-close">${SVG.close}</button>
      </div>

      <div class="wizard-steps-indicator">
        ${[1, 2, 3].map(n => `
          <div class="wizard-step-dot ${wiz.step === n ? 'active' : ''} ${wiz.step > n ? 'done' : ''}">
            <span>${wiz.step > n ? SVG.check : n}</span>
          </div>
          ${n < 3 ? '<div class="wizard-step-line"></div>' : ''}
        `).join('')}
      </div>

      <div class="wizard-body" id="wizard-body">
        ${wiz.step === 1 ? renderStep1() : wiz.step === 2 ? renderStep2() : renderStep3()}
      </div>

      <div class="wizard-footer">
        <button class="btn-ghost" id="wiz-back" ${wiz.step === 1 ? 'disabled style="visibility:hidden"' : ''}>
          Retour
        </button>
        <button class="btn-primary" id="wiz-next">
          ${wiz.step === 3 ? "Créer l'instance" : 'Suivant'}
        </button>
      </div>
    </div>`;

  bindGlobalEvents();
  if (wiz.step === 1) bindStep1();
  if (wiz.step === 2) bindStep2();
  if (wiz.step === 3) bindStep3();
}

function stepTitle(): string {
  if (wiz.step === 1) return 'Nom et icône';
  if (wiz.step === 2) return 'Version du jeu';
  return 'Configuration';
}

// ─── Étape 1 : Nom + Icône ────────────────────────────────────

function renderStep1(): string {
  const bg = wiz.icon
    ? `background-image:url(${wiz.icon.dataUrl});background-size:cover;background-position:${wiz.iconPos.x}% ${wiz.iconPos.y}%;`
    : '';

  return `
    <div class="wizard-field">
      <label class="wizard-label">Nom de l'instance</label>
      <input type="text" id="wiz-name" class="wizard-input" maxlength="48"
             placeholder="Ma nouvelle instance" value="${escapeHtml(wiz.name)}" autocomplete="off" spellcheck="false" />
    </div>

    <div class="wizard-icon-layout">
      <div class="wizard-icon-editor">
        <label class="wizard-label">Icône</label>
        <div class="wizard-icon-main ${wiz.pixelated ? 'pixelated' : ''}" id="wiz-icon-main" style="${bg}">
          ${!wiz.icon ? `<div class="wizard-icon-placeholder">${SVG.cube}</div>` : ''}
        </div>
        <p class="wizard-hint">Glissez l'image pour choisir la partie visible.</p>

        <div class="wizard-icon-actions">
          <button type="button" class="btn-icon-outline-text" id="wiz-pick-icon">
            ${SVG.upload}<span>Choisir une image</span>
          </button>
          <input type="file" id="wiz-icon-input" accept="image/png,image/jpeg,image/gif" style="display:none" />
          <button type="button" class="btn-icon-toggle ${wiz.pixelated ? 'active' : ''}"
                  id="wiz-toggle-pixelated" title="Vue pixel par pixel">
            ${SVG.grid}
          </button>
        </div>
      </div>

      <div class="wizard-icon-previews">
        <label class="wizard-label">Aperçu des styles</label>
        <div class="wizard-mini-grid">
          ${miniPreview('classic', 'card', 'Classique · Cartes')}
          ${miniPreview('modern', 'card', 'Moderne · Cartes')}
          ${miniPreview('classic', 'row', 'Classique · Lignes')}
          ${miniPreview('modern', 'row', 'Moderne · Lignes')}
        </div>
      </div>
    </div>`;
}

function miniPreview(style: 'classic' | 'modern', layout: 'row' | 'card', label: string): string {
  const bg = wiz.icon
    ? `background-image:url(${wiz.icon.dataUrl});background-size:cover;background-position:${wiz.iconPos.x}% ${wiz.iconPos.y}%;`
    : '';
  const fallback = !wiz.icon ? `<div class="mini-image-fallback">${SVG.cube}</div>` : '';

  return `
    <div class="wizard-mini-item">
      <div class="wizard-mini-preview layout-${layout} ${style}">
        <div class="mini-image ${style} ${wiz.pixelated ? 'pixelated' : ''}" style="${bg}">${fallback}</div>
        <div class="mini-body">
          <div class="mini-bar mini-bar-title"></div>
          <div class="mini-bar mini-bar-badges"></div>
        </div>
      </div>
      <span class="wizard-mini-label">${label}</span>
    </div>`;
}

function refreshIconPreviews(): void {
  const body = document.getElementById('wizard-body');
  if (!body || wiz.step !== 1) return;
  body.innerHTML = renderStep1();
  bindStep1();
}

function bindStep1(): void {
  const nameInput = document.getElementById('wiz-name') as HTMLInputElement | null;
  nameInput?.addEventListener('input', () => { wiz.name = nameInput.value; });

  const pickBtn   = document.getElementById('wiz-pick-icon');
  const fileInput = document.getElementById('wiz-icon-input') as HTMLInputElement | null;
  pickBtn?.addEventListener('click', () => fileInput?.click());

  fileInput?.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    const buf   = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const ext   = (file.name.split('.').pop() || 'png').toLowerCase();
    const dataUrl = await bytesToDataUrl(bytes, file.type || 'image/png');
    wiz.icon    = { dataUrl, bytes, ext };
    wiz.iconPos = { x: 50, y: 50 };
    refreshIconPreviews();
  });

  document.getElementById('wiz-toggle-pixelated')?.addEventListener('click', () => {
    wiz.pixelated = !wiz.pixelated;
    refreshIconPreviews();
  });

  // Glisser pour repositionner le point focal de l'image
  const mainPreview = document.getElementById('wiz-icon-main');
  mainPreview?.addEventListener('pointerdown', e => {
    if (!wiz.icon) return;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const rect = el.getBoundingClientRect();
    const startX = e.clientX, startY = e.clientY;
    const startPos = { ...wiz.iconPos };

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      wiz.iconPos.x = clamp(startPos.x - (dx / rect.width) * 100, 0, 100);
      wiz.iconPos.y = clamp(startPos.y - (dy / rect.height) * 100, 0, 100);
      el.style.backgroundPosition = `${wiz.iconPos.x}% ${wiz.iconPos.y}%`;
      updateMiniPreviewPositions();
    };
    const onUp = () => {
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
  });
}

function updateMiniPreviewPositions(): void {
  document.querySelectorAll<HTMLElement>('.mini-image').forEach(el => {
    el.style.backgroundPosition = `${wiz.iconPos.x}% ${wiz.iconPos.y}%`;
  });
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function bytesToDataUrl(bytes: Uint8Array, mime: string): Promise<string> {
  return new Promise(resolve => {
    const blob = new Blob([new Uint8Array(bytes)], { type: mime });
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.readAsDataURL(blob);
  });
}

// ─── Étape 2 : Version du jeu ─────────────────────────────────

function renderStep2(): string {
  const mcGroups: { label: string; items: string[] }[] = [
    { label: 'Releases', items: filterReleases(wiz.mcVersions) },
  ];
  if (wiz.showSnapshots)  mcGroups.push({ label: 'Snapshots', items: filterSnapshots(wiz.mcVersions) });
  if (wiz.showHistorical) mcGroups.push({ label: 'Versions historiques', items: filterHistorical(wiz.mcVersions) });

  return `
    <div class="wizard-field">
      <div class="wizard-label-row">
        <label class="wizard-label">Version de Minecraft</label>
        <div class="wizard-version-toggles">
          <button type="button" class="wizard-snapshot-toggle ${wiz.showSnapshots ? 'active' : ''}" id="wiz-toggle-snapshots">
            <span class="mini-checkbox">${wiz.showSnapshots ? SVG.check : ''}</span>
            Snapshots
          </button>
          <button type="button" class="wizard-snapshot-toggle ${wiz.showHistorical ? 'active' : ''}" id="wiz-toggle-historical">
            <span class="mini-checkbox">${wiz.showHistorical ? SVG.check : ''}</span>
            Versions historiques
          </button>
        </div>
      </div>
      ${renderGroupedDropdown('wiz-mc-version', mcGroups, wiz.minecraftVersion, 'Choisir une version…')}
      ${wiz.mcVersions.length === 0
        ? `<p class="wizard-hint wizard-hint-warning">
             Impossible de récupérer la liste des versions Minecraft (hors-ligne et aucun cache local).
             Vérifiez votre connexion et rouvrez cet assistant.
           </p>`
        : ''}
    </div>

    <div id="wiz-loader-section">${renderLoaderSection()}</div>`;
}

const REAL_LOADERS: RealLoader[] = ['fabric', 'forge', 'quilt', 'neoforge'];

/** Chip de loader : grisé quand on sait qu'il ne supporte pas la version de Minecraft choisie. */
function loaderUnavailable(l: ModLoader): boolean {
  if (l === 'vanilla') return false;
  const d = wiz.loaderData[l];
  return !!wiz.minecraftVersion && d?.status === 'ok' && d.items.length === 0;
}

function renderLoaderSection(): string {
  const loaders: ModLoader[] = ['vanilla', ...REAL_LOADERS];
  let versionField = '';

  if (wiz.modLoader !== 'vanilla') {
    const d = wiz.loaderData[wiz.modLoader];
    let inner: string;
    if (!wiz.minecraftVersion) {
      inner = `<p class="wizard-hint">Choisissez d'abord une version de Minecraft.</p>`;
    } else if (!d || d.status === 'loading') {
      inner = `<p class="wizard-hint">Chargement des versions…</p>`;
    } else if (d.status === 'error') {
      inner = `<p class="wizard-hint wizard-hint-warning">${escapeHtml(d.error ?? 'Erreur inconnue')}
        Cliquez à nouveau sur ${LOADER_LABELS[wiz.modLoader]} pour réessayer.</p>`;
    } else {
      const badges: Record<string, string> = {};
      for (const v of d.items) {
        if (v.recommended) badges[v.version] = 'Recommandée';
        else if (!v.stable) badges[v.version] = 'Bêta';
      }
      inner = renderSearchableDropdown('wiz-loader-version', d.items.map(v => v.version),
        wiz.modLoaderVersion, 'Choisir une version…', badges);
    }
    versionField = `
      <div class="wizard-field" id="wiz-loader-version-field">
        <label class="wizard-label">Version de ${LOADER_LABELS[wiz.modLoader]}</label>
        ${inner}
      </div>`;
  }

  return `
    <div class="wizard-field">
      <label class="wizard-label">Mod loader</label>
      <div class="wizard-loader-grid">
        ${loaders.map(l => {
          const off = loaderUnavailable(l);
          return `<button type="button" class="wizard-loader-chip ${wiz.modLoader === l ? 'active' : ''} ${off ? 'unavailable' : ''}"
                    data-loader="${l}" ${off ? `disabled title="${LOADER_LABELS[l]} ne supporte pas Minecraft ${escapeHtml(wiz.minecraftVersion)}"` : ''}>
            ${loaderIcon(l, 'mr-mask-sm')}${LOADER_LABELS[l]}
          </button>`;
        }).join('')}
      </div>
    </div>
    ${versionField}`;
}

/** Menu déroulant (unique dans le launcher) groupé — utilisé pour la version Minecraft (Releases / Snapshots / …). */
function renderGroupedDropdown(
  id: string,
  groups: { label: string; items: string[] }[],
  selected: string,
  placeholder: string,
): string {
  return dropdownHtml(id, {
    items: groups.flatMap(g => g.items.map(v => ({ value: v, group: g.label }))),
    value: selected, placeholder, full: true, searchable: true,
  });
}

function renderSearchableDropdown(
  id: string, options: string[], selected: string, placeholder: string,
  badges: Record<string, string> = {},
): string {
  return dropdownHtml(id, {
    items: options.map(v => ({ value: v, badge: badges[v] })),
    value: selected, placeholder, full: true, searchable: true,
  });
}

/** Les menus sont déplacés dans <body> à l'ouverture : on retire ceux qui resteraient ouverts avant un nouveau rendu. */
function cleanupPortalMenus(): void {
  document.querySelectorAll('.xd-menu').forEach(el => el.remove());
}

function bindSearchableDropdown(id: string, onSelect: (value: string) => void): void {
  document.getElementById(id)?.addEventListener('change', e => onSelect((e.target as HTMLSelectElement).value));
}

function bindStep2(): void {
  bindSearchableDropdown('wiz-mc-version', value => {
    wiz.minecraftVersion = value;
    refreshLoaderData();
  });

  document.getElementById('wiz-toggle-snapshots')?.addEventListener('click', () => {
    wiz.showSnapshots = !wiz.showSnapshots;
    cleanupPortalMenus();
    const body = document.getElementById('wizard-body');
    if (body) { body.innerHTML = renderStep2(); bindStep2(); }
  });

  document.getElementById('wiz-toggle-historical')?.addEventListener('click', () => {
    wiz.showHistorical = !wiz.showHistorical;
    cleanupPortalMenus();
    const body = document.getElementById('wizard-body');
    if (body) { body.innerHTML = renderStep2(); bindStep2(); }
  });

  bindLoaderSection();

  // Retour sur l'étape 2 avec une version déjà choisie : (re)charge au besoin.
  if (wiz.minecraftVersion && wiz.loaderDataMc !== wiz.minecraftVersion) refreshLoaderData();
}

/** Ré-affiche uniquement la zone « Mod loader » (sans toucher au reste de l'étape). */
function rerenderLoaderSection(): void {
  const el = document.getElementById('wiz-loader-section');
  if (!el || wiz.step !== 2) return;
  document.getElementById('wiz-loader-version-menu')?.remove();
  el.innerHTML = renderLoaderSection();
  bindLoaderSection();
}

function bindLoaderSection(): void {
  document.querySelectorAll<HTMLElement>('.wizard-loader-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      const loader = chip.dataset['loader'] as ModLoader;
      wiz.modLoader = loader;
      wiz.modLoaderVersion = '';
      if (loader !== 'vanilla') {
        const d = wiz.loaderData[loader];
        if (d?.status === 'ok') wiz.modLoaderVersion = pickDefaultLoaderVersion(d.items);
        else if (d?.status === 'error' && wiz.minecraftVersion) fetchLoader(loader, wiz.minecraftVersion);
      }
      rerenderLoaderSection();
    });
  });

  if (wiz.modLoader !== 'vanilla' && wiz.loaderData[wiz.modLoader]?.status === 'ok') {
    bindSearchableDropdown('wiz-loader-version', value => { wiz.modLoaderVersion = value; });
  }
}

/** Interroge les 4 loaders en parallèle pour la version de Minecraft choisie. */
function refreshLoaderData(): void {
  const mc = wiz.minecraftVersion;
  wiz.loaderDataMc = mc;
  wiz.loaderData = {};
  wiz.modLoaderVersion = '';
  if (mc) for (const l of REAL_LOADERS) fetchLoader(l, mc);
  rerenderLoaderSection();
}

function fetchLoader(loader: RealLoader, mc: string): void {
  wiz.loaderData[loader] = { status: 'loading', items: [] };
  listLoaderVersions(loader, mc).then(
    items => {
      if (wiz.minecraftVersion !== mc) return;   // obsolète : la version a changé entre-temps
      wiz.loaderData[loader] = { status: 'ok', items };
      if (wiz.modLoader === loader) {
        if (items.length === 0) { wiz.modLoader = 'vanilla'; wiz.modLoaderVersion = ''; }
        else if (!items.some(v => v.version === wiz.modLoaderVersion)) {
          // Modpack : on retrouve la version de loader exacte demandée (Forge : « 1.20.1-47.2.0 » ou « 47.2.0 »).
          const want = wiz.minecraftVersion === wiz.presetMc ? wiz.presetLoaderVersion : '';
          const exact = want ? items.find(v => v.version === want || v.version.endsWith(`-${want}`)) : undefined;
          wiz.modLoaderVersion = exact ? exact.version : pickDefaultLoaderVersion(items);
        }
      }
      rerenderLoaderSection();
    },
    err => {
      if (wiz.minecraftVersion !== mc) return;
      wiz.loaderData[loader] = { status: 'error', items: [], error: String(err) };
      rerenderLoaderSection();
    },
  );
}

// ─── Étape 3 : Configuration ──────────────────────────────────

function renderStep3(): string {
  const dir = wiz.gameDirCustom ? wiz.gameDir : defaultGameDir(wiz.name);

  return `
    <div class="wizard-field">
      <label class="wizard-label">Dossier de jeu</label>
      <div class="wizard-dir-row">
        <input type="text" id="wiz-gamedir" class="wizard-input" value="${escapeHtml(dir)}"
               ${wiz.gameDirCustom ? '' : 'readonly'} />
        <button type="button" class="btn-icon-outline-text" id="wiz-browse-dir">
          ${SVG.folder}<span>Parcourir</span>
        </button>
      </div>
      <p class="wizard-hint">
        ${wiz.gameDirCustom
          ? 'Dossier personnalisé sélectionné.'
          : `Dossier détecté automatiquement (créé au besoin). Cliquez sur Parcourir pour choisir un autre emplacement.`}
      </p>
    </div>

    <div class="wizard-field">
      <label class="wizard-label">RAM allouée</label>
      <div class="wizard-ram-row">
        <input type="range" id="wiz-ram-slider" class="ui-slider" min="512" max="16384" step="512"
               value="${wiz.ramMB}" style="--pct: ${((wiz.ramMB - 512) / (16384 - 512)) * 100}%" />
        <div class="wizard-ram-input-wrap">
          <input type="number" id="wiz-ram-input" class="wizard-input wizard-ram-input" min="512" max="32768"
                 step="256" value="${wiz.ramMB}" />
          <span class="wizard-ram-unit">Mo</span>
        </div>
      </div>
      <div class="wizard-ram-ticks"><span>512 Mo</span><span>8 Go</span><span>16 Go</span></div>
    </div>`;
}

function bindStep3(): void {
  const dirInput   = document.getElementById('wiz-gamedir') as HTMLInputElement | null;
  const browseBtn  = document.getElementById('wiz-browse-dir');

  browseBtn?.addEventListener('click', async () => {
    try {
      const selected = await openFolderDialog({ directory: true, multiple: false });
      if (typeof selected === 'string') {
        wiz.gameDir = selected;
        wiz.gameDirCustom = true;
        if (dirInput) { dirInput.value = selected; dirInput.readOnly = true; }
        const body = document.getElementById('wizard-body');
        if (body) { body.innerHTML = renderStep3(); bindStep3(); }
      }
    } catch (e) {
      console.warn('Sélection de dossier annulée ou échouée :', e);
    }
  });

  const slider = document.getElementById('wiz-ram-slider') as HTMLInputElement | null;
  const numberInput = document.getElementById('wiz-ram-input') as HTMLInputElement | null;

  slider?.addEventListener('input', () => {
    const v = parseInt(slider.value, 10);
    wiz.ramMB = v;
    if (numberInput) numberInput.value = String(v);
    slider.style.setProperty('--pct', `${((v - 512) / (16384 - 512)) * 100}%`);
  });

  numberInput?.addEventListener('change', () => {
    let v = parseInt(numberInput.value, 10);
    if (Number.isNaN(v)) v = wiz.ramMB;
    v = clamp(v, 512, 32768);
    wiz.ramMB = v;
    numberInput.value = String(v);
    if (slider) {
      slider.value = String(Math.min(v, 16384));
      slider.style.setProperty('--pct', `${((Math.min(v, 16384) - 512) / (16384 - 512)) * 100}%`);
    }
  });
}

// ─── Navigation globale ────────────────────────────────────────

function bindGlobalEvents(): void {
  document.getElementById('wiz-close')?.addEventListener('click', closeWizard);

  document.getElementById('wiz-back')?.addEventListener('click', () => {
    if (wiz.step > 1) { wiz.step = (wiz.step - 1) as WizardState['step']; render(); }
  });

  document.getElementById('wiz-next')?.addEventListener('click', async () => {
    if (wiz.step === 1) {
      if (!wiz.name.trim()) {
        flashError('wiz-name');
        return;
      }
      wiz.step = 2; render(); return;
    }
    if (wiz.step === 2) {
      if (!wiz.minecraftVersion) {
        flashError('wiz-mc-version');
        return;
      }
      if (wiz.modLoader !== 'vanilla' && !wiz.modLoaderVersion) {
        flashError('wiz-loader-version');
        return;
      }
      wiz.step = 3; render(); return;
    }
    // Étape 3 → création
    await createInstance();
  });
}

function flashError(elId: string): void {
  const host = document.getElementById(elId);
  const el = host?.querySelector<HTMLElement>('.xd-btn') ?? host;
  if (!el) return;
  el.classList.add('wizard-error-flash');
  setTimeout(() => el.classList.remove('wizard-error-flash'), 500);
}

// ─── Création finale ────────────────────────────────────────

/** Télécharge les fichiers du modpack et copie ses overrides dans l'instance fraîchement créée. */
async function installModpack(pack: { id: string; path: string }, gameDir: string, btn: HTMLButtonElement | null): Promise<void> {
  const unlisten = await listen<{ id: string; stage: string; done: number; total: number }>(
    'modrinth-install-progress', e => {
      if (e.payload.id !== pack.id || !btn) return;
      btn.textContent = e.payload.stage === 'overrides' ? 'Copie des fichiers…'
        : e.payload.total ? `Téléchargement du modpack… ${e.payload.done}/${e.payload.total}` : 'Installation du modpack…';
    });
  try {
    const res = await invoke<{ files: number; overrides: number; skipped: string[] }>('mrpack_apply', {
      id: pack.id, mrpackPath: pack.path, gameDir,
    });
    showToast(res.skipped.length
      ? `Modpack installé (${res.skipped.length} fichier(s) ignoré(s)).`
      : `Modpack installé : ${res.files} fichier(s).`);
  } catch (e) {
    showToast(`Instance créée, mais l'installation du modpack a échoué : ${String(e)}`, true);
  } finally {
    unlisten();
    discardMrpack();
  }
}

async function createInstance(): Promise<void> {
  const nextBtn = document.getElementById('wiz-next') as HTMLButtonElement | null;
  if (nextBtn) { nextBtn.disabled = true; nextBtn.textContent = 'Création…'; }

  try {
    const id = generateInstanceId();
    let iconFilename: string | undefined;

    if (wiz.icon) {
      iconFilename = `${id}-icon.${wiz.icon.ext}`;
      await invoke('save_instance_icon', {
        filename: iconFilename,
        data: Array.from(wiz.icon.bytes),
      });
    }

    const finalGameDir = wiz.gameDirCustom ? wiz.gameDir : defaultGameDir(wiz.name);

    // Le dossier choisi via "Parcourir" existe forcément déjà (le sélecteur
    // système ne permet de choisir que des dossiers existants) — on ne crée
    // donc que le dossier par défaut, s'il n'existe pas encore.
    if (!wiz.gameDirCustom) {
      try {
        await invoke('ensure_dir_exists', { path: finalGameDir });
      } catch (e) {
        console.warn('Impossible de créer le dossier de jeu par défaut :', e);
      }
    }

    const instance: Instance = {
      id,
      name: wiz.name.trim(),
      minecraftVersion: wiz.minecraftVersion,
      modLoader: wiz.modLoader,
      ...(wiz.modLoader !== 'vanilla' ? { modLoaderVersion: wiz.modLoaderVersion } : {}),
      ...(iconFilename ? { icon: iconFilename, iconPosition: { ...wiz.iconPos }, pixelated: wiz.pixelated } : {}),
      favorite: false,
      createdAt: new Date().toISOString(),
      gameDir: finalGameDir,
      ramMB: wiz.ramMB,
      ramMaxMB: wiz.ramMB,
      ramMinMB: Math.min(getInstanceDefaults().ramMinMB, wiz.ramMB),
    };

    await saveInstance(instance);
    await applyDefaultsToNewInstance(finalGameDir, wiz.modLoader !== 'vanilla');
    if (wiz.mrpack) await installModpack(wiz.mrpack, finalGameDir, nextBtn);
    closeWizard();
    onCreatedCallback?.();
  } catch (e) {
    console.error('Erreur lors de la création de l\'instance :', e);
    if (nextBtn) { nextBtn.disabled = false; nextBtn.textContent = "Créer l'instance"; }
  }
}
