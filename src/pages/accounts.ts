// ============================================================
//  XoeLauncher — pages/accounts.ts
// ============================================================
import { invoke } from '@tauri-apps/api/core';
import { SkinViewer, IdleAnimation } from 'skinview3d';
import {
  appState, getSelectedAccount, setState, upsertAccount, removeAccount,
} from '../state';
import { saveConfig } from '../config';
import { refreshAccount } from '../auth';
import { isOffline } from '../network';
import type {
  Account, DeviceCodeResponse, PollResult, RustAccountInfo,
} from '../types';
import { defaultSkinUrl, loadDefaultSkins, resolveSkinUrl } from '../defaultSkins';
import {
  DEFAULT_SKINS, SNAPSHOT_W, SNAPSHOT_H,
  onSkinCacheChange, getDefaultSnapshot, getUserSnapshot, getUserSkins, getUserSkinsError,
  getSkinLoadProgress, startSkinPreload, reloadUserSkins, setSkinLoadForeground,
} from '../skinCache';
import type { SkinCacheChange } from '../skinCache';
import {
  CAPE_SNAP_W, CAPE_SNAP_H, applyCape, capeLabel, capeSnapKey, createCapeSnapshotter, fetchCapes,
  getCapeSnapshot, type Cape, type CapeMode,
} from '../capes';

// ─── Viewer interactif (skin actuel) ─────────────────────────
// Un seul viewer WebGL actif à la fois → pas de dépassement de contexte

let currentViewer: SkinViewer | null = null;
/** Incrémenté à chaque (re)création / destruction : un viewer dont la création
 * asynchrone finit après un changement de page ou un nouveau rafraîchissement
 * est détruit au lieu d'être conservé (sinon il continuerait d'animer hors
 * écran et fuirait un contexte WebGL). */
let viewerSeq = 0;

function disposeCurrentViewer(): void {
  viewerSeq++;
  if (currentViewer) {
    currentViewer.dispose();
    currentViewer = null;
  }
}

async function initCurrentSkinViewer(): Promise<void> {
  disposeCurrentViewer();
  const seq = viewerSeq;
  const selected = getSelectedAccount();
  if (!selected) return;

  // Le container est déjà dans le DOM, on y injecte le canvas dynamiquement
  const wrap = document.getElementById('current-skin-viewer-wrap');
  if (!wrap) return;

  const canvas = document.createElement('canvas');
  canvas.width  = 200;
  canvas.height = 360;
  canvas.className = 'skin-canvas';
  wrap.appendChild(canvas);

  if (!selected.skinUrl) await loadDefaultSkins();
  const skinUrl = selected.skinUrl ?? defaultSkinUrl('wide');
  const slim    = selected.skinVariant === 'slim';

  try {
    const viewer = new SkinViewer({ canvas, width: 200, height: 360 });
    viewer.controls.enableRotate = true;
    viewer.controls.enableZoom   = false;
    viewer.animation             = new IdleAnimation();
    // Fond transparent pour fondre avec la card glassmorphism
    viewer.renderer.setClearAlpha(0);
    viewer.renderer.setClearColor(0x000000, 0);

    await viewer.loadSkin(skinUrl, { model: slim ? 'slim' : 'default' });
    if (selected.capeUrl) {
      try { await viewer.loadCape(selected.capeUrl, { backEquipment: capeMode }); } catch { /* pas de cape */ }
    }

    if (seq !== viewerSeq || !canvas.isConnected) {
      viewer.dispose();   // page quittée / panneau remplacé pendant le chargement
      return;
    }
    currentViewer = viewer;
  } catch (e) {
    console.warn('Erreur viewer skin actuel :', e);
  }
}

// ─── Player head 2D ──────────────────────────────────────────

async function drawHead(canvasId: string, skinUrl: string): Promise<void> {
  const canvas = document.getElementById(canvasId) as HTMLCanvasElement | null;
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  return new Promise(resolve => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      ctx.imageSmoothingEnabled = false;
      const s = canvas.width;
      ctx.clearRect(0, 0, s, s);
      ctx.drawImage(img,  8, 8, 8, 8, 0, 0, s, s); // face
      ctx.drawImage(img, 40, 8, 8, 8, 0, 0, s, s); // chapeau
      resolve();
    };
    img.onerror = () => resolve();
    img.src = skinUrl;
  });
}

// ─── Mises à jour partielles (sans re-render complet) ─────────
// Évite de régénérer les 18+ snapshots de skins à chaque sélection
// de compte ou rafraîchissement de token — seuls les éléments
// concernés (tête du compte, viewer 3D du skin actuel) sont redessinés.

/** Redessine uniquement la tête 2D d'un compte dans la liste. */
async function updateAccountHead(account: Account): Promise<void> {
  if (!account.skinUrl) await loadDefaultSkins();
  await drawHead(`head-${account.id}`, account.skinUrl ?? defaultSkinUrl('wide'));
}

/** Met à jour les classes "selected"/dot sur les cartes de comptes, sans tout re-render. */
function updateAccountSelectionClasses(): void {
  document.querySelectorAll<HTMLElement>('.account-card').forEach(card => {
    const isSelected = card.dataset['accountId'] === appState.selectedAccountId;
    card.classList.toggle('selected', isSelected);

    const wrap = card.querySelector('.account-head-wrap');
    const existingDot = wrap?.querySelector('.account-active-dot');
    if (isSelected && !existingDot && wrap) {
      const dot = document.createElement('div');
      dot.className = 'account-active-dot';
      dot.innerHTML = SVG.check;
      wrap.appendChild(dot);
    } else if (!isSelected && existingDot) {
      existingDot.remove();
    }
  });
}

