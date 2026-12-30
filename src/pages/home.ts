// ============================================================
//  XoeLauncher — pages/home.ts
// ============================================================
import { getSelectedAccount } from '../state';
import { loadInstances, getAggregateStats, resolveInstanceImage, onInstancesChanged } from '../instances';
import { subscribeLaunchState, startLaunch, getLaunchState } from '../minecraft/launchState';
import { accountToLaunchAccount } from '../minecraft/launcher';
import { showToast } from '../toast';
import type { Instance, ModLoader } from '../types';
import { requestInstanceOpen, requestNewsOpen } from '../pageContext';
import { appState } from '../state';
import { getNews, onNewsChanged, newsRefreshedAt, refreshNews } from '../news/api';
import { matchesFilters, sortArticles, type NewsFilters } from '../news/filters';
import { tagsHtml, fullDateFr } from './newsArticle';
import { loaderIcon } from '../modrinth/loaderIcons';
import { applyHomeBackground } from '../homeBackground';

const SVG = {
  clock: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>
  </svg>`,
  rocket: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
    <path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/>
    <path d="M12 15l-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/>
    <path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>
  </svg>`,
  cube: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
    <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/>
    <polyline points="3.27 6.96 12 12.01 20.73 6.96"/>
    <line x1="12" y1="22.08" x2="12" y2="12"/>
  </svg>`,
  play: `<svg viewBox="0 0 24 24"><polygon points="5 3 19 12 5 21 5 3"/></svg>`,
};

const LOADER_LABELS: Record<ModLoader, string> = {
  vanilla: 'Vanilla', fabric: 'Fabric', forge: 'Forge', quilt: 'Quilt', neoforge: 'NeoForge',
};

let currentLastInstance: Instance | null = null;
let unsubscribe: (() => void) | null = null;
let unsubscribeInstances: (() => void) | null = null;
/** Clé de l'icône actuellement affichée — évite de la recharger si rien n'a changé. */
let renderedIconKey = '';

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Format compact pour la carte de statistique (ex: "45m", "12h"). */
function formatPlayTimeShort(minutes: number): string {
  if (!minutes || minutes <= 0) return '0m';
  if (minutes < 60) return `${Math.round(minutes)}m`;
  return `${Math.round(minutes / 60)}h`;
}

function versionLineOf(inst: Instance | null): string {
  if (!inst) return 'Aucune instance jouée récemment';
  return inst.modLoader === 'vanilla'
    ? escapeHtml(inst.minecraftVersion)
    : `${escapeHtml(inst.minecraftVersion)} · <span class="inline-loader">${loaderIcon(inst.modLoader, 'mr-mask-sm')}${LOADER_LABELS[inst.modLoader]}</span>`;
}

function iconKeyOf(inst: Instance | null): string {
  if (!inst?.icon) return '';
  const pos = inst.iconPosition ?? { x: 50, y: 50 };
  return `${inst.icon}|${inst.pixelated !== false}|${pos.x},${pos.y}`;
}

export function renderHome(): string {
  const account = getSelectedAccount();
  const playerName = account?.username ?? 'Joueur';
  const { totalPlayTimeMinutes, totalLaunches, lastPlayedInstance } = getAggregateStats();
  currentLastInstance = lastPlayedInstance;
  renderedIconKey = iconKeyOf(lastPlayedInstance);

  const versionLine = versionLineOf(lastPlayedInstance);

  return `
    <div class="welcome">
      <p class="welcome-eyebrow">Tableau de bord</p>
      <h1 class="welcome-title">Bienvenue, <span class="player">${escapeHtml(playerName)}</span></h1>
    </div>

    <div class="section">
      <p class="section-label">Statistiques</p>
      <div class="stats-row">
        <div class="stat-card">
          <div class="stat-icon-wrap">${SVG.clock}</div>
          <div class="stat-val" id="home-stat-playtime">${formatPlayTimeShort(totalPlayTimeMinutes)}</div>
          <div class="stat-lbl">Temps de jeu</div>
        </div>
        <div class="stat-card">
          <div class="stat-icon-wrap">${SVG.rocket}</div>
          <div class="stat-val" id="home-stat-launches">${totalLaunches}</div>
          <div class="stat-lbl">Lancements</div>
        </div>
      </div>
    </div>

    <div class="section">
      <p class="section-label">Dernière instance jouée</p>
      <div class="instance-card" id="home-last-instance-card">
        <div class="instance-icon" id="home-last-instance-icon">${SVG.cube}</div>
        <div class="instance-info">
          <div class="instance-name" id="home-last-instance-name">${lastPlayedInstance ? escapeHtml(lastPlayedInstance.name) : 'Aucune instance'}</div>
          <div class="instance-sub" id="home-last-instance-sub">${versionLine}</div>
        </div>
        <button class="instance-play" id="home-play-btn" title="Jouer" ${!lastPlayedInstance ? 'disabled' : ''}>
          ${SVG.play}
        </button>
      </div>
    </div>

    ${appState.homeNews.enabled ? `
    <div class="section">
      <p class="section-label">Dernière actualité</p>
      <div id="home-news">${newsCardHtml()}</div>
    </div>` : ''}`;
}

/** Article le plus récent correspondant aux filtres choisis dans les Paramètres. */
function newsCardHtml(): string {
  const f = appState.homeNews as NewsFilters;
  const a = sortArticles(getNews().filter(x => matchesFilters(x, f)), 'date-desc')[0];
  if (!a) {
    return `<div class="home-news"><div class="home-news-empty">${getNews().length === 0 ? 'Chargement des actualités…' : 'Aucun article ne correspond aux filtres choisis dans les Paramètres.'}</div></div>`;
  }
  return `
    <div class="home-news" data-news="${escapeHtml(a.id)}">
      <div class="home-news-img" ${a.image ? `style="background-image:url('${escapeHtml(a.image)}')"` : ''}></div>
      <div class="home-news-info">
        <div class="home-news-title">${escapeHtml(a.title)}</div>
        <div class="nw-tags">${tagsHtml(a)}</div>
        <div class="home-news-date">${escapeHtml(fullDateFr(a.date))}</div>
      </div>
    </div>`;
}

let unsubscribeNews: (() => void) | null = null;

function bindHomeNews(): void {
  unsubscribeNews?.(); unsubscribeNews = null;
  const box = document.getElementById('home-news');
  if (!box) return;
  box.addEventListener('click', e => {
    const card = (e.target as HTMLElement).closest<HTMLElement>('[data-news]');
    if (!card) return;
    requestNewsOpen(card.dataset['news']!);
    window.dispatchEvent(new CustomEvent('xoe:navigate', { detail: 'news' }));
  });
  unsubscribeNews = onNewsChanged(() => {
    const el = document.getElementById('home-news');
    if (el) el.innerHTML = newsCardHtml(); else unsubscribeNews?.();
  });
  if (Date.now() - newsRefreshedAt() > 5 * 60_000 || getNews().length === 0) void refreshNews();
}

async function hydrateLastInstanceIcon(): Promise<void> {
  if (!currentLastInstance?.icon) return;
  const iconEl = document.getElementById('home-last-instance-icon');
  if (!iconEl) return;
  const dataUrl = await resolveInstanceImage(currentLastInstance.icon);
  if (!dataUrl || !iconEl.isConnected) return;
  const pixelated = currentLastInstance.pixelated !== false;
  const pos = currentLastInstance.iconPosition ?? { x: 50, y: 50 };
  iconEl.innerHTML = `<img src="${dataUrl}" alt=""
    style="width:100%;height:100%;object-fit:cover;border-radius:inherit;
    image-rendering:${pixelated ? 'pixelated' : 'auto'};object-position:${pos.x}% ${pos.y}%" />`;
}

