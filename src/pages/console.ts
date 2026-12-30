// ============================================================
//  XoeLauncher — pages/console.ts
//  Onglet principal « Console » : sortie du jeu + traces du launcher.
// ============================================================
import { invoke } from '@tauri-apps/api/core';
import {
  LOG_TYPES, clearConsole, formatTime, getEntries, subscribeConsole, toLogText,
  type LogEntry, type LogType,
} from '../console/consoleStore';
import { showToast } from '../toast';

/** Nombre maximal de lignes affichées dans le DOM (le journal complet reste exportable). */
const MAX_DOM_LINES = 4000;
const STICK_THRESHOLD_PX = 40;

/** Filtres actifs : conservés entre deux visites de la page. */
const activeTypes = new Set<LogType>(LOG_TYPES);

let unsubscribe: (() => void) | null = null;
let rafId: number | null = null;
let pending: LogEntry[] = [];
let needFullRender = false;

const SVG = {
  trash: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>`,
  download: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`,
};

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function entryHtml(e: LogEntry): string {
  if (e.kind === 'sep') {
    return `<div class="console-sep ${e.sep}" data-id="${e.id}"><span class="console-sep-line"></span><span class="console-sep-text">${e.sep === 'start' ? '▶' : '■'} ${escapeHtml(e.text)}</span><span class="console-sep-line"></span></div>`;
  }
  const sev = e.type === 'LAUNCHER' && e.sev && e.sev !== 'info' ? ` sev-${e.sev}` : '';
  return `<div class="console-line t-${e.type.toLowerCase()}${sev}" data-id="${e.id}" data-type="${e.type}">`
    + `<span class="console-time">${formatTime(e.ts)}</span>`
    + `<span class="console-badge">${e.type}</span>`
    + `<span class="console-text">${escapeHtml(e.text) || '&nbsp;'}</span></div>`;
}

const visible = (e: LogEntry): boolean => e.kind === 'sep' || activeTypes.has(e.type);

function countByType(): Record<LogType, number> {
  const c: Record<LogType, number> = { LAUNCHER: 0, INFO: 0, WARN: 0, ERROR: 0, DEBUG: 0 };
  for (const e of getEntries()) if (e.kind === 'line') c[e.type]++;
  return c;
}

export function renderConsole(): string {
  const counts = countByType();
  return `
    <div class="console-page">
      <div class="console-header">
        <div>
          <p class="page-eyebrow">Journal</p>
          <h1>Console</h1>
        </div>
        <div class="console-actions">
          <button class="console-btn" id="console-clear">${SVG.trash}<span>Effacer</span></button>
          <button class="console-btn primary" id="console-download">${SVG.download}<span>Télécharger (.log)</span></button>
        </div>
      </div>

      <div class="console-filters" id="console-filters">
        ${LOG_TYPES.map(t => `
          <button class="console-filter t-${t.toLowerCase()} ${activeTypes.has(t) ? 'active' : ''}" data-type="${t}">
            ${t}<span class="console-filter-count" data-count="${t}">${counts[t]}</span>
          </button>`).join('')}
      </div>

      <div class="console-output" id="console-output" tabindex="0"></div>
    </div>`;
}

export function initConsole(): void {
  disposeConsole();
  fullRender(true);

  document.getElementById('console-clear')?.addEventListener('click', () => clearConsole());
  document.getElementById('console-download')?.addEventListener('click', () => { void downloadLog(); });

  document.querySelectorAll<HTMLElement>('.console-filter').forEach(btn => {
    btn.addEventListener('click', () => {
      const t = btn.dataset['type'] as LogType;
      if (activeTypes.has(t)) activeTypes.delete(t); else activeTypes.add(t);
      btn.classList.toggle('active', activeTypes.has(t));
      fullRender(false);
    });
  });

  unsubscribe = subscribeConsole(added => {
    if (added === null) needFullRender = true; else pending.push(...added);
    if (rafId === null) rafId = requestAnimationFrame(flush);
  });
}

export function disposeConsole(): void {
  unsubscribe?.();
  unsubscribe = null;
  if (rafId !== null) cancelAnimationFrame(rafId);
  rafId = null;
  pending = [];
  needFullRender = false;
}

function isAtBottom(el: HTMLElement): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight <= STICK_THRESHOLD_PX;
}

function updateCounts(): void {
  const counts = countByType();
  document.querySelectorAll<HTMLElement>('.console-filter-count').forEach(el => {
    el.textContent = String(counts[el.dataset['count'] as LogType] ?? 0);
  });
}

function fullRender(scrollToEnd: boolean): void {
  const out = document.getElementById('console-output');
  if (!out) return;
  const stick = scrollToEnd || isAtBottom(out);
  const all = getEntries().filter(visible);
  const shown = all.slice(-MAX_DOM_LINES);
  if (shown.length === 0) {
    out.innerHTML = `<div class="console-empty">${getEntries().length === 0
      ? 'Aucune sortie pour le moment. Lancez une instance : le journal du launcher et la sortie du jeu apparaîtront ici.'
      : 'Aucune ligne ne correspond aux filtres sélectionnés.'}</div>`;
  } else {
    out.innerHTML = (all.length > shown.length
      ? `<div class="console-empty">… ${all.length - shown.length} lignes plus anciennes masquées (le fichier téléchargé les contient toutes)</div>` : '')
      + shown.map(entryHtml).join('');
  }
  updateCounts();
  if (stick) out.scrollTop = out.scrollHeight;
}

function flush(): void {
  rafId = null;
  const out = document.getElementById('console-output');
  if (!out) { pending = []; needFullRender = false; return; }
  if (needFullRender) {
    needFullRender = false;
    pending = [];
    fullRender(false);
    return;
  }
  const batch = pending.filter(visible);
  pending = [];
  updateCounts();
  if (batch.length === 0) return;

  const stick = isAtBottom(out);
  out.querySelector('.console-empty')?.remove();
  out.insertAdjacentHTML('beforeend', batch.map(entryHtml).join(''));
  while (out.childElementCount > MAX_DOM_LINES) out.firstElementChild?.remove();
  if (stick) out.scrollTop = out.scrollHeight;
}

async function downloadLog(): Promise<void> {
  if (getEntries().length === 0) { showToast('La console est vide.', true); return; }
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const name = `xoelauncher-console-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.log`;
  try {
    const saved = await invoke<boolean>('save_console_log', { defaultName: name, content: toLogText() });
    if (!saved) return;
    showToast('Console enregistrée.');
  } catch (e) {
    console.warn('Échec de l\'export de la console :', e);
    showToast('Impossible d\'enregistrer la console.', true);
  }
}
