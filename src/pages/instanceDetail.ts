// ============================================================
//  XoeLauncher — pages/instanceDetail.ts
//  Page détail d'une instance (remplace le contenu de l'onglet)
// ============================================================
import { appState, getSelectedAccount } from '../state';
import { resolveInstanceImage } from '../instances';
import { showToast } from '../toast';
import {
  subscribeLaunchState, startLaunch, cancelOrTerminateLaunch,
  getStageDisplayText, formatProgressAmount,
} from '../minecraft/launchState';
import type { LaunchUIState } from '../minecraft/launchState';
import { accountToLaunchAccount } from '../minecraft/launcher';
import { renderOverviewTab, bindOverviewTab } from './instanceTabs/overview';
import { renderJvmTab, bindJvmTab } from './instanceTabs/jvm';
import { renderFoldersTab, bindFoldersTab } from './instanceTabs/folders';
import { renderContentTab, bindContentTab } from './instanceTabs/content';
import { renderCustomizationTab, bindCustomizationTab } from './instanceTabs/customization';
import type { Instance, ModLoader } from '../types';
import { loaderIcon } from '../modrinth/loaderIcons';

// ─── SVG ─────────────────────────────────────────────────────

const SVG = {
  back: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
    stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>`,
  play: `<svg viewBox="0 0 24 24"><polygon points="5 3 19 12 5 21 5 3"/></svg>`,
  cancel: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
    stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,
  stop: `<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>`,
  cube: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"
    stroke-linecap="round" stroke-linejoin="round">
    <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/>
    <polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/>
  </svg>`,
};

const LOADER_LABELS: Record<ModLoader, string> = {
  vanilla: 'Vanilla', fabric: 'Fabric', forge: 'Forge', quilt: 'Quilt', neoforge: 'NeoForge',
};

// ─── Sous-onglets ────────────────────────────────────────────

type SubTab = 'overview' | 'jvm' | 'folders' | 'mods' | 'resourcepacks' | 'shaderpacks' | 'customization';

const TABS: { key: SubTab; label: string }[] = [
  { key: 'overview',      label: 'Aperçu' },
  { key: 'jvm',           label: 'JVM' },
  { key: 'folders',       label: 'Dossiers' },
  { key: 'mods',          label: 'Mods' },
  { key: 'resourcepacks', label: 'Packs de ressources' },
  { key: 'shaderpacks',   label: 'Shaders' },
  { key: 'customization', label: 'Personnalisation' },
];

/** Mods et Shaders n'ont de sens qu'avec un mod loader : bloqués en Vanilla. */
function isTabLocked(key: SubTab, instance: Instance): boolean {
  return instance.modLoader === 'vanilla' && (key === 'mods' || key === 'shaderpacks');
}

let activeTab: SubTab = 'overview';
let nextInitialTab: SubTab | null = null;
/** Sous-onglet à afficher à la prochaine ouverture d'une page d'instance (retour depuis Modrinth). */
export function setNextInitialTab(tab: string): void { nextInitialTab = tab as SubTab; }
let currentInstance: Instance;
let goBackCallback: (() => void) | null = null;
let unsubscribeLaunch: (() => void) | null = null;
let lastLaunchState: LaunchUIState | null = null;
/** HTML du header tel que rendu en dernier (sert à ne le remplacer que s'il change). */
let lastHeaderHtml = '';

// ─── Helpers ─────────────────────────────────────────────────

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function formatDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
}

function formatPlayTime(minutes: number): string {
  if (!minutes || minutes <= 0) return 'Jamais jouée';
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  if (h === 0) return `${m} min`;
  if (m === 0) return `${h} h`;
  return `${h} h ${m} min`;
}

// ─── Rendu — Header ──────────────────────────────────────────

function renderHeaderIcon(instance: Instance): string {
  const modern = appState.instancesImageStyle === 'modern';
  const pos = instance.iconPosition ?? { x: 50, y: 50 };
  const pixelated = instance.pixelated !== false;

  return `
    <div class="detail-icon-wrap ${modern ? 'modern' : 'classic'}"
         ${instance.icon ? `data-icon-file="${escapeHtml(instance.icon)}"` : ''}
         data-pos-x="${pos.x}" data-pos-y="${pos.y}" data-pixelated="${pixelated}">
      <div class="detail-icon-fallback">${SVG.cube}</div>
    </div>`;
}