function updatePlayButtonState(): void {
  const btn = document.getElementById('home-play-btn') as HTMLButtonElement | null;
  if (!btn) return;
  if (!currentLastInstance) { btn.disabled = true; return; }
  const launch = getLaunchState();
  const locked = launch.active && launch.instanceId !== currentLastInstance.id;
  btn.disabled = locked;
  btn.title = locked ? `${launch.instanceName} est déjà en cours` : 'Jouer';
}

function setHtmlById(id: string, html: string): void {
  const el = document.getElementById(id);
  if (el && el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; }
}

function setTextById(id: string, text: string): void {
  const el = document.getElementById(id);
  if (el && el.textContent !== text) el.textContent = text;
}

/**
 * Met à jour EN PLACE les informations de l'accueil (temps de jeu, lancements,
 * dernière instance jouée) quand une instance change, sans recharger l'onglet :
 * seuls les textes concernés (et l'icône si elle a changé) sont modifiés.
 * Sans effet si l'utilisateur n'est pas sur l'accueil.
 */
function refreshHomeLive(): void {
  if (!document.getElementById('home-last-instance-card')) return;

  const { totalPlayTimeMinutes, totalLaunches, lastPlayedInstance } = getAggregateStats();
  currentLastInstance = lastPlayedInstance;

  setTextById('home-stat-playtime', formatPlayTimeShort(totalPlayTimeMinutes));
  setTextById('home-stat-launches', String(totalLaunches));
  setTextById('home-last-instance-name', lastPlayedInstance ? lastPlayedInstance.name : 'Aucune instance');
  setHtmlById('home-last-instance-sub', versionLineOf(lastPlayedInstance));

  const iconKey = iconKeyOf(lastPlayedInstance);
  if (iconKey !== renderedIconKey) {
    renderedIconKey = iconKey;
    const iconEl = document.getElementById('home-last-instance-icon');
    if (iconEl) {
      iconEl.innerHTML = SVG.cube;   // repli, remplacé dès que l'image est chargée
      void hydrateLastInstanceIcon();
    }
  }

  updatePlayButtonState();
}

