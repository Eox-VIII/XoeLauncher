// ============================================================
//  XoeLauncher — main.ts  (routeur principal)
// ============================================================
import '@fontsource/oxanium/300.css';
import '@fontsource/oxanium/400.css';
import '@fontsource/oxanium/500.css';
import '@fontsource/oxanium/600.css';
import '@fontsource/oxanium/700.css';
import '@fontsource/oxanium/800.css';
import './components/dropdown';
import './components/tooltip';
import { renderNews, initNews, disposeNews } from './pages/news';
import { renderGallery, initGallery, disposeGallery } from './pages/gallery';
import './lockdown';

// URL résolue par Vite : le fichier est copié dans le build (un chemin /src/... en dur ne marche qu'en dev).
const LOGO_URL = new URL('./assets/icon.ico', import.meta.url).href;

import { loadConfig }                           from './config';
import { appState }                             from './state';
import { refreshAllAccounts }                   from './auth';
import { isOffline, onConnectivityChange }      from './network';
import { removeHomeBackground } from './homeBackground';
import { renderHome, initHome }                 from './pages/home';
import { renderSettings, bindSettings, applyUIScale } from './pages/settings';
import { renderAccounts, initAccounts, disposeAccounts } from './pages/accounts';
import { renderInstances, initInstances } from './pages/instances';
import { renderModrinth, initModrinth, disposeModrinth } from './pages/modrinth';
import { renderConsole, initConsole, disposeConsole } from './pages/console';
import { renderAbout, initAbout } from './pages/about';
import { renderInstanceDefaults, initInstanceDefaults, disposeInstanceDefaults, canLeaveInstanceDefaults } from './pages/instanceDefaults';
import './console/consoleStore';
import { initBottomLaunchBar, refreshBottomLaunchBar } from './components/launchBar';
import { setViewedInstanceId } from './pageContext';
import { startSkinPreload, unloadSkinCache, resumeSkinPreloadOnFocus } from './skinCache';
import { getCurrentWindow }                     from '@tauri-apps/api/window';


// ─── Icônes sidebar ──────────────────────────────────────────

