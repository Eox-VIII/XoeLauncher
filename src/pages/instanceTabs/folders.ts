// ============================================================
//  XoeLauncher — pages/instanceTabs/folders.ts
// ============================================================
import { invoke } from '@tauri-apps/api/core';
import { open as openFolderDialog } from '@tauri-apps/plugin-dialog';
import { updateInstance } from '../../instances';
import { showToast } from '../../toast';
import type { Instance } from '../../types';

const SVG = {
  folder: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
    stroke-linecap="round" stroke-linejoin="round">
    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
  </svg>`,
  externalLink: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
    stroke-linecap="round" stroke-linejoin="round">
    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>
    <polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>
  </svg>`,
};

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Joint des segments de chemin en devinant le séparateur utilisé par la base
 * (rétro-slash détecté ⇒ chemin Windows, sinon slash Unix). */
function joinPath(base: string, ...parts: string[]): string {
  const sep = base.includes('\\') ? '\\' : '/';
  const cleanBase = base.replace(/[\\/]+$/, '');
  return [cleanBase, ...parts].join(sep);
}

// ─── Rendu ───────────────────────────────────────────────────

export function renderFoldersTab(instance: Instance): string {
  const gameDir = instance.gameDir ?? '';

  return `
    <div class="tab-section">
      <p class="tab-section-label">Dossier de jeu</p>
      <div class="wizard-dir-row">
        <input type="text" id="folders-gamedir-input" class="wizard-input" value="${escapeHtml(gameDir)}" readonly />
        <button type="button" class="btn-icon-outline-text" id="folders-browse-btn">
          ${SVG.folder}<span>Parcourir</span>
        </button>
      </div>
      <p class="wizard-hint">
        Change l'emplacement des fichiers de jeu de cette instance (mods, saves, options…).
        Ce changement ne déplace pas les fichiers existants.
      </p>
    </div>

    <div class="tab-section">
      <p class="tab-section-label">Accès rapide</p>
      <div class="folders-quick-access">
        <button class="folders-shortcut-btn" id="folders-open-current">
          ${SVG.externalLink}
          <div>
            <span class="folders-shortcut-title">Dossier de l'instance</span>
            <span class="folders-shortcut-sub">${escapeHtml(gameDir) || 'Non défini'}</span>
          </div>
        </button>
        <button class="folders-shortcut-btn" id="folders-open-instances-config">
          ${SVG.externalLink}
          <div>
            <span class="folders-shortcut-title">Configuration de l'instance</span>
            <span class="folders-shortcut-sub" id="folders-config-path">Résolution du chemin…</span>
          </div>
        </button>
        <button class="folders-shortcut-btn" id="folders-open-minecraft">
          ${SVG.externalLink}
          <div>
            <span class="folders-shortcut-title">Dossier .minecraft</span>
            <span class="folders-shortcut-sub">Installation Minecraft détectée</span>
          </div>
        </button>
      </div>
    </div>`;
}

// ─── Events ──────────────────────────────────────────────────

export function bindFoldersTab(instance: Instance, onUpdate: (i: Instance) => void): void {
  // Résout le chemin complet vers le .json exact de cette instance,
  // affiché comme information dans le raccourci "Configuration de l'instance".
  void (async () => {
    try {
      const dir: string = await invoke('get_instances_dir');
      const fullPath = joinPath(dir, `${instance.id}.json`);
      const sub = document.getElementById('folders-config-path');
      if (sub) sub.textContent = fullPath;
    } catch (e) {
      const sub = document.getElementById('folders-config-path');
      if (sub) sub.textContent = '.xoelauncher/instances';
      console.warn('Résolution du chemin de configuration impossible :', e);
    }
  })();

  document.getElementById('folders-browse-btn')?.addEventListener('click', async () => {
    try {
      const selected = await openFolderDialog({ directory: true, multiple: false });
      if (typeof selected !== 'string') return;
      const updated = await updateInstance(instance.id, { gameDir: selected });
      if (updated) {
        onUpdate(updated);
        const input = document.getElementById('folders-gamedir-input') as HTMLInputElement | null;
        if (input) input.value = selected;
        showToast('Dossier de jeu mis à jour.');
        // Re-render pour mettre à jour le sous-titre du raccourci "Dossier de l'instance"
        const body = document.getElementById('instance-detail-body');
        if (body) { body.innerHTML = renderFoldersTab(updated); bindFoldersTab(updated, onUpdate); }
      }
    } catch (e) {
      console.warn('Sélection de dossier annulée ou échouée :', e);
    }
  });

  document.getElementById('folders-open-current')?.addEventListener('click', async () => {
    if (!instance.gameDir) { showToast('Aucun dossier de jeu défini.', true); return; }
    try { await invoke('open_in_explorer', { path: instance.gameDir }); }
    catch (e) { showToast(`Erreur : ${String(e)}`, true); }
  });

  document.getElementById('folders-open-instances-config')?.addEventListener('click', async () => {
    try {
      const dir: string = await invoke('get_instances_dir');
      await invoke('open_in_explorer', { path: dir });
    } catch (e) { showToast(`Erreur : ${String(e)}`, true); }
  });

  document.getElementById('folders-open-minecraft')?.addEventListener('click', async () => {
    try {
      const dir: string = await invoke('get_minecraft_dir');
      await invoke('open_in_explorer', { path: dir });
    } catch (e) { showToast(`Erreur : ${String(e)}`, true); }
  });
}
