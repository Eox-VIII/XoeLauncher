// ============================================================
//  XoeLauncher — pages/instanceTabs/overview.ts
//  Sous-onglet « Aperçu » : notes de l'utilisateur + deux dernières captures
//  d'écran de l'instance (dossier `screenshots` du dossier de jeu).
// ============================================================
import { invoke } from '@tauri-apps/api/core';
import { updateInstance } from '../../instances';
import type { Instance } from '../../types';

interface ScreenshotEntry { path: string; name: string; modified: number; }

const SHOT_COUNT = 2;
const SAVE_DELAY_MS = 600;

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ─── Rendu ───────────────────────────────────────────────────

export function renderOverviewTab(instance: Instance): string {
  return `
    <div class="tab-section">
      <div class="overview-notes-head">
        <p class="tab-section-label">Notes</p>
        <span class="overview-save-state" id="overview-save-state"></span>
      </div>
      <textarea id="overview-notes" class="overview-notes" spellcheck="false"
        placeholder="Écrivez ici vos notes sur cette instance (mods à ajouter, coordonnées, idées…)">${escapeHtml(instance.notes ?? '')}</textarea>
    </div>

    <div class="tab-section hidden" id="overview-shots-section">
      <p class="tab-section-label">Dernières captures d'écran</p>
      <div class="overview-shots" id="overview-shots"></div>
    </div>`;
}

// ─── Comportement ────────────────────────────────────────────

/** Incrémenté à chaque (ré)ouverture : ignore les chargements devenus obsolètes. */
let shotsSeq = 0;

export function bindOverviewTab(instance: Instance, onSaved: (updated: Instance) => void): void {
  bindNotes(instance, onSaved);
  void loadScreenshots(instance);
}

function bindNotes(instance: Instance, onSaved: (updated: Instance) => void): void {
  const area  = document.getElementById('overview-notes') as HTMLTextAreaElement | null;
  const state = document.getElementById('overview-save-state');
  if (!area) return;

  let timer: number | null = null;
  let lastSaved = instance.notes ?? '';

  const setState = (text: string) => { if (state) state.textContent = text; };

  const save = async () => {
    timer = null;
    const value = area.value;
    if (value === lastSaved) return;
    try {
      const updated = await updateInstance(instance.id, { notes: value });
      lastSaved = value;
      if (updated) onSaved(updated);
      setState('Enregistré');
    } catch (e) {
      console.warn('Échec de l\'enregistrement des notes :', e);
      setState('Échec de l\'enregistrement');
    }
  };

  area.addEventListener('input', () => {
    setState('…');
    if (timer !== null) window.clearTimeout(timer);
    timer = window.setTimeout(() => { void save(); }, SAVE_DELAY_MS);
  });
  // Enregistrement immédiat en quittant le champ (changement de sous-onglet, retour…).
  area.addEventListener('blur', () => {
    if (timer !== null) window.clearTimeout(timer);
    void save();
  });
}

async function loadScreenshots(instance: Instance): Promise<void> {
  const seq = ++shotsSeq;
  const section = document.getElementById('overview-shots-section');
  const grid    = document.getElementById('overview-shots');
  if (!section || !grid || !instance.gameDir) return;

  let entries: ScreenshotEntry[] = [];
  try {
    entries = await invoke<ScreenshotEntry[]>('list_recent_screenshots', {
      gameDir: instance.gameDir, limit: SHOT_COUNT,
    });
  } catch (e) {
    console.warn('Impossible de lister les captures d\'écran :', e);
    return;
  }
  if (seq !== shotsSeq || entries.length === 0) return;   // rien à afficher

  const loaded = await Promise.all(entries.map(async e => {
    try {
      const b64: string = await invoke('read_screenshot_base64', { gameDir: instance.gameDir, path: e.path });
      const ext = e.name.toLowerCase().endsWith('.png') ? 'png' : 'jpeg';
      return { entry: e, src: `data:image/${ext};base64,${b64}` };
    } catch { return null; }
  }));
  if (seq !== shotsSeq) return;

  const ok = loaded.filter((x): x is { entry: ScreenshotEntry; src: string } => x !== null);
  if (ok.length === 0) return;

  grid.innerHTML = ok.map(({ entry, src }) => `
    <figure class="overview-shot">
      <img src="${src}" alt="${escapeHtml(entry.name)}" draggable="false" />
      <figcaption>${escapeHtml(new Date(entry.modified * 1000).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }))}</figcaption>
    </figure>`).join('');
  section.classList.remove('hidden');
}