const SVG = {
  home: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
           stroke-linecap="round" stroke-linejoin="round">
    <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>
    <polyline points="9 22 9 12 15 12 15 22"/>
  </svg>`,
  user: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
           stroke-linecap="round" stroke-linejoin="round">
    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/>
    <circle cx="12" cy="7" r="4"/>
  </svg>`,
  layers: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
             stroke-linecap="round" stroke-linejoin="round">
    <polygon points="12 2 2 7 12 12 22 7 12 2"/>
    <polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>
  </svg>`,
  terminal: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
             stroke-linecap="round" stroke-linejoin="round">
    <polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>
  </svg>`,
  settings: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
               stroke-linecap="round" stroke-linejoin="round">
    <circle cx="12" cy="12" r="3"/>
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06
      a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09
      A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83
      l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09
      A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83
      l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09
      a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83
      l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09
      a1.65 1.65 0 0 0-1.51 1z"/>
  </svg>`,
  modrinth: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
             stroke-linecap="round" stroke-linejoin="round">
    <path d="M12 3v12"/><polyline points="7 11 12 16 17 11"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>
  </svg>`,
  news: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
             stroke-linecap="round" stroke-linejoin="round">
    <path d="M4 4h13a2 2 0 0 1 2 2v14H6a2 2 0 0 1-2-2V4z"/><path d="M19 8h1a1 1 0 0 1 1 1v9a2 2 0 0 1-2 2"/>
    <line x1="8" y1="8" x2="15" y2="8"/><line x1="8" y1="12" x2="15" y2="12"/><line x1="8" y1="16" x2="12" y2="16"/>
  </svg>`,
  gallery: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
             stroke-linecap="round" stroke-linejoin="round">
    <rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>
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
};

// ─── Sidebar ─────────────────────────────────────────────────

function renderSidebar(activePage: string): string {
  const item = (page: string, icon: string, label: string) => `
    <div class="nav-item ${activePage === page ? 'active' : ''}" data-page="${page}">
      <span class="nav-icon">${icon}</span>
      <span class="nav-label">${label}</span>
    </div>`;

  return `
    <aside class="sidebar">
      <div class="sb-header">
        <img src="${LOGO_URL}" class="sb-logo" alt="XoeLauncher" />
        <div class="sb-brand">
          <span class="sb-name">XoeLauncher</span>
          <span class="sb-version">v2.1.0</span>
        </div>
      </div>
      <nav class="sb-nav">
        ${item('home',      SVG.home,   'Accueil')}
        ${item('accounts',  SVG.user,   'Comptes')}
        ${item('instances', SVG.layers, 'Instances')}
        ${item('gallery',   SVG.gallery, 'Galerie')}
        ${item('modrinth',  SVG.modrinth, 'Modrinth')}
        ${item('news',      SVG.news, 'Actualités')}
        ${item('console',   SVG.terminal, 'Console')}
      </nav>
      <div class="sb-nav-bottom">
        <div class="offline-banner ${isOffline() ? 'visible' : ''}" id="sidebar-offline-banner">
          ${SVG.offline}
          <span class="offline-banner-text">Hors-ligne</span>
        </div>
        ${item('settings', SVG.settings, 'Paramètres')}
      </div>
    </aside>`;
}

// ─── Navigation ──────────────────────────────────────────────

let currentPage = 'home';

async function navigateTo(page: string): Promise<void> {
  // Libère la page qu'on quitte (viewer 3D WebGL, timers…). Se base sur la page
  // actuellement affichée — y compris si on recharge le même onglet.
  if (currentPage === 'defaults' && page !== 'defaults') {
    if (!(await canLeaveInstanceDefaults())) return;
    disposeInstanceDefaults();
  }
  if (currentPage === 'accounts') disposeAccounts();
  if (currentPage === 'console')  disposeConsole();
  if (currentPage === 'modrinth') disposeModrinth();
  if (currentPage === 'news')     disposeNews();
  if (currentPage === 'gallery')  disposeGallery();

  currentPage = page;
  removeHomeBackground();   // ré-appliqué par initHome() si on arrive sur l'Accueil

  // La barre de progression du bas doit se réévaluer à chaque navigation :
  // si on quitte l'onglet Instances (ou qu'on quitte la page détail d'une
  // instance), le contexte "page actuellement vue" change.
  if (page !== 'instances') setViewedInstanceId(null);

  // Re-render la sidebar
  const sidebarEl = document.querySelector<HTMLElement>('.sidebar');
  if (sidebarEl) {
    const tmp = document.createElement('div');
    tmp.innerHTML = renderSidebar(page === 'defaults' || page === 'about' ? 'settings' : page);
    sidebarEl.replaceWith(tmp.firstElementChild!);
  }

  // La navigation doit être utilisable IMMÉDIATEMENT, sans attendre la fin du
  // chargement de la page (ex: aperçus de skins) : on lie les clics de la
  // nouvelle sidebar avant tout `await`.
  bindNavigation();

  const main = document.getElementById('main-content');
  if (!main) return;

  switch (page) {
    case 'accounts':
      main.innerHTML = renderAccounts();
      await initAccounts();
      break;
    case 'instances':
      main.innerHTML = renderInstances();
      await initInstances();
      break;
    case 'gallery':
      main.innerHTML = renderGallery();
      await initGallery();
      break;
    case 'modrinth':
      main.innerHTML = renderModrinth();
      await initModrinth();
      break;
    case 'news':
      main.innerHTML = renderNews();
      await initNews();
      break;
    case 'console':
      main.innerHTML = renderConsole();
      initConsole();
      break;
    case 'defaults':
      main.innerHTML = renderInstanceDefaults();
      initInstanceDefaults();
      break;
    case 'about':
      main.innerHTML = renderAbout();
      initAbout();
      break;
    case 'settings':
      main.innerHTML = renderSettings();
      bindSettings();
      break;
    default:
      main.innerHTML = renderHome();
      await initHome();
  }

  refreshBottomLaunchBar();
}

function bindNavigation(): void {
  document.querySelectorAll<HTMLElement>('.nav-item').forEach(item => {
    item.addEventListener('click', () => navigateTo(item.dataset['page'] ?? 'home'));
  });
}

// ─── Init ─────────────────────────────────────────────────────

window.addEventListener('resize', () => applyUIScale(appState.uiScale));

// Navigation demandée par un autre module (ex : bascule automatique vers la Console).
window.addEventListener('xoe:navigate', e => {
  const page = (e as CustomEvent<string>).detail;
  if (page) void navigateTo(page);
});

async function mount(): Promise<void> {
  await loadConfig();

  // Rafraîchit tous les tokens Microsoft AVANT de construire l'UI (si activé
  // dans les Paramètres → Lancement), pour que "Bienvenue, <pseudo>" et le skin
  // soient corrects dès la première frame visible — la fenêtre reste cachée
  // pendant ce temps (voir tauri.conf.json: "visible": false).
  // Sécurité : si le réseau est lent/absent, on n'attend pas plus de 6s
  // pour éviter que la fenêtre reste invisible indéfiniment.
  if (appState.refreshAccountsOnLaunch) {
    await Promise.race([
      refreshAllAccounts(),
      new Promise<void>(resolve => setTimeout(resolve, 6000)),
    ]);
  }

  const wrapper = document.getElementById('app-wrapper');
  if (!wrapper) return;

  wrapper.innerHTML = `
    <div id="app">
      ${renderSidebar(currentPage)}
      <div class="main-area">
        <main class="main" id="main-content">
          ${renderHome()}
        </main>
        <div id="bottom-launch-bar" class="bottom-launch-bar hidden"></div>
      </div>
    </div>`;

  applyUIScale(appState.uiScale);
  bindNavigation();
  initBottomLaunchBar();
  await initHome();

  // Met à jour le bandeau hors-ligne de la sidebar à chaque changement de
  // connectivité — la sidebar étant recréée à chaque navigation, on cible
  // l'élément par id à chaque appel plutôt que de garder une référence figée.
  onConnectivityChange(offline => {
    document.getElementById('sidebar-offline-banner')?.classList.toggle('visible', offline);
    document.getElementById('accounts-offline-banner')?.classList.toggle('visible', offline);
  });

  // Tout est prêt — on affiche enfin la fenêtre (était cachée au lancement).
  try {
    const win = getCurrentWindow();
    await win.show();
    await win.setFocus();
  } catch (e) {
    console.warn("Impossible d'afficher la fenêtre via Tauri API :", e);
  }

  // Charge la liste de skins en arrière-plan dès que le launcher est affiché
  // (quel que soit l'onglet) : elle sera prête quand on ouvrira Comptes, et
  // elle reste chargée tant que l'interface est là. Le chargement cède sans
  // cesse la main à l'interface (voir skinCache.ts).
  startSkinPreload();

  // Interface de retour (ex: fenêtre ré-affichée depuis l'icône de la zone de
  // notification pendant qu'un jeu tourne) : on recharge ce qui a été déchargé.
  window.addEventListener('focus', resumeSkinPreloadOnFocus);

  // Launcher fermé / page déchargée : libère les aperçus.
  window.addEventListener('pagehide', unloadSkinCache);
}

mount();