/**
 * Recharge uniquement le panneau "Skin actuel" (placeholder ou viewer 3D),
 * sans toucher à la liste de comptes ni aux grilles de skins.
 */
async function refreshCurrentSkinPanel(): Promise<void> {
  const panel = document.querySelector<HTMLElement>('.current-skin-panel');
  if (!panel) return;

  const selected = getSelectedAccount();

  panel.innerHTML = `
    <p class="panel-title">Skin actuel</p>
    ${!selected
      ? `<div class="no-account-placeholder"><span>Sélectionnez un compte<br>pour voir son skin</span></div>`
      : `<div class="current-skin-viewer-wrap" id="current-skin-viewer-wrap">
           <div class="skin-loading-placeholder" id="skin-viewer-loading">
             <span class="spinner"></span>
           </div>
         </div>
         ${capeToggleHtml()}
         <button class="btn-save-skin" id="btn-save-skin">
           ${SVG.save}<span>Enregistrer dans la liste</span>
         </button>`}`;

  if (selected) {
    bindCapeToggle();
    await initCurrentSkinViewer();
    document.getElementById('skin-viewer-loading')?.remove();
    bindSaveSkinButton();
  }
  void loadAndRenderCapes();
}

/** (Re)attache l'event du bouton "Enregistrer dans la liste" — appelé après refreshCurrentSkinPanel(). */
function bindSaveSkinButton(): void {
  document.getElementById('btn-save-skin')?.addEventListener('click', () => {
    const selected = getSelectedAccount();
    if (!selected?.skinUrl) return;
    openRenameSkinModal(`${selected.username}-skin`, async (chosenName) => {
      try {
        const resp = await fetch(selected.skinUrl!);
        const buf  = await resp.arrayBuffer();
        await invoke('save_skin_to_list', {
          name: chosenName,
          data: Array.from(new Uint8Array(buf)),
        });
        showToast('Skin enregistré dans la liste !');
        await reloadUserSkins(true);
      } catch (err) { showToast(`Erreur : ${String(err)}`, true); }
    });
  });
}

// ─── Modale de renommage rapide ────────────────────────────────

function openRenameSkinModal(defaultName: string, onConfirm: (name: string) => void): void {
  const modal = document.getElementById('rename-skin-modal');
  const input = document.getElementById('rename-skin-input') as HTMLInputElement | null;
  const form  = document.getElementById('rename-skin-form') as HTMLFormElement | null;
  if (!modal || !input || !form) return;

  input.value = defaultName;
  modal.classList.remove('hidden');
  modal.classList.add('visible');
  // Sélectionne le texte pour pouvoir taper directement par-dessus.
  requestAnimationFrame(() => { input.focus(); input.select(); });

  const cleanup = () => {
    modal.classList.remove('visible');
    modal.classList.add('hidden');
    form.removeEventListener('submit', onSubmit);
    cancelBtn?.removeEventListener('click', onCancel);
  };

  const onSubmit = (e: Event) => {
    e.preventDefault();
    const name = input.value.trim();
    if (!name) return;
    cleanup();
    onConfirm(name);
  };

  const cancelBtn = document.getElementById('rename-skin-cancel');
  const onCancel = () => cleanup();

  form.addEventListener('submit', onSubmit);
  cancelBtn?.addEventListener('click', onCancel);
}

// ─── Helpers ─────────────────────────────────────────────────

function rustInfoToAccount(r: RustAccountInfo): Account {
  return {
    id: r.id, username: r.username,
    type:         'microsoft',
    expiresAt:    r.expires_at,
    skinUrl:      r.skin_url,
    capeUrl:      r.cape_url,
    skinVariant:  r.skin_variant as 'classic' | 'slim' | undefined,
  };
}

