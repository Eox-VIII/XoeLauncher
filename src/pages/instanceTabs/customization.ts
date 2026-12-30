// ============================================================
//  XoeLauncher — pages/instanceTabs/customization.ts
// ============================================================
import { invoke } from '@tauri-apps/api/core';
import {
  updateInstance, deleteInstance, resolveInstanceImage, clearInstanceImageCache,
} from '../../instances';
import { showToast } from '../../toast';
import type { Instance } from '../../types';

const SVG = {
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
  trash: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
    stroke-linecap="round" stroke-linejoin="round">
    <polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
    <path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/>
  </svg>`,
  warning: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
    stroke-linecap="round" stroke-linejoin="round">
    <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
    <line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>
  </svg>`,
  cube: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"
    stroke-linecap="round" stroke-linejoin="round">
    <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/>
    <polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/>
  </svg>`,
};

interface PendingIcon { dataUrl: string; bytes: Uint8Array; ext: string; }

let boundInstance: Instance;
let boundOnUpdate: (i: Instance) => void;
let boundOnDeleted: () => void;
let pendingIcon: PendingIcon | null = null;
let currentIconDataUrl: string | null = null;
let iconPos = { x: 50, y: 50 };
let pixelated = true;

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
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

// ─── Rendu ───────────────────────────────────────────────────

export function renderCustomizationTab(instance: Instance): string {
  iconPos    = instance.iconPosition ? { ...instance.iconPosition } : { x: 50, y: 50 };
  pixelated  = instance.pixelated !== false;
  pendingIcon = null;
  currentIconDataUrl = null;

  return `
    <div class="tab-section">
      <p class="tab-section-label">Nom de l'instance</p>
      <input type="text" id="custom-name-input" class="wizard-input" maxlength="48"
             value="${escapeHtml(instance.name)}" autocomplete="off" spellcheck="false" />
    </div>

    <div class="tab-section">
      <p class="tab-section-label">Icône</p>
      <div class="wizard-icon-layout">
        <div class="wizard-icon-editor">
          <div class="wizard-icon-main" id="custom-icon-main">
            <div class="wizard-icon-placeholder">${SVG.cube}</div>
          </div>
          <p class="wizard-hint">Glissez l'image pour choisir la partie visible.</p>
          <div class="wizard-icon-actions">
            <button type="button" class="btn-icon-outline-text" id="custom-pick-icon">
              ${SVG.upload}<span>Changer l'image</span>
            </button>
            <input type="file" id="custom-icon-input" accept="image/png,image/jpeg,image/gif" style="display:none" />
            <button type="button" class="btn-icon-toggle ${pixelated ? 'active' : ''}"
                    id="custom-toggle-pixelated" title="Vue pixel par pixel">
              ${SVG.grid}
            </button>
          </div>
        </div>

        <div class="wizard-icon-previews">
          <p class="wizard-label">Aperçu des styles</p>
          <div class="wizard-mini-grid" id="custom-mini-grid">
            ${miniPreview('classic', 'card', 'Classique · Cartes')}
            ${miniPreview('modern', 'card', 'Moderne · Cartes')}
            ${miniPreview('classic', 'row', 'Classique · Lignes')}
            ${miniPreview('modern', 'row', 'Moderne · Lignes')}
          </div>
        </div>
      </div>
    </div>

    <div class="tab-section danger-zone">
      <p class="tab-section-label danger-label">Zone de danger</p>
      <div class="danger-card">
        <div class="danger-card-text">
          <span class="danger-card-title">Supprimer cette instance</span>
          <span class="danger-card-desc">
            Supprime uniquement la configuration (fichier JSON et icône) de cette instance.
            Le dossier de jeu et son contenu (mods, mondes, options…) ne seront pas touchés.
          </span>
        </div>
        <button class="btn-danger" id="custom-delete-btn">${SVG.trash}<span>Supprimer</span></button>
      </div>
    </div>

    <!-- Modale de confirmation -->
    <div class="modal-overlay hidden" id="delete-confirm-modal">
      <div class="modal-card">
        <div class="delete-confirm-icon">${SVG.warning}</div>
        <h2 class="modal-title">Supprimer « ${escapeHtml(instance.name)} » ?</h2>
        <p class="modal-sub">
          Cette action est irréversible. Le fichier de configuration et l'icône de cette
          instance seront définitivement supprimés. Le dossier de jeu restera intact.
        </p>
        <div class="modal-actions">
          <button class="btn-danger" id="delete-confirm-yes">Oui, supprimer définitivement</button>
          <button class="btn-ghost" id="delete-confirm-cancel">Annuler</button>
        </div>
      </div>
    </div>`;
}

function miniPreview(style: 'classic' | 'modern', layout: 'row' | 'card', label: string): string {
  const bg = currentIconDataUrl
    ? `background-image:url(${currentIconDataUrl});background-size:cover;background-position:${iconPos.x}% ${iconPos.y}%;`
    : '';
  const fallback = !currentIconDataUrl ? `<div class="mini-image-fallback">${SVG.cube}</div>` : '';

  return `
    <div class="wizard-mini-item">
      <div class="wizard-mini-preview layout-${layout} ${style}">
        <div class="mini-image ${style} ${pixelated ? 'pixelated' : ''}" style="${bg}">${fallback}</div>
        <div class="mini-body">
          <div class="mini-bar mini-bar-title"></div>
          <div class="mini-bar mini-bar-badges"></div>
        </div>
      </div>
      <span class="wizard-mini-label">${label}</span>
    </div>`;
}

function refreshIconEditor(): void {
  // Reflète l'état du bouton "vue pixel par pixel" (comme dans l'assistant de
  // création, où l'étape est re-rendue avec la classe `active`).
  const pixelToggle = document.getElementById('custom-toggle-pixelated');
  if (pixelToggle) {
    pixelToggle.classList.toggle('active', pixelated);
    pixelToggle.setAttribute('aria-pressed', String(pixelated));
  }

  const mainPreview = document.getElementById('custom-icon-main');
  if (mainPreview) {
    mainPreview.classList.toggle('pixelated', pixelated);
    if (currentIconDataUrl) {
      mainPreview.style.backgroundImage = `url(${currentIconDataUrl})`;
      mainPreview.style.backgroundSize = 'cover';
      mainPreview.style.backgroundPosition = `${iconPos.x}% ${iconPos.y}%`;
      mainPreview.innerHTML = '';
    }
  }
  const grid = document.getElementById('custom-mini-grid');
  if (grid) {
    grid.innerHTML = `
      ${miniPreview('classic', 'card', 'Classique · Cartes')}
      ${miniPreview('modern', 'card', 'Moderne · Cartes')}
      ${miniPreview('classic', 'row', 'Classique · Lignes')}
      ${miniPreview('modern', 'row', 'Moderne · Lignes')}`;
  }
}

function updateMiniPreviewPositions(): void {
  document.querySelectorAll<HTMLElement>('#custom-mini-grid .mini-image').forEach(el => {
    el.style.backgroundPosition = `${iconPos.x}% ${iconPos.y}%`;
  });
}

// ─── Events ──────────────────────────────────────────────────

export function bindCustomizationTab(
  instance: Instance,
  onUpdate: (i: Instance) => void,
  onDeleted: () => void,
): void {
  boundInstance = instance;
  boundOnUpdate = onUpdate;
  boundOnDeleted = onDeleted;

  // Charge l'icône actuelle (asynchrone) puis rafraîchit l'éditeur
  void (async () => {
    if (instance.icon) {
      currentIconDataUrl = await resolveInstanceImage(instance.icon);
      refreshIconEditor();
    }
  })();

  // Nom — sauvegarde à la perte de focus
  const nameInput = document.getElementById('custom-name-input') as HTMLInputElement | null;
  nameInput?.addEventListener('blur', async () => {
    const value = nameInput.value.trim();
    if (!value || value === boundInstance.name) return;
    const updated = await updateInstance(boundInstance.id, { name: value });
    if (updated) { boundInstance = updated; boundOnUpdate(updated); showToast('Nom mis à jour.'); }
  });
  nameInput?.addEventListener('keydown', e => { if (e.key === 'Enter') nameInput.blur(); });

  // Choisir une nouvelle image
  const pickBtn   = document.getElementById('custom-pick-icon');
  const fileInput = document.getElementById('custom-icon-input') as HTMLInputElement | null;
  pickBtn?.addEventListener('click', () => fileInput?.click());

  fileInput?.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    const buf   = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const ext   = (file.name.split('.').pop() || 'png').toLowerCase();
    const dataUrl = await bytesToDataUrl(bytes, file.type || 'image/png');

    pendingIcon = { dataUrl, bytes, ext };
    currentIconDataUrl = dataUrl;
    iconPos = { x: 50, y: 50 };
    refreshIconEditor();
    await commitIconChange();
  });

  // Toggle pixelisé
  document.getElementById('custom-toggle-pixelated')?.addEventListener('click', async () => {
    pixelated = !pixelated;
    refreshIconEditor();
    const updated = await updateInstance(boundInstance.id, { pixelated });
    if (updated) { boundInstance = updated; boundOnUpdate(updated); }
  });

  // Glisser pour repositionner
  const mainPreview = document.getElementById('custom-icon-main');
  mainPreview?.addEventListener('pointerdown', e => {
    if (!currentIconDataUrl) return;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const rect = el.getBoundingClientRect();
    const startX = e.clientX, startY = e.clientY;
    const startPos = { ...iconPos };

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      iconPos.x = clamp(startPos.x - (dx / rect.width) * 100, 0, 100);
      iconPos.y = clamp(startPos.y - (dy / rect.height) * 100, 0, 100);
      el.style.backgroundPosition = `${iconPos.x}% ${iconPos.y}%`;
      updateMiniPreviewPositions();
    };
    const onUp = async () => {
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      const updated = await updateInstance(boundInstance.id, { iconPosition: { ...iconPos } });
      if (updated) { boundInstance = updated; boundOnUpdate(updated); }
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
  });

  // Suppression
  document.getElementById('custom-delete-btn')?.addEventListener('click', () => {
    const modal = document.getElementById('delete-confirm-modal');
    modal?.classList.remove('hidden');
    modal?.classList.add('visible');
  });
  document.getElementById('delete-confirm-cancel')?.addEventListener('click', () => {
    const modal = document.getElementById('delete-confirm-modal');
    modal?.classList.remove('visible');
    modal?.classList.add('hidden');
  });
  document.getElementById('delete-confirm-yes')?.addEventListener('click', async () => {
    try {
      await deleteInstance(boundInstance.id);
      showToast('Instance supprimée.');
      boundOnDeleted();
    } catch (e) {
      showToast(`Erreur : ${String(e)}`, true);
    }
  });
}

/** Enregistre la nouvelle icône choisie : upload du fichier, mise à jour du JSON. */
async function commitIconChange(): Promise<void> {
  if (!pendingIcon) return;
  try {
    const oldIcon = boundInstance.icon;
    const filename = `${boundInstance.id}-icon.${pendingIcon.ext}`;
    await invoke('save_instance_icon', { filename, data: Array.from(pendingIcon.bytes) });

    const updated = await updateInstance(boundInstance.id, {
      icon: filename,
      iconPosition: { ...iconPos },
    });

    // Supprime l'ancienne icône si son nom a changé (évite d'accumuler des fichiers orphelins)
    if (oldIcon && oldIcon !== filename) {
      try { await invoke('delete_instance_icon', { filename: oldIcon }); } catch { /* non bloquant */ }
      clearInstanceImageCache(oldIcon);
    }

    if (updated) { boundInstance = updated; boundOnUpdate(updated); }
    showToast('Icône mise à jour.');
  } catch (e) {
    showToast(`Erreur lors de l'enregistrement de l'icône : ${String(e)}`, true);
  }
}