async function hydrateHeaderIcon(instance: Instance): Promise<void> {
  if (!instance.icon) return;
  const wrap = document.querySelector<HTMLElement>('.detail-icon-wrap');
  if (!wrap) return;
  const dataUrl = await resolveInstanceImage(instance.icon);
  if (!dataUrl || !wrap.isConnected) return;
  const pixelated = wrap.dataset['pixelated'] !== 'false';
  const posX = wrap.dataset['posX'] ?? '50';
  const posY = wrap.dataset['posY'] ?? '50';
  wrap.innerHTML = `<img src="${dataUrl}" class="detail-icon-img ${pixelated ? '' : 'smooth'}"
    style="object-position:${posX}% ${posY}%" alt="" />`;
}

/** Détermine le contenu du bouton d'action du header selon l'état de lancement. */
function playButtonState(instance: Instance, launch: LaunchUIState | null): {
  icon: string; label: string; disabled: boolean; mode: 'play' | 'cancel' | 'stop';
} {
  const isThisInstance = launch?.active && launch.instanceId === instance.id;
  if (isThisInstance && launch) {
    if (launch.status === 'running') {
      return { icon: SVG.stop, label: 'Terminer', disabled: false, mode: 'stop' };
    }
    return { icon: SVG.cancel, label: 'Annuler', disabled: false, mode: 'cancel' };
  }
  const otherRunning = !!launch?.active && launch.instanceId !== instance.id;
  return { icon: SVG.play, label: 'Jouer', disabled: otherRunning, mode: 'play' };
}

function renderDetailHeader(instance: Instance): string {
  const modern = appState.instancesImageStyle === 'modern';
  const loaderLine = `${LOADER_LABELS[instance.modLoader]}${instance.modLoader !== 'vanilla' && instance.modLoaderVersion ? ' ' + instance.modLoaderVersion : ''}`;

  const btn = playButtonState(instance, lastLaunchState);

  return `
    <div class="instance-detail-header ${modern ? 'modern' : 'classic'}">
      <button class="detail-back-btn" id="detail-back-btn" title="Retour aux instances">${SVG.back}</button>
      ${renderHeaderIcon(instance)}
      <div class="detail-header-info">
        <h1 class="detail-instance-name">${escapeHtml(instance.name)}</h1>
        <div class="detail-badges-row">
          <span class="badge-version detail-version-badge">${escapeHtml(instance.minecraftVersion)}</span>
          <span class="badge-loader ${instance.modLoader} detail-loader-badge">${loaderIcon(instance.modLoader, 'mr-mask-sm')}${escapeHtml(loaderLine)}</span>
        </div>
        <div class="detail-stats-row">
          <div class="detail-stat">
            <span class="detail-stat-label">Créée le</span>
            <span class="detail-stat-value">${formatDate(instance.createdAt)}</span>
          </div>
          <div class="detail-stat">
            <span class="detail-stat-label">Dernière session</span>
            <span class="detail-stat-value">${instance.lastPlayed ? formatDate(instance.lastPlayed) : 'Jamais jouée'}</span>
          </div>
          <div class="detail-stat">
            <span class="detail-stat-label">Temps de jeu</span>
            <span class="detail-stat-value">${formatPlayTime(instance.playTimeMinutes ?? 0)}</span>
          </div>
        </div>
      </div>
      <button class="btn-play-instance ${btn.mode}" id="detail-play-btn" ${btn.disabled ? 'disabled' : ''}>
        ${btn.icon}<span>${btn.label}</span>
      </button>
    </div>
    ${renderEmbeddedProgressBar(instance)}`;
}

/** Barre de progression intégrée, au-dessus des sous-onglets — visible
 * uniquement quand CETTE instance est celle en cours de lancement. */
function renderEmbeddedProgressBar(instance: Instance): string {
  const s = lastLaunchState;
  if (!s || !s.active || s.instanceId !== instance.id) return '';

  const isRunning = s.status === 'running';
  const pct = Math.round(s.overallPercent);

  return `
    <div class="embedded-launch-bar ${isRunning && s.windowDetected ? 'running-detected' : ''}">
      <div class="launch-bar-top-row">
        <span class="launch-bar-stage">${getStageDisplayText(s)}</span>
        ${!isRunning ? `<span>${pct}%</span>` : ''}
      </div>
      ${!isRunning ? `
        <div class="launch-bar-progress-track">
          <div class="launch-bar-progress-fill" style="width:${pct}%"></div>
        </div>
        <div class="launch-bar-bottom-row">
          <span>${formatProgressAmount(s)}</span>
        </div>` : ''}
    </div>`;
}

// ─── Rendu — Sous-onglets ────────────────────────────────────

