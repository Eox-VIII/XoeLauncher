// ============================================================
//  XoeLauncher — pages/oldImportWizard.ts
//  Menu en 4 étapes : dossier source → choix des données → import → nettoyage.
// ============================================================
import { ask, open as openFolderDialog } from '@tauri-apps/plugin-dialog';
import {
  deleteOldLauncher, detectOldLauncher, importableSettings, runImport, scanOldLauncher,
  type ImportReport, type OldScan,
} from '../oldImport';
import { showToast } from '../toast';

const ICON = {
  close: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,
  check: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`,
  folder: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>`,
  trash: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>`,
};

const STEP_TITLES = ['Dossier de l\'ancienne version', 'Données à importer', 'Importation', 'Nettoyage'];

interface State {
  step: 1 | 2 | 3 | 4;
  scan: OldScan | null;
  scanError: string;
  scanning: boolean;
  instanceIds: Set<string>;
  importSkins: boolean;
  settingKeys: Set<string>;
  running: boolean;
  report: ImportReport | null;
  deleted: boolean;
  deleting: boolean;
  folderMissing: boolean;
}

let st: State;
let onDone: (() => void) | null = null;

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function fresh(): State {
  return {
    step: 1, scan: null, scanError: '', scanning: false,
    instanceIds: new Set(), importSkins: false, settingKeys: new Set(),
    running: false, report: null, deleted: false, deleting: false, folderMissing: false,
  };
}

export async function openOldImportWizard(done?: () => void): Promise<void> {
  onDone = done ?? null;
  st = fresh();

  let modal = document.getElementById('old-import-modal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'old-import-modal';
    (document.getElementById('app') ?? document.body).appendChild(modal);
  }
  modal.className = 'modal-overlay visible wizard-overlay';
  render();

  st.scanning = true;
  render();
  const path = await detectOldLauncher().catch(() => null);
  if (path) await scan(path);
  else { st.folderMissing = true; st.scanning = false; render(); }
}

function close(): void {
  const modal = document.getElementById('old-import-modal');
  if (!modal) return;
  modal.className = 'modal-overlay hidden wizard-overlay';
  modal.innerHTML = '';
  onDone?.();
}

async function scan(path: string): Promise<void> {
  st.scanning = true; st.scanError = ''; render();
  try {
    const s = await scanOldLauncher(path);
    st.scan = s;
    st.instanceIds = new Set(s.instances.map(i => i.id));
    st.importSkins = s.skins.length > 0;
    st.settingKeys = new Set(importableSettings(s).map(i => i.key));
  } catch (e) {
    st.scan = null;
    st.scanError = String(e);
  }
  st.scanning = false;
  render();
}

// ─── Rendu ───────────────────────────────────────────────────

function render(): void {
  const modal = document.getElementById('old-import-modal');
  if (!modal) return;
  const busy = st.scanning || st.running || st.deleting;

  const nextLabel = st.step === 1 ? 'Suivant' : st.step === 2 ? 'Importer' : st.step === 3 ? 'Suivant' : 'Terminer';
  const nextDisabled = busy || (st.step === 1 && !st.scan) || (st.step === 3 && !st.report);

  modal.innerHTML = `
    <div class="wizard-card oi-card">
      <div class="wizard-header">
        <div>
          <p class="wizard-eyebrow">Importer l'ancien XoeLauncher</p>
          <h2 class="wizard-title">${STEP_TITLES[st.step - 1]}</h2>
        </div>
        <button class="wizard-close" id="oi-close" ${st.running ? 'disabled' : ''}>${ICON.close}</button>
      </div>
      <div class="wizard-steps-indicator">
        ${[1, 2, 3, 4].map(n => `
          <div class="wizard-step-dot ${st.step === n ? 'active' : ''} ${st.step > n ? 'done' : ''}">
            <span>${st.step > n ? ICON.check : n}</span>
          </div>${n < 4 ? '<div class="wizard-step-line"></div>' : ''}`).join('')}
      </div>
      <div class="wizard-body" id="oi-body">${body()}</div>
      <div class="wizard-footer">
        <button class="btn-ghost" id="oi-back" ${st.step === 1 || st.step >= 3 || busy ? 'style="visibility:hidden" disabled' : ''}>Retour</button>
        <button class="btn-primary" id="oi-next" ${nextDisabled ? 'disabled' : ''}>${nextLabel}</button>
      </div>
    </div>`;
  bind();
}

function body(): string {
  if (st.step === 1) return step1();
  if (st.step === 2) return step2();
  if (st.step === 3) return step3();
  return step4();
}

function step1(): string {
  const s = st.scan;
  let status = '';
  if (st.scanning) status = `<p class="wizard-hint">Analyse du dossier…</p>`;
  else if (s) {
    status = `
      <div class="oi-found">
        <div class="oi-path">${ICON.folder}<span>${esc(s.path)}</span></div>
        <ul class="oi-summary">
          <li><b>${s.instances.length}</b> instance${s.instances.length > 1 ? 's' : ''}</li>
          <li><b>${s.skins.length}</b> skin${s.skins.length > 1 ? 's' : ''}</li>
          <li><b>${importableSettings(s).length}</b> paramètre${importableSettings(s).length > 1 ? 's' : ''} compatible${importableSettings(s).length > 1 ? 's' : ''}</li>
        </ul>
      </div>`;
  } else if (st.scanError) {
    status = `<p class="wizard-hint wizard-hint-warning">${esc(st.scanError)}</p>`;
  } else if (st.folderMissing) {
    status = `<p class="wizard-hint wizard-hint-warning">Aucun dossier <code>.xoelauncher</code> n'a été trouvé dans votre dossier utilisateur.</p>`;
  }
  return `
    <p class="wizard-hint">L'ancienne version de XoeLauncher stocke ses données dans le dossier
      <code>.xoelauncher</code> de votre dossier utilisateur (ex. <code>C:\\Users\\VotreNom\\.xoelauncher</code>).</p>
    ${status}
    <div><button type="button" class="btn-icon-outline-text" id="oi-browse" ${st.scanning ? 'disabled' : ''}>${ICON.folder}<span>Choisir un autre dossier…</span></button></div>`;
}