async function handleHomePlayClick(): Promise<void> {
  if (!currentLastInstance || getLaunchState().active) return;

  const account = getSelectedAccount();
  if (!account) {
    showToast('Sélectionnez un compte dans l\'onglet Comptes avant de jouer.', true);
    return;
  }

  try {
    const launchAccount = await accountToLaunchAccount(account);
    await startLaunch(currentLastInstance, launchAccount);
  } catch (e) {
    showToast(`Erreur au lancement : ${e instanceof Error ? e.message : String(e)}`, true);
  }
}

/** Recharge les instances depuis le disque et rafraîchit stats + dernière
 * instance jouée — appelé à chaque entrée sur l'onglet Accueil pour refléter
 * les sessions de jeu les plus récentes. */
export async function initHome(): Promise<void> {
  // Si le cache d'instances est déjà chargé (onglet Instances visité), un
  // rechargement est peu coûteux et garantit des stats à jour (temps de jeu,
  // dernière session) même si une partie vient de se terminer.
  await loadInstances();

  const main = document.getElementById('main-content');
  if (main) main.innerHTML = renderHome();

  document.getElementById('home-last-instance-card')?.addEventListener('click', e => {
    if ((e.target as HTMLElement).closest('#home-play-btn')) return;
    if (!currentLastInstance) return;
    requestInstanceOpen(currentLastInstance.id, 'overview');
    window.dispatchEvent(new CustomEvent('xoe:navigate', { detail: 'instances' }));
  });

  document.getElementById('home-play-btn')?.addEventListener('click', () => {
    void handleHomePlayClick();
  });

  void hydrateLastInstanceIcon();
  updatePlayButtonState();
  bindHomeNews();
  void applyHomeBackground();

  unsubscribe?.();
  unsubscribe = subscribeLaunchState(() => updatePlayButtonState());

  // Mise à jour en direct des stats / de la dernière instance jouée tant que
  // l'utilisateur reste sur l'accueil (ex: une partie se termine, un lancement
  // démarre) — sans re-rendre tout l'onglet.
  unsubscribeInstances?.();
  unsubscribeInstances = onInstancesChanged(() => refreshHomeLive());
}