function renderSubTabsNav(): string {
  return `
    <div class="instance-subtabs">
      ${TABS.map(t => `
        <button class="instance-subtab ${activeTab === t.key ? 'active' : ''} ${isTabLocked(t.key, currentInstance) ? 'locked' : ''}"
                data-tab="${t.key}" ${isTabLocked(t.key, currentInstance) ? 'disabled title="Indisponible : cette instance est Vanilla (aucun mod loader)"' : ''}>
          ${t.label}
        </button>`).join('')}
    </div>`;
}

function renderActiveTabContent(instance: Instance): string {
  if (isTabLocked(activeTab, instance)) activeTab = 'overview';
  switch (activeTab) {
    case 'overview':      return renderOverviewTab(instance);
    case 'jvm':           return renderJvmTab(instance);
    case 'folders':       return renderFoldersTab(instance);
    case 'mods':          return renderContentTab(instance, 'mods');
    case 'resourcepacks': return renderContentTab(instance, 'resourcepacks');
    case 'shaderpacks':   return renderContentTab(instance, 'shaderpacks');
    case 'customization': return renderCustomizationTab(instance);
  }
}

async function bindActiveTabContent(instance: Instance): Promise<void> {
  switch (activeTab) {
    case 'overview':      bindOverviewTab(instance, updated => { currentInstance = updated; }); break;
    case 'jvm':           bindJvmTab(instance, refreshInstanceRef); break;
    case 'folders':       bindFoldersTab(instance, refreshInstanceRef); break;
    case 'mods':          await bindContentTab(instance, 'mods'); break;
    case 'resourcepacks': await bindContentTab(instance, 'resourcepacks'); break;
    case 'shaderpacks':   await bindContentTab(instance, 'shaderpacks'); break;
    case 'customization': bindCustomizationTab(instance, refreshInstanceRef, () => goBackCallback?.()); break;
  }
}

/** Met à jour la référence locale d'instance après une modification dans un
 * sous-onglet (ex: RAM changée, nom renommé), et rafraîchit le header si besoin. */
function refreshInstanceRef(updated: Instance): void {
  currentInstance = updated;
  // forceHeader : l'icône / le nom ont pu changer, on reconstruit le header et
  // on recharge son icône. La barre embarquée, elle, est mise à jour en place.
  syncHeaderAndBar({ forceHeader: true });
}

// ─── Rendu principal ─────────────────────────────────────────

export function renderInstanceDetail(instance: Instance): string {
  currentInstance = instance;
  // Chaque ouverture de page d'instance repart sur l'Aperçu (et non sur le
  // sous-onglet laissé par l'instance précédemment consultée).
  activeTab = nextInitialTab ?? 'overview';
  nextInitialTab = null;
  const headerBlock = renderDetailHeader(instance);
  lastHeaderHtml = extractHeaderHtml(headerBlock);
  return `
    <div class="instance-detail">
      ${headerBlock}
      ${renderSubTabsNav()}
      <div class="instance-detail-body" id="instance-detail-body">
        ${renderActiveTabContent(instance)}
      </div>
    </div>`;
}

export async function initInstanceDetail(instance: Instance, goBack: () => void): Promise<void> {
  currentInstance = instance;
  goBackCallback = goBack;

  // Une seule souscription active à la fois — on se désabonne de la
  // précédente si l'utilisateur navigue d'une instance à l'autre.
  unsubscribeLaunch?.();
  unsubscribeLaunch = subscribeLaunchState(state => {
    lastLaunchState = state;
    refreshHeaderAndBar();
  });

  bindHeaderEvents();
  bindSubTabsNav();
  await hydrateHeaderIcon(instance);
  await bindActiveTabContent(instance);
}

/** HTML (normalisé par le parseur) du seul header, sans la barre embarquée. */
function extractHeaderHtml(block: string): string {
  const tmp = document.createElement('div');
  tmp.innerHTML = block;
  return tmp.querySelector('.instance-detail-header')?.outerHTML ?? '';
}

/** Réagit à un changement d'état de lancement, sans toucher au contenu du
 * sous-onglet actif. */
function refreshHeaderAndBar(): void {
  syncHeaderAndBar({ forceHeader: false });
}

/**
 * Synchronise le header et la barre embarquée avec l'état courant SANS les
 * recréer à chaque tick de progression :
 *  - le header n'est remplacé que si son contenu rendu a réellement changé
 *    (bouton Jouer/Annuler/Terminer, stats…) ; l'icône déjà chargée est alors
 *    conservée pour ne pas repasser par le fallback ;
 *  - la barre embarquée est mise à jour en place (textes + largeur de la
 *    jauge) : ni retrait/réinsertion du nœud, ni animation rejouée, et la
 *    transition de largeur de la jauge reste fluide.
 */