function check(id: string, checked: boolean, title: string, desc = '', disabled = false): string {
  return `
    <label class="oi-check ${disabled ? 'disabled' : ''}">
      <input type="checkbox" id="${id}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''} />
      <span class="oi-box">${ICON.check}</span>
      <span class="oi-check-text"><span class="oi-check-title">${title}</span>${desc ? `<span class="oi-check-desc">${desc}</span>` : ''}</span>
    </label>`;
}

function step2(): string {
  const s = st.scan!;
  const settings = importableSettings(s);
  const instList = s.instances.length === 0
    ? `<p class="wizard-hint">Aucune instance trouvée.</p>`
    : `<div class="oi-list">${s.instances.map(i => check(
        `oi-inst-${esc(i.id)}`, st.instanceIds.has(i.id), esc(i.name),
        `${esc(i.minecraftVersion || '?')} · ${esc(i.modLoader || 'vanilla')}${i.modLoaderVersion ? ' ' + esc(i.modLoaderVersion) : ''}`)).join('')}</div>
       <div class="oi-mini-actions"><button class="oi-link" id="oi-inst-all">Tout sélectionner</button><button class="oi-link" id="oi-inst-none">Tout désélectionner</button></div>`;
  return `
    <div class="oi-section">
      <p class="oi-section-title">Instances <span>${st.instanceIds.size}/${s.instances.length}</span></p>
      ${instList}
      <p class="wizard-hint">Les dossiers de jeu (mondes, mods…) restent à leur emplacement actuel ; seul le lien vers eux est repris.
        Le chemin Java personnalisé n'est pas importé.</p>
    </div>
    <div class="oi-section">
      <p class="oi-section-title">Skins</p>
      ${check('oi-skins', st.importSkins, `Importer les ${s.skins.length} skin${s.skins.length > 1 ? 's' : ''}`,
        'Ajoutés à « Mes skins » (les doublons sont ignorés).', s.skins.length === 0)}
    </div>
    <div class="oi-section">
      <p class="oi-section-title">Paramètres</p>
      ${settings.length === 0 ? `<p class="wizard-hint">Aucun paramètre compatible trouvé.</p>` :
        settings.map(it => check(`oi-set-${it.key}`, st.settingKeys.has(it.key), esc(it.label), esc(it.value))).join('')}
      <p class="wizard-hint">Les autres paramètres (langue, thèmes, mode en ligne, chemin Java…) n'existent pas dans cette version.</p>
    </div>`;
}

function step3(): string {
  if (st.running || !st.report) {
    return `<div class="oi-center"><span class="spinner"></span><p class="wizard-hint">Importation en cours…</p></div>`;
  }
  const r = st.report;
  const line = (ok: boolean, text: string) => `<li class="${ok ? 'ok' : 'warn'}">${text}</li>`;
  const items: string[] = [];
  if (st.instanceIds.size > 0 || r.instancesImported > 0)
    items.push(line(r.instancesImported > 0, `${r.instancesImported} instance${r.instancesImported > 1 ? 's' : ''} importée${r.instancesImported > 1 ? 's' : ''}`));
  r.instancesSkipped.forEach(t => items.push(line(false, `Ignorée : ${esc(t)}`)));
  if (r.skinsTotal > 0) items.push(line(true, `${r.skinsAdded} skin${r.skinsAdded > 1 ? 's' : ''} ajouté${r.skinsAdded > 1 ? 's' : ''}${r.skinsTotal - r.skinsAdded > 0 ? ` (${r.skinsTotal - r.skinsAdded} déjà présent${r.skinsTotal - r.skinsAdded > 1 ? 's' : ''})` : ''}`));
  r.settingsApplied.forEach(t => items.push(line(true, `Paramètre repris — ${esc(t)}`)));
  r.errors.forEach(t => items.push(line(false, esc(t))));
  if (items.length === 0) items.push(line(true, 'Rien n\'était sélectionné : aucune donnée importée.'));
  return `<ul class="oi-report">${items.join('')}</ul>`;
}