function escapeHtml(s: string): string {
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

// ─── SVG ─────────────────────────────────────────────────────

const SVG = {
  chevron: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
    stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`,
  plus: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
    stroke-linecap="round" stroke-linejoin="round">
    <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
  </svg>`,
  trash: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
    stroke-linecap="round" stroke-linejoin="round">
    <polyline points="3 6 5 6 21 6"/>
    <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
    <path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/>
  </svg>`,
  save: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
    stroke-linecap="round" stroke-linejoin="round">
    <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/>
    <polyline points="17 21 17 13 7 13 7 21"/>
    <polyline points="7 3 7 8 15 8"/>
  </svg>`,
  check: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"
    stroke-linecap="round" stroke-linejoin="round">
    <polyline points="20 6 9 17 4 12"/>
  </svg>`,
  ms: `<svg viewBox="0 0 21 21" xmlns="http://www.w3.org/2000/svg">
    <rect x="1"  y="1"  width="9" height="9" fill="#f35325"/>
    <rect x="11" y="1"  width="9" height="9" fill="#81bc06"/>
    <rect x="1"  y="11" width="9" height="9" fill="#05a6f0"/>
    <rect x="11" y="11" width="9" height="9" fill="#ffba08"/>
  </svg>`,
  offline: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
    stroke-linecap="round" stroke-linejoin="round">
    <line x1="1" y1="1" x2="23" y2="23"/>
    <path d="M16.72 11.06A10.94 10.94 0 0 1 19 12.55"/>
    <path d="M5 12.55a10.94 10.94 0 0 1 5.17-2.39"/>
    <path d="M10.71 5.05A16 16 0 0 1 22.58 9"/>
    <path d="M1.42 9a15.91 15.91 0 0 1 4.7-2.88"/>
    <path d="M8.53 16.11a6 6 0 0 1 6.95 0"/>
    <line x1="12" y1="20" x2="12.01" y2="20"/>
  </svg>`,
  image: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"
    stroke-linecap="round" stroke-linejoin="round">
    <rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/>
    <polyline points="21 15 16 10 5 21"/>
  </svg>`,
};

// ─── Rendu HTML ───────────────────────────────────────────────

function renderAccountCardsHtml(): string {
  const accounts = appState.accounts;
  if (accounts.length === 0) {
    return `<div class="accounts-empty">Aucun compte. Ajoutez-en un pour commencer.</div>`;
  }
  return accounts.map(a => `
    <div class="account-card ${a.id === appState.selectedAccountId ? 'selected' : ''}"
         data-account-id="${a.id}">
      <div class="account-head-wrap">
        <canvas class="account-head" id="head-${a.id}" width="40" height="40"></canvas>
        ${a.id === appState.selectedAccountId
          ? `<div class="account-active-dot">${SVG.check}</div>` : ''}
      </div>
      <div class="account-info">
        <span class="account-username">${escapeHtml(a.username)}</span>
        <span class="account-type-badge ${a.type}">
          ${a.type === 'microsoft' ? 'Microsoft' : 'Hors-ligne'}
        </span>
      </div>
      <button class="account-remove" data-remove-id="${a.id}" title="Supprimer">${SVG.trash}</button>
    </div>`).join('');
}

/** Reconstruit la liste de comptes (léger) et redessine les têtes — sans toucher aux skins. */
async function refreshAccountsList(): Promise<void> {
  const list = document.getElementById('accounts-list');
  if (!list) return;
  list.innerHTML = renderAccountCardsHtml();
  for (const a of appState.accounts) await updateAccountHead(a);
}

export function renderAccounts(): string {
  const accountCards = renderAccountCardsHtml();
  const selected     = getSelectedAccount();

  return `
    <div class="accounts-page-header">
      <p class="page-eyebrow">Gestion</p>
      <h1 class="page-title">
        Comptes &amp; Skins
        <span class="offline-badge-inline ${isOffline() ? 'visible' : ''}" id="accounts-offline-banner">
          ${SVG.offline}<span>Hors-ligne</span>
        </span>
      </h1>
    </div>

    <!-- ══ COMPTES ══ -->
    <div class="accounts-section">
      <div class="accounts-header">
        <p class="section-eyebrow">Comptes</p>
        <button class="btn-add-account" id="btn-add-account">${SVG.ms}<span>Ajouter un compte</span></button>
      </div>
      <div class="accounts-list" id="accounts-list">
        ${accountCards}
      </div>
    </div>

    <!-- ══ SKINS ══ -->
    <div class="skins-section">
      <p class="section-eyebrow">Skins</p>
      <div class="skins-layout">

        <!-- Skin actuel — viewer interactif -->
        <div class="current-skin-panel glass-card">
          <p class="panel-title">Skin actuel</p>
          ${!selected
            ? `<div class="no-account-placeholder"><span>Sélectionnez un compte<br>pour voir son skin</span></div>`
            : `<div class="current-skin-viewer-wrap" id="current-skin-viewer-wrap">
                 <div class="skin-loading-placeholder" id="skin-viewer-loading">
                   <span class="spinner"></span>
                 </div>
               </div>
               ${capeToggleHtml()}
               <button class="btn-save-skin" id="btn-save-skin">
                 ${SVG.save}<span>Enregistrer dans la liste</span>
               </button>`}
        </div>

        <!-- Listes de skins — images statiques -->
        <div class="skin-list-panel">
          <div class="skin-list-header">
            <p class="panel-title">Mes skins</p>
            <button class="btn-icon-outline" id="btn-add-skin" title="Ajouter un skin">${SVG.plus}</button>
            <input type="file" id="skin-file-input" accept=".png" style="display:none" />
          </div>
          <div class="skin-cards-scroll" id="skin-cards"></div>

          <div class="skin-list-header default-skins-header">
            <p class="panel-title">Skins par défaut</p>
            <button class="btn-icon-outline btn-toggle-default-skins ${defaultSkinsExpanded ? 'expanded' : ''}"
                    id="btn-toggle-default-skins" aria-expanded="${defaultSkinsExpanded}"
                    aria-controls="default-skins-wrap"
                    title="${defaultSkinsExpanded ? 'Réduire la liste' : 'Développer la liste'}">${SVG.chevron}</button>
            <span class="skin-load-status" id="skin-load-status"></span>
          </div>
          <!-- Repliée : les aperçus se génèrent quand même, ils sont juste masqués. -->
          <div class="default-skins-collapsible ${defaultSkinsExpanded ? 'expanded' : ''}" id="default-skins-wrap">
            <div class="default-skins-inner">
              <div class="skin-cards-scroll default-skins-grid" id="default-skin-cards"></div>
            </div>
          </div>
        </div>

      </div>
    </div>

    <!-- ══ CAPES ══ -->
    <div class="capes-section">
      <p class="section-eyebrow">Capes</p>
      <div class="cape-list-panel glass-card">
        <div class="skin-list-header">
          <p class="panel-title">Mes capes</p>
          <span class="skin-load-status" id="cape-status"></span>
        </div>
        <div class="skin-cards-scroll" id="cape-cards"></div>
      </div>
    </div>

    <!-- ══ MODALE AUTH ══ -->
    <div class="modal-overlay hidden" id="auth-modal">
      <div class="modal-card">
        <h2 class="modal-title">Connexion Microsoft</h2>
        <p class="modal-sub">
          Rendez-vous sur <strong id="auth-uri">microsoft.com/link</strong>
          et saisissez le code ci-dessous.
        </p>
        <div class="user-code-display" id="auth-user-code">––––––––</div>
        <div class="modal-actions">
          <button class="btn-primary" id="btn-open-browser">${SVG.ms} Ouvrir dans le navigateur</button>
          <button class="btn-ghost" id="btn-cancel-auth">Annuler</button>
        </div>
        <div class="auth-status" id="auth-status">
          <span class="spinner"></span>
          <span id="auth-status-text">En attente de connexion…</span>
        </div>
      </div>
    </div>

    <!-- ══ MODALE RENOMMAGE SKIN ══ -->
    <div class="modal-overlay hidden" id="rename-skin-modal">
      <div class="modal-card">
        <h2 class="modal-title">Nom du skin</h2>
        <p class="modal-sub">Choisissez un nom pour ce skin dans votre liste.</p>
        <form id="rename-skin-form" style="width:100%;">
          <input type="text" id="rename-skin-input" class="rename-skin-input"
                 maxlength="48" autocomplete="off" spellcheck="false" />
          <div class="modal-actions" style="margin-top:14px;">
            <button type="submit" class="btn-primary">${SVG.save}<span>Enregistrer</span></button>
            <button type="button" class="btn-ghost" id="rename-skin-cancel">Annuler</button>
          </div>
        </form>
      </div>
    </div>

    <div class="toast hidden" id="toast"></div>`;
}

// ─── Post-render init ─────────────────────────────────────────

export async function initAccounts(): Promise<void> {
  // Les aperçus de skins viennent du cache partagé (skinCache.ts) : la page
  // s'affiche immédiatement avec ce qui est déjà prêt, et les cartes se
  // complètent au fur et à mesure. Rien ici n'attend le chargement des skins,
  // la navigation reste donc libre pendant tout ce temps.
  renderUserSkinsList();
  renderDefaultSkinsList();
  updateSkinLoadStatus();

  unsubscribeSkinCache?.();
  unsubscribeSkinCache = onSkinCacheChange(handleSkinCacheChange);

  // L'onglet est affiché : le chargement passe au premier plan (plus rapide).
  setSkinLoadForeground(true);
  startSkinPreload();   // sans effet si tout est déjà chargé / en cours

  bindAccountsEvents();
  bindCapeToggle();
  void loadAndRenderCapes();

  // Têtes des comptes (canvas 2D, léger) puis viewer 3D du skin actuel.
  for (const a of appState.accounts) {
    if (!a.skinUrl) await loadDefaultSkins();
    await drawHead(`head-${a.id}`, a.skinUrl ?? defaultSkinUrl('wide'));
  }
  await initCurrentSkinViewer();
  document.getElementById('skin-viewer-loading')?.remove();
}

// ─── Listes de skins (rendues depuis le cache) ───────────────

/** Liste dépliée ou repliée — conservée pendant la session. */
let defaultSkinsExpanded = false;
let unsubscribeSkinCache: (() => void) | null = null;

const defaultCards = new Map<string, HTMLElement>();   // url      -> carte
const userCards    = new Map<string, HTMLElement>();   // filename -> carte

/** Contenu d'une carte : indicateur (en attente), repli (échec) ou aperçu. */
function snapshotSlotHtml(src: string | undefined, alt: string): string {
  if (src === undefined) {
    return `<div class="skin-snapshot-pending"><span class="spinner" style="width:14px;height:14px;"></span></div>`;
  }
  if (src === '') return `<div class="skin-snapshot-fallback">${SVG.image}</div>`;
  return `<img src="${src}" class="skin-snapshot" width="${SNAPSHOT_W}" height="${SNAPSHOT_H}" alt="${escapeHtml(alt)}" />`;
}

function setCardSnapshot(card: HTMLElement | undefined, src: string | undefined): void {
  const slot = card?.querySelector('.skin-snapshot-slot');
  if (slot) slot.innerHTML = snapshotSlotHtml(src, card?.dataset['skinLabel'] ?? '');
}

function renderDefaultSkinsList(): void {
  const container = document.getElementById('default-skin-cards');
  if (!container) return;

  container.innerHTML = '';
  defaultCards.clear();

  const frag = document.createDocumentFragment();
  for (const s of DEFAULT_SKINS) {
    const card = document.createElement('div');
    card.className = 'skin-card default-skin';
    card.dataset['defaultSkinUrl']     = s.url;
    card.dataset['defaultSkinVariant'] = s.variant === 'slim' ? 'slim' : 'classic';
    card.dataset['skinLabel']          = s.name;
    card.innerHTML = `
      <div class="skin-snapshot-slot">${snapshotSlotHtml(getDefaultSnapshot(s.url), s.name)}</div>
      <div class="skin-card-name">${escapeHtml(s.name)}</div>
      <div class="skin-card-tag">${s.variant === 'slim' ? 'Slim' : 'Wide'}</div>`;
    card.addEventListener('click', () => uploadSkinFromUrl(resolveSkinUrl(s.url), s.variant === 'slim'));
    defaultCards.set(s.url, card);
    frag.appendChild(card);
  }
  container.appendChild(frag);
}

function renderUserSkinsList(): void {
  const container = document.getElementById('skin-cards');
  if (!container) return;

  userCards.clear();
  const skins = getUserSkins();
  const error = getUserSkinsError();

  if (skins === null) {
    container.innerHTML = `<div class="skin-cards-loading">
      <span class="spinner" style="width:14px;height:14px;"></span> Chargement des skins…</div>`;
    return;
  }
  if (error) {
    container.innerHTML = `<div class="skin-cards-loading">Erreur : ${escapeHtml(error)}</div>`;
    return;
  }
  if (skins.length === 0) {
    container.innerHTML = `<div class="skin-cards-loading">Aucun skin dans la liste.</div>`;
    return;
  }

  container.innerHTML = '';
  const frag = document.createDocumentFragment();
  for (const s of skins) {
    const card = document.createElement('div');
    card.className = 'skin-card user-skin';
    card.dataset['skinFilename'] = s.filename;
    card.dataset['skinPath']     = s.path;
    card.dataset['skinLabel']    = s.name;
    card.innerHTML = `
      <div class="skin-snapshot-slot">${snapshotSlotHtml(getUserSnapshot(s.filename), s.name)}</div>
      <div class="skin-card-name">${escapeHtml(s.name)}</div>
      <button class="skin-card-delete" title="Supprimer">${SVG.trash}</button>`;

    card.querySelector('.skin-card-delete')?.addEventListener('click', async (e) => {
      e.stopPropagation();
      try {
        await invoke('delete_skin', { filename: s.filename });
        showToast('Skin supprimé.');
        await reloadUserSkins();
      } catch (err) { showToast(`Erreur : ${String(err)}`, true); }
    });

    card.addEventListener('click', () => uploadSkinFromPath(s.path, false));
    userCards.set(s.filename, card);
    frag.appendChild(card);
  }
  container.appendChild(frag);
}

function updateSkinLoadStatus(): void {
  const el = document.getElementById('skin-load-status');
  if (!el) return;
  const { done, total, loading } = getSkinLoadProgress();
  if (loading && done < total) {
    el.innerHTML = `<span class="spinner" style="width:11px;height:11px;"></span>
      <span>Génération des aperçus… ${done}/${total}</span>`;
  } else {
    el.innerHTML = '';
  }
}

function handleSkinCacheChange(c: SkinCacheChange): void {
  switch (c.kind) {
    case 'default':   setCardSnapshot(defaultCards.get(c.key), getDefaultSnapshot(c.key)); break;
    case 'user':      setCardSnapshot(userCards.get(c.key), getUserSnapshot(c.key)); break;
    case 'user-list':
      if (currentViewer) currentViewer.renderPaused = false;   // interface de retour : le viewer 3D reprend
      renderUserSkinsList();
      break;
    case 'progress':  updateSkinLoadStatus(); break;
    case 'reset':     // cache déchargé (launcher en arrière-plan) : on vide l'affichage
      // et on met le viewer 3D (animation continue) en pause tant que l'interface est masquée
      if (currentViewer) currentViewer.renderPaused = true;
      renderUserSkinsList(); renderDefaultSkinsList(); updateSkinLoadStatus(); break;
  }
}

function applyDefaultSkinsExpanded(): void {
  document.getElementById('default-skins-wrap')?.classList.toggle('expanded', defaultSkinsExpanded);
  const btn = document.getElementById('btn-toggle-default-skins');
  if (btn) {
    btn.classList.toggle('expanded', defaultSkinsExpanded);
    btn.setAttribute('aria-expanded', String(defaultSkinsExpanded));
    btn.title = defaultSkinsExpanded ? 'Réduire la liste' : 'Développer la liste';
  }
}

// ─── Capes ───────────────────────────────────────────────────

/** Affichage de la cape dans le viewer 3D : cape classique ou élytres. */
let capeMode: CapeMode = 'cape';
let capeList: Cape[] | null = null;
let capeMessage = '';
/** Invalide les chargements / générations d'aperçus devenus obsolètes. */
let capeSeq = 0;
let capeApplying = false;

function capeToggleHtml(): string {
  const btn = (m: CapeMode, label: string) =>
    `<button class="cape-mode-btn ${capeMode === m ? 'active' : ''}" data-cape-mode="${m}">${label}</button>`;
  return `<div class="cape-mode-toggle" id="cape-mode-toggle" title="Affichage de la cape dans l'aperçu">
    ${btn('cape', 'Cape')}${btn('elytra', 'Élytres')}</div>`;
}

function bindCapeToggle(): void {
  document.getElementById('cape-mode-toggle')?.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-cape-mode]');
    if (!b) return;
    const mode = b.dataset['capeMode'] as CapeMode;
    if (mode === capeMode) return;
    capeMode = mode;
    document.querySelectorAll<HTMLElement>('[data-cape-mode]').forEach(x =>
      x.classList.toggle('active', x.dataset['capeMode'] === capeMode));
    void reloadViewerCape();
    renderCapeCards();
    void generateCapeSnapshots();
  });
}

/** Recharge uniquement la cape du viewer 3D interactif (sans recréer le viewer). */
async function reloadViewerCape(): Promise<void> {
  const selected = getSelectedAccount();
  const v = currentViewer;
  if (!v || !selected) return;
  try {
    if (selected.capeUrl) await v.loadCape(selected.capeUrl, { backEquipment: capeMode });
    else v.resetCape();
  } catch (e) { console.warn('Impossible de charger la cape dans le viewer :', e); }
}

async function loadAndRenderCapes(): Promise<void> {
  const seq = ++capeSeq;
  const selected = getSelectedAccount();
  capeList = null;

  if (!selected) { capeMessage = 'Sélectionnez un compte pour voir ses capes.'; renderCapeCards(); return; }
  if (selected.type !== 'microsoft') { capeMessage = 'Les capes ne sont disponibles qu\'avec un compte Microsoft.'; renderCapeCards(); return; }
  if (isOffline()) { capeMessage = 'Hors-ligne : impossible de récupérer les capes.'; renderCapeCards(); return; }

  capeMessage = 'Chargement des capes…';
  renderCapeCards();
  try {
    const list = await fetchCapes(selected);
    if (seq !== capeSeq) return;
    capeList = list;
    capeMessage = '';
  } catch (e) {
    if (seq !== capeSeq) return;
    capeMessage = `Impossible de récupérer les capes : ${String(e instanceof Error ? e.message : e)}`;
  }
  renderCapeCards();
  void generateCapeSnapshots();
}

const capeSkin = (): { url: string; slim: boolean } => {
  const a = getSelectedAccount();
  return { url: a?.skinUrl ?? defaultSkinUrl('wide'), slim: a?.skinVariant === 'slim' };
};

function capeSlotHtml(src: string | undefined, label: string): string {
  if (src === undefined) return `<div class="skin-snapshot-pending"><span class="spinner" style="width:14px;height:14px;"></span></div>`;
  if (src === '') return `<div class="skin-snapshot-fallback">${SVG.image}</div>`;
  return `<img src="${src}" class="skin-snapshot" width="${CAPE_SNAP_W}" height="${CAPE_SNAP_H}" alt="${escapeHtml(label)}" />`;
}

function renderCapeCards(): void {
  const container = document.getElementById('cape-cards');
  if (!container) return;
  if (!capeList) {
    container.innerHTML = `<div class="skin-cards-loading">${escapeHtml(capeMessage)}</div>`;
    return;
  }
  const { url: skinUrl } = capeSkin();
  const noneActive = !capeList.some(c => c.active);
  const card = (id: string, label: string, capeUrl: string | null, active: boolean) => `
    <div class="skin-card cape-card ${active ? 'selected' : ''}" data-cape-id="${escapeHtml(id)}"
         data-cape-key="${escapeHtml(capeSnapKey(skinUrl, capeUrl, capeMode))}">
      <div class="skin-snapshot-slot">${capeSlotHtml(getCapeSnapshot(capeSnapKey(skinUrl, capeUrl, capeMode)), label)}</div>
      <div class="skin-card-name" title="${escapeHtml(label)}">${escapeHtml(label)}</div>
      <div class="skin-card-tag">${active ? 'Équipée' : capeUrl ? 'Cape' : 'Aucune'}</div>
    </div>`;
  container.innerHTML = card('', 'Aucune cape', null, noneActive)
    + capeList.map(c => card(c.id, capeLabel(c), c.url, c.active)).join('')
    + (capeList.length === 0 ? '<div class="skin-cards-loading">Ce compte ne possède aucune cape.</div>' : '');

  container.querySelectorAll<HTMLElement>('.cape-card').forEach(el =>
    el.addEventListener('click', () => { void chooseCape(el.dataset['capeId'] || null); }));
}

async function generateCapeSnapshots(): Promise<void> {
  const seq = capeSeq;
  const list = capeList;
  if (!list) return;
  const { url: skinUrl, slim } = capeSkin();
  const jobs: (string | null)[] = [null, ...list.map(c => c.url)];
  const todo = jobs.filter(u => getCapeSnapshot(capeSnapKey(skinUrl, u, capeMode)) === undefined);
  if (todo.length === 0) return;

  const snapshotter = createCapeSnapshotter();
  try {
    for (const capeUrl of todo) {
      if (seq !== capeSeq) return;
      await new Promise(r => setTimeout(r, 0));   // cède la main à l'interface
      const mode = capeMode;
      const img = await snapshotter.snap(skinUrl, slim, capeUrl, mode);
      if (seq !== capeSeq || mode !== capeMode) return;
      const key = capeSnapKey(skinUrl, capeUrl, mode);
      document.querySelectorAll<HTMLElement>('.cape-card').forEach(el => {
        if (el.dataset['capeKey'] === key) {
          const slot = el.querySelector('.skin-snapshot-slot');
          if (slot) slot.innerHTML = capeSlotHtml(img, el.querySelector('.skin-card-name')?.textContent ?? '');
        }
      });
    }
  } finally {
    snapshotter.dispose();
  }
}

async function chooseCape(capeId: string | null): Promise<void> {
  if (capeApplying) return;
  const selected = getSelectedAccount();
  if (!selected || selected.type !== 'microsoft' || !capeList) return;
  const currentId = capeList.find(c => c.active)?.id ?? null;
  if (currentId === capeId) return;
  if (isOffline()) { showToast('Impossible de changer de cape hors-ligne.', true); return; }

  capeApplying = true;
  document.getElementById('cape-cards')?.classList.add('busy');
  try {
    capeList = await applyCape(selected, capeId);
    showToast(capeId ? 'Cape équipée !' : 'Cape retirée.');
    renderCapeCards();
    await reloadViewerCape();
  } catch (e) {
    showToast(`Erreur : ${String(e instanceof Error ? e.message : e)}`, true);
  } finally {
    capeApplying = false;
    document.getElementById('cape-cards')?.classList.remove('busy');
  }
}

// ─── Events ──────────────────────────────────────────────────

function bindAccountsEvents(): void {
  document.getElementById('accounts-list')?.addEventListener('click', async e => {
    const target = e.target as HTMLElement;

    const removeBtn = target.closest<HTMLElement>('.account-remove');
    if (removeBtn) {
      const removedId = removeBtn.dataset['removeId']!;
      removeAccount(removedId);
      await invoke('forget_account', { accountId: removedId }).catch(() => { /* ignoré */ });
      await saveConfig();
      // Suppression : retire simplement la carte du DOM (léger).
      removeBtn.closest('.account-card')?.remove();
      if (appState.accounts.length === 0) {
        document.getElementById('accounts-list')!.innerHTML =
          `<div class="accounts-empty">Aucun compte. Ajoutez-en un pour commencer.</div>`;
      }
      updateAccountSelectionClasses();
      await refreshCurrentSkinPanel();
      return;
    }

    const card = target.closest<HTMLElement>('.account-card');
    if (card) {
      const id = card.dataset['accountId']!;

      // 1. Sélection immédiate — mise à jour visuelle légère uniquement
      //    (pas de régénération des grilles de skins).
      setState({ selectedAccountId: id });
      await saveConfig();
      updateAccountSelectionClasses();
      await refreshCurrentSkinPanel();

      // 2. Rafraîchit le token du compte cliqué (même si déjà sélectionné),
      //    pour garantir un access_token valide avant tout upload/connexion.
      const account = appState.accounts.find(a => a.id === id);
      if (account && account.type === 'microsoft') {
        const refreshed = await refreshAccount(account);
        await saveConfig();
        if (!refreshed) {
          showToast(`Session expirée pour ${account.username}. Reconnectez-vous.`, true);
          return;
        }
        // Seuls le skin du compte (tête 2D + viewer 3D) sont mis à jour —
        // pas de re-render de la page entière.
        const stillSelected = appState.accounts.find(a => a.id === id);
        if (stillSelected) {
          await updateAccountHead(stillSelected);
          if (appState.selectedAccountId === id) {
            await refreshCurrentSkinPanel();
          }
        }
      }
    }
  });

  document.getElementById('btn-add-account')?.addEventListener('click', openAuthModal);

  document.getElementById('btn-toggle-default-skins')?.addEventListener('click', () => {
    defaultSkinsExpanded = !defaultSkinsExpanded;
    applyDefaultSkinsExpanded();
  });

  bindSaveSkinButton();

  document.getElementById('btn-add-skin')?.addEventListener('click', () => {
    document.getElementById('skin-file-input')?.click();
  });

  document.getElementById('skin-file-input')?.addEventListener('change', async e => {
    const input = e.target as HTMLInputElement;
    const file  = input.files?.[0];
    if (!file) return;
    const buf  = await file.arrayBuffer();
    const name = file.name.replace(/\.png$/i, '');
    try {
      await invoke('save_skin_to_list', { name, data: Array.from(new Uint8Array(buf)) });
      showToast('Skin ajouté à la liste !');
      await reloadUserSkins(true);
    } catch (err) { showToast(`Erreur : ${String(err)}`, true); }
    input.value = '';
  });
}

// ─── Upload ───────────────────────────────────────────────────

/**
 * Met à jour l'aperçu (tête 2D + viewer 3D) immédiatement après un upload réussi,
 * en utilisant les bytes qu'on vient d'envoyer (pas besoin d'attendre la
 * propagation côté Mojang, qui peut prendre quelques secondes).
 */
async function refreshPreviewAfterUpload(
  account: Account,
  skinDataB64: string,
  slim: boolean,
): Promise<void> {
  const dataUrl = `data:image/png;base64,${skinDataB64}`;

  // Mise à jour en mémoire uniquement (pas persistée — la vraie URL Mojang
  // signée sera récupérée au prochain refresh_account()).
  account.skinUrl     = dataUrl;
  account.skinVariant = slim ? 'slim' : 'classic';

  await updateAccountHead(account);
  if (appState.selectedAccountId === account.id) {
    await refreshCurrentSkinPanel();
  }
}

/** Vérifie la connexion avant un upload — affiche un toast et bloque si hors-ligne. */
function ensureOnlineForUpload(): boolean {
  if (isOffline()) {
    showToast("Impossible d'appliquer un skin hors-ligne. Vérifiez votre connexion.", true);
    return false;
  }
  return true;
}

async function uploadSkinFromPath(path: string, slim: boolean): Promise<void> {
  if (!ensureOnlineForUpload()) return;
  const selected = getSelectedAccount();
  if (!selected || selected.type !== 'microsoft') {
    showToast('Sélectionnez un compte Microsoft pour appliquer un skin.', true);
    return;
  }
  try {
    const skinDataB64: string = await invoke('read_file_base64', { path });
    await invoke('upload_skin', { accountId: selected.id, skinDataB64, slim });
    showToast('Skin appliqué au compte !');
    await refreshPreviewAfterUpload(selected, skinDataB64, slim);
  } catch (err) { showToast(`Erreur upload : ${String(err)}`, true); }
}

async function uploadSkinFromUrl(url: string, slim: boolean): Promise<void> {
  if (!ensureOnlineForUpload()) return;
  const selected = getSelectedAccount();
  if (!selected || selected.type !== 'microsoft') {
    showToast('Sélectionnez un compte Microsoft pour appliquer un skin.', true);
    return;
  }
  try {
    // `url` est une URL data: (skin par défaut extrait du jar Mojang) ou locale :
    // pas de CORS. On convertit en base64 pour passer à Rust via IPC.
    const resp = await fetch(url);
    const buf  = await resp.arrayBuffer();
    const skinDataB64 = arrayBufferToBase64(buf);
    await invoke('upload_skin', { accountId: selected.id, skinDataB64, slim });
    showToast('Skin appliqué au compte !');
    await refreshPreviewAfterUpload(selected, skinDataB64, slim);
  } catch (err) { showToast(`Erreur upload : ${String(err)}`, true); }
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary  = '';
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary);
}

// ─── Auth modal ───────────────────────────────────────────────

let pollTimer: ReturnType<typeof setInterval> | null = null;

async function openAuthModal(): Promise<void> {
  const modal = document.getElementById('auth-modal');
  if (!modal) return;
  setAuthStatus('Connexion au serveur Microsoft…');
  modal.classList.replace('hidden', 'visible');
  document.getElementById('auth-user-code')!.textContent = '— — — —';

  try {
    const dc: DeviceCodeResponse = await invoke('start_ms_auth');
    document.getElementById('auth-user-code')!.textContent = dc.user_code;
    document.getElementById('auth-uri')!.textContent        = dc.verification_uri;
    setAuthStatus('En attente de connexion…');
    await invoke('open_browser', { url: dc.verification_uri });
    const openBtn = document.getElementById('btn-open-browser') as HTMLButtonElement;
    openBtn.onclick = () => invoke('open_browser', { url: dc.verification_uri });
    startPolling(dc.device_code, dc.interval * 1000);
  } catch (err) { setAuthStatus(`Erreur : ${String(err)}`, true); }
}

function startPolling(deviceCode: string, intervalMs: number): void {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(async () => {
    try {
      const result: PollResult = await invoke('poll_ms_auth', { deviceCode });
      switch (result.status) {
        case 'pending': break;
        case 'complete': {
          clearInterval(pollTimer!); pollTimer = null;
          const account = rustInfoToAccount(result.account);
          upsertAccount(account);
          setState({ selectedAccountId: account.id });
          await saveConfig();
          closeAuthModal();
          showToast(`Connecté en tant que ${account.username} !`);
          // Nouveau compte : on régénère juste la liste de comptes (léger) +
          // le panneau skin actuel — pas besoin de refaire les grilles de skins.
          await refreshAccountsList();
          await refreshCurrentSkinPanel();
          break;
        }
        case 'expired':
          clearInterval(pollTimer!); pollTimer = null;
          setAuthStatus('Le code a expiré. Réessayez.', true);
          break;
        case 'error':
          clearInterval(pollTimer!); pollTimer = null;
          setAuthStatus(`Erreur : ${result.error}`, true);
          break;
      }
    } catch (err) {
      clearInterval(pollTimer!); pollTimer = null;
      setAuthStatus(`Erreur réseau : ${String(err)}`, true);
    }
  }, intervalMs);
}

function closeAuthModal(): void {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  document.getElementById('auth-modal')?.classList.replace('visible', 'hidden');
}

function setAuthStatus(msg: string, isError = false): void {
  const textEl = document.getElementById('auth-status-text');
  if (textEl) textEl.textContent = msg;
  document.getElementById('auth-status')?.classList.toggle('error', isError);
}

document.addEventListener('click', e => {
  if ((e.target as HTMLElement).id === 'btn-cancel-auth') closeAuthModal();
});

// ─── Toast ────────────────────────────────────────────────────

let toastTimer: ReturnType<typeof setTimeout> | null = null;

function showToast(msg: string, isError = false): void {
  const toast = document.getElementById('toast');
  if (!toast) return;
  if (toastTimer) clearTimeout(toastTimer);
  toast.textContent = msg;
  toast.classList.toggle('error', isError);
  toast.classList.remove('hidden');
  toast.classList.add('visible');
  toastTimer = setTimeout(() => {
    toast.classList.remove('visible');
    toast.classList.add('hidden');
  }, 3200);
}

// ─── Dispose ─────────────────────────────────────────────────

export function disposeAccounts(): void {
  capeSeq++;
  // On quitte l'onglet : le chargement des skins repasse en arrière-plan (il
  // continue, mais sans la page) et on libère le viewer 3D (contexte WebGL).
  setSkinLoadForeground(false);
  unsubscribeSkinCache?.();
  unsubscribeSkinCache = null;
  disposeCurrentViewer();
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
}
