// ============================================================
//  XoeLauncher — components/launchBar.ts
//  Barre de progression globale (bas de fenêtre) — masquée quand on
//  consulte la page détail de l'instance en cours de lancement (celle-ci
//  affiche alors sa propre barre intégrée au-dessus des sous-onglets).
// ============================================================
import {
  subscribeLaunchState, cancelOrTerminateLaunch, getStageDisplayText,
  formatProgressAmount,
} from '../minecraft/launchState';
import type { LaunchUIState } from '../minecraft/launchState';
import { getViewedInstanceId } from '../pageContext';
import { getInstanceById, resolveInstanceImage } from '../instances';
import { appState } from '../state';

const SVG_CANCEL = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
  stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;
const SVG_STOP = `<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>`;
const SVG_CUBE = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"
  stroke-linecap="round" stroke-linejoin="round">
  <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/>
  <polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/>
</svg>`;

let lastState: LaunchUIState | null = null;
let hydratedForInstanceId: string | null = null;

// La barre n'est PAS reconstruite à chaque mise à jour de progression : sa
// structure (icône, zone d'infos, bouton) est construite une seule fois par
// couple (instance, style d'image), puis seuls les textes / la largeur de la
// jauge sont mis à jour en place. Cela évite que l'icône (chargée de façon
// asynchrone) soit remplacée par le fallback à chaque tick de progression, et
// que les animations CSS soient rejouées.
let builtKey = '';
/** Mode actuellement rendu dans la zone d'infos (null = pas encore rendu). */
let infoRunning: boolean | null = null;

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function initBottomLaunchBar(): void {
  // La barre est posée par-dessus la page : on publie sa hauteur (0 si masquée)
  // dans --launch-bar-h pour que les pages qui remplissent l'écran (Console)
  // s'arrêtent juste au-dessus d'elle.
  const bar = document.getElementById('bottom-launch-bar');
  if (bar && typeof ResizeObserver !== 'undefined') {
    const publish = () => bar.parentElement?.style.setProperty('--launch-bar-h', bar.classList.contains('hidden') ? '0px' : `${bar.offsetHeight}px`);
    new ResizeObserver(publish).observe(bar);
    new MutationObserver(publish).observe(bar, { attributes: true, attributeFilter: ['class'] });
    publish();
  }
  subscribeLaunchState(state => {
    lastState = state;
    render(state);
  });
}

export function refreshBottomLaunchBar(): void {
  if (lastState) render(lastState);
}

function resetBar(container: HTMLElement): void {
  container.innerHTML = '';
  builtKey = '';
  infoRunning = null;
  hydratedForInstanceId = null;
}

function buildSkeleton(container: HTMLElement, state: LaunchUIState, modern: boolean): void {
  container.classList.toggle('modern-icon', modern);
  container.innerHTML = `
    <div class="launch-bar-icon ${modern ? 'modern' : 'classic'}" id="launch-bar-icon-wrap">${SVG_CUBE}</div>
    <div class="launch-bar-info" id="launch-bar-info"></div>
    <button class="launch-bar-action-btn" id="launch-bar-action-btn"></button>`;

  container.querySelector('#launch-bar-action-btn')?.addEventListener('click', () => {
    void cancelOrTerminateLaunch();
  });

  hydratedForInstanceId = state.instanceId;
  void hydrateIcon(state.instanceId);
}

/** Reconstruit la zone d'infos + le bouton quand on passe de "téléchargement"
 * à "en cours" (la jauge disparaît) — jamais pendant la progression. */
function buildInfo(container: HTMLElement, state: LaunchUIState, isRunning: boolean): void {
  const info = container.querySelector<HTMLElement>('#launch-bar-info');
  if (info) {
    info.innerHTML = `
      <div class="launch-bar-top-row">
        <span class="launch-bar-instance-name">${escapeHtml(state.instanceName)}</span>
        <span class="launch-bar-stage"></span>
      </div>
      ${!isRunning ? `
        <div class="launch-bar-progress-track">
          <div class="launch-bar-progress-fill"></div>
        </div>
        <div class="launch-bar-bottom-row">
          <span class="launch-bar-bytes"></span>
          <span class="launch-bar-pct"></span>
        </div>` : ''}`;
  }

  const btn = container.querySelector<HTMLElement>('#launch-bar-action-btn');
  if (btn) {
    btn.className = `launch-bar-action-btn ${isRunning ? 'stop' : ''}`;
    btn.title = isRunning ? 'Terminer' : 'Annuler';
    btn.innerHTML = isRunning ? SVG_STOP : SVG_CANCEL;
  }
}

function setText(el: Element | null, text: string): void {
  if (el && el.textContent !== text) el.textContent = text;
}

function patchInfo(container: HTMLElement, state: LaunchUIState, isRunning: boolean): void {
  const stage = container.querySelector('.launch-bar-stage');
  setText(stage, getStageDisplayText(state));
  stage?.classList.toggle('detected', isRunning && state.windowDetected);

  if (isRunning) return;
  const pct = Math.round(state.overallPercent);
  const fill = container.querySelector<HTMLElement>('.launch-bar-progress-fill');
  if (fill) fill.style.width = `${pct}%`;
  setText(container.querySelector('.launch-bar-bytes'), formatProgressAmount(state));
  setText(container.querySelector('.launch-bar-pct'), `${pct}%`);
}

function render(state: LaunchUIState): void {
  const container = document.getElementById('bottom-launch-bar');
  if (!container) return;

  const viewedId = getViewedInstanceId();

  if (!state.active) {
    container.classList.add('hidden');
    resetBar(container);
    return;
  }

  // Page détail de l'instance en cours : on masque simplement la barre sans la
  // détruire, pour retrouver l'icône déjà chargée en la ré-affichant.
  if (viewedId !== null && viewedId === state.instanceId) {
    container.classList.add('hidden');
    return;
  }

  const isRunning = state.status === 'running';
  const modern = appState.instancesImageStyle === 'modern';
  const key = `${state.instanceId}|${modern}`;

  // `container` peut avoir été recréé (ex: remontage de la page) : si son
  // contenu a disparu, on force la reconstruction.
  if (builtKey !== key || !container.querySelector('#launch-bar-info')) {
    buildSkeleton(container, state, modern);
    builtKey = key;
    infoRunning = null;
  }
  if (infoRunning !== isRunning) {
    buildInfo(container, state, isRunning);
    infoRunning = isRunning;
  }

  container.classList.remove('hidden');
  patchInfo(container, state, isRunning);
}

async function hydrateIcon(instanceId: string | null): Promise<void> {
  if (!instanceId) return;
  const instance = getInstanceById(instanceId);
  if (!instance?.icon) return;

  const dataUrl = await resolveInstanceImage(instance.icon);
  if (!dataUrl) return;

  if (hydratedForInstanceId !== instanceId) return;
  const wrap = document.getElementById('launch-bar-icon-wrap');
  if (!wrap) return;

  const pixelated = instance.pixelated !== false;
  const pos = instance.iconPosition ?? { x: 50, y: 50 };
  wrap.innerHTML = `<img src="${dataUrl}" alt=""
    style="image-rendering:${pixelated ? 'pixelated' : 'auto'};object-position:${pos.x}% ${pos.y}%" />`;
}