function step4(): string {
  const s = st.scan!;
  const risky = s.instances.filter(i => i.gameDirInsideRoot);
  return `
    <p class="wizard-hint">Vos données importées sont maintenant dans cette version. Vous pouvez supprimer
      <b>complètement</b> l'ancien dossier pour libérer de l'espace.</p>
    <div class="oi-path">${ICON.folder}<span>${esc(s.path)}</span></div>
    ${risky.length > 0 ? `<p class="wizard-hint wizard-hint-warning">Attention : ${risky.length} instance${risky.length > 1 ? 's ont' : ' a'} son dossier de jeu à l'intérieur de ce dossier
      (${risky.map(i => esc(i.name)).join(', ')}). Sa suppression effacerait aussi leurs mondes et mods.</p>` : ''}
    ${st.deleted
      ? `<p class="oi-deleted">${ICON.check}<span>L'ancien dossier a été supprimé.</span></p>`
      : `<div><button type="button" class="btn-danger" id="oi-delete" ${st.deleting ? 'disabled' : ''}>${ICON.trash}<span>Supprimer les données de l'ancienne version</span></button></div>`}`;
}

// ─── Événements ──────────────────────────────────────────────

function bind(): void {
  const $ = (id: string) => document.getElementById(id);
  $('oi-close')?.addEventListener('click', () => { if (!st.running) close(); });
  $('oi-back')?.addEventListener('click', () => { if (st.step === 2) { st.step = 1; render(); } });

  $('oi-browse')?.addEventListener('click', async () => {
    try {
      const picked = await openFolderDialog({ directory: true, multiple: false, title: 'Choisir le dossier .xoelauncher de l\'ancienne version' });
      if (typeof picked === 'string') await scan(picked);
    } catch (e) { showToast(`Impossible d'ouvrir le sélecteur : ${String(e)}`, true); }
  });

  $('oi-next')?.addEventListener('click', async () => {
    if (st.step === 1) { st.step = 2; render(); }
    else if (st.step === 2) { await startImport(); }
    else if (st.step === 3) { st.step = 4; render(); }
    else close();
  });

  if (st.step === 2 && st.scan) {
    const s = st.scan;
    s.instances.forEach(i => {
      $(`oi-inst-${i.id}`)?.addEventListener('change', e => {
        if ((e.target as HTMLInputElement).checked) st.instanceIds.add(i.id); else st.instanceIds.delete(i.id);
        const t = document.querySelector('.oi-section-title span');
        if (t) t.textContent = `${st.instanceIds.size}/${s.instances.length}`;
      });
    });
    $('oi-inst-all')?.addEventListener('click', () => { st.instanceIds = new Set(s.instances.map(i => i.id)); render(); });
    $('oi-inst-none')?.addEventListener('click', () => { st.instanceIds.clear(); render(); });
    $('oi-skins')?.addEventListener('change', e => { st.importSkins = (e.target as HTMLInputElement).checked; });
    importableSettings(s).forEach(it => {
      $(`oi-set-${it.key}`)?.addEventListener('change', e => {
        if ((e.target as HTMLInputElement).checked) st.settingKeys.add(it.key); else st.settingKeys.delete(it.key);
      });
    });
  }

  $('oi-delete')?.addEventListener('click', async () => {
    const s = st.scan;
    if (!s || st.deleting) return;
    let ok = false;
    try {
      ok = await ask(
        `Supprimer définitivement le dossier suivant et tout son contenu ?\n\n${s.path}\n\nCette action est irréversible.`,
        { title: 'Supprimer l\'ancien XoeLauncher', kind: 'warning', okLabel: 'Supprimer', cancelLabel: 'Annuler' },
      );
    } catch { ok = false; }
    if (!ok) return;
    st.deleting = true; render();
    try {
      await deleteOldLauncher(s.path);
      st.deleted = true;
      showToast('Ancien dossier supprimé.');
    } catch (e) {
      showToast(`Suppression impossible : ${String(e)}`, true);
    }
    st.deleting = false; render();
  });
}

async function startImport(): Promise<void> {
  const s = st.scan;
  if (!s) return;
  st.step = 3; st.running = true; st.report = null; render();
  try {
    st.report = await runImport(s, {
      instanceIds: [...st.instanceIds],
      skinFiles: st.importSkins ? s.skins.map(k => k.filename) : [],
      settingKeys: [...st.settingKeys] as ('close_on_launch' | 'default_ram')[],
    });
  } catch (e) {
    st.report = {
      instancesImported: 0, instancesSkipped: [], skinsAdded: 0, skinsTotal: 0, settingsApplied: [],
      errors: [String(e)],
    };
  }
  st.running = false;
  render();
}