function syncHeaderAndBar(opts: { forceHeader: boolean }): void {
  const oldHeader = document.querySelector<HTMLElement>('.instance-detail-header');
  if (!oldHeader) return;

  const tmp = document.createElement('div');
  tmp.innerHTML = renderDetailHeader(currentInstance);
  const newHeader  = tmp.querySelector<HTMLElement>('.instance-detail-header')!;
  const newBarNode = tmp.querySelector<HTMLElement>('.embedded-launch-bar');

  const newHtml = newHeader.outerHTML;
  if (opts.forceHeader || newHtml !== lastHeaderHtml) {
    lastHeaderHtml = newHtml;

    const oldWrap = oldHeader.querySelector<HTMLElement>('.detail-icon-wrap');
    const newWrap = newHeader.querySelector<HTMLElement>('.detail-icon-wrap');
    const carryIcon = !opts.forceHeader && !!oldWrap && !!newWrap
      && oldWrap.querySelector('img') !== null
      && oldWrap.dataset['iconFile'] === newWrap.dataset['iconFile'];
    if (carryIcon) newWrap!.replaceChildren(...Array.from(oldWrap!.childNodes));

    oldHeader.replaceWith(newHeader);
    bindHeaderEvents();
    if (!carryIcon) void hydrateHeaderIcon(currentInstance);
  }

  syncEmbeddedBar(newBarNode);
}

const BAR_TEXT_SELECTOR = '.launch-bar-top-row > span, .launch-bar-bottom-row > span';

function syncEmbeddedBar(fresh: HTMLElement | null): void {
  const existing = document.querySelector<HTMLElement>('.embedded-launch-bar');

  if (!fresh) { existing?.remove(); return; }

  if (!existing) {
    document.querySelector('.instance-detail-header')?.after(fresh);
    return;
  }

  // Changer la classe (ex: running-detected) ne relance pas l'animation d'entrée.
  if (existing.className !== fresh.className) existing.className = fresh.className;

  const texts    = existing.querySelectorAll(BAR_TEXT_SELECTOR);
  const newTexts = fresh.querySelectorAll(BAR_TEXT_SELECTOR);
  const sameStructure = texts.length === newTexts.length
    && !!existing.querySelector('.launch-bar-progress-track') === !!fresh.querySelector('.launch-bar-progress-track');

  if (!sameStructure) {
    // Ex: passage "téléchargement" -> "en cours" (la jauge disparaît).
    existing.innerHTML = fresh.innerHTML;
    return;
  }

  texts.forEach((el, i) => {
    const t = newTexts[i]!.textContent ?? '';
    if (el.textContent !== t) el.textContent = t;
  });

  const fill    = existing.querySelector<HTMLElement>('.launch-bar-progress-fill');
  const newFill = fresh.querySelector<HTMLElement>('.launch-bar-progress-fill');
  if (fill && newFill) fill.style.width = newFill.style.width;
}

// ─── Events ──────────────────────────────────────────────────

function bindHeaderEvents(): void {
  document.getElementById('detail-back-btn')?.addEventListener('click', () => goBackCallback?.());
  document.getElementById('detail-play-btn')?.addEventListener('click', () => {
    void handlePlayButtonClick();
  });
}

async function handlePlayButtonClick(): Promise<void> {
  const btn = playButtonState(currentInstance, lastLaunchState);

  if (btn.mode === 'cancel' || btn.mode === 'stop') {
    await cancelOrTerminateLaunch();
    return;
  }

  const account = getSelectedAccount();
  if (!account) {
    showToast('Sélectionnez un compte dans l\'onglet Comptes avant de jouer.', true);
    return;
  }

  try {
    const launchAccount = await accountToLaunchAccount(account);
    await startLaunch(currentInstance, launchAccount);
  } catch (e) {
    showToast(`Erreur au lancement : ${e instanceof Error ? e.message : String(e)}`, true);
  }
}

function bindSubTabsNav(): void {
  document.querySelectorAll<HTMLElement>('.instance-subtab').forEach(btn => {
    btn.addEventListener('click', () => {
      if (isTabLocked(btn.dataset['tab'] as SubTab, currentInstance)) return;
      activeTab = btn.dataset['tab'] as SubTab;
      document.querySelectorAll('.instance-subtab').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      void rerenderBody();
    });
  });
}

async function rerenderBody(): Promise<void> {
  const body = document.getElementById('instance-detail-body');
  if (!body) return;
  body.innerHTML = renderActiveTabContent(currentInstance);
  await bindActiveTabContent(currentInstance);
}
