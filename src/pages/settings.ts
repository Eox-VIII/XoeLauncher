// ============================================================
//  XoeLauncher — pages/settings.ts
// ============================================================
import { appState, setState } from '../state';
import { saveConfig } from '../config';
import { openOldImportWizard } from './oldImportWizard';
import { filterControlsHtml, bindFilterControls } from '../news/filterUi';
import { getNews } from '../news/api';
import { open as openFileDialog } from '@tauri-apps/plugin-dialog';
import { setHomeBackground, clearHomeBackground, homeBackgroundUrl, styleHomeBackground } from '../homeBackground';
import { showToast } from '../toast';
import { knownVersions, type NewsFilters } from '../news/filters';

const SVG = {
  loader: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
    <line x1="12" y1="2" x2="12" y2="6"/><line x1="12" y1="18" x2="12" y2="22"/>
    <line x1="4.93" y1="4.93" x2="7.76" y2="7.76"/><line x1="16.24" y1="16.24" x2="19.07" y2="19.07"/>
    <line x1="2" y1="12" x2="6" y2="12"/><line x1="18" y1="12" x2="22" y2="12"/>
    <line x1="4.93" y1="19.07" x2="7.76" y2="16.24"/><line x1="16.24" y1="7.76" x2="19.07" y2="4.93"/>
  </svg>`,
  zap: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
    <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>
  </svg>`,
  power: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
    <path d="M18.36 6.64a9 9 0 1 1-12.73 0"/><line x1="12" y1="2" x2="12" y2="12"/>
  </svg>`,
  minimize: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
    <rect x="3" y="3" width="18" height="18" rx="2"/><line x1="8" y1="12" x2="16" y2="12"/>
  </svg>`,
  window: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
    <rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/>
  </svg>`,
};

export function scaleFromSlider(v: number): number { return 0.8 + (v - 1) * 0.2; }
function sliderPct(v: number): string        { return `${((v - 1) / 2) * 100}%`; }

export function applyUIScale(v: number): void {
  const scale = scaleFromSlider(v);
  const app   = document.getElementById('app');
  if (!app) return;
  const w = window.innerWidth  / scale;
  const h = window.innerHeight / scale;
  app.style.width     = `${w}px`;
  app.style.height    = `${h}px`;
  app.style.transform = `scale(${scale})`;
}

export function renderSettings(): string {
  const pct    = sliderPct(appState.uiScale);
  const pctNum = Math.round(scaleFromSlider(appState.uiScale) * 100);

  const launchOption = (
    id: 'loading' | 'instant',
    icon: string,
    title: string,
    desc: string,
  ) => `
    <div class="launch-option ${appState.launchMode === id ? 'selected' : ''}" data-launch="${id}">
      <div class="launch-icon">${icon}</div>
      <div class="launch-option-text">
        <div class="launch-option-title">${title}</div>
        <div class="launch-option-desc">${desc}</div>
      </div>
      <div class="launch-radio"><div class="launch-radio-dot"></div></div>
    </div>`;

  const postLaunchOption = (
    id: 'close' | 'background' | 'keep_open',
    icon: string,
    title: string,
    desc: string,
  ) => `
    <div class="launch-option ${appState.postLaunchBehavior === id ? 'selected' : ''}" data-post-launch="${id}">
      <div class="launch-icon">${icon}</div>
      <div class="launch-option-text">
        <div class="launch-option-title">${title}</div>
        <div class="launch-option-desc">${desc}</div>
      </div>
      <div class="launch-radio"><div class="launch-radio-dot"></div></div>
    </div>`;

  return `
    <div class="settings-page">
      <div class="settings-header">
        <p class="page-eyebrow">Configuration</p>
        <h1>Paramètres</h1>
      </div>

      <button class="defaults-entry" id="open-instance-defaults">
        <span class="defaults-entry-icon"><svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg></span>
        <span class="defaults-entry-text">
          <span class="defaults-entry-title" style="display:block">Options par défaut des instances et du jeu</span>
          <span class="defaults-entry-desc" style="display:block">RAM, options de Minecraft, touches, configuration des mods : appliqués à chaque nouvelle instance.</span>
        </span>
        <span class="defaults-entry-arrow">›</span>
      </button>

      <div class="settings-group">
        <p class="settings-group-label">Interface</p>
        <div class="settings-card">
          <div class="settings-row">
            <div class="settings-info">
              <div class="settings-title">Taille de l'interface</div>
              <div class="settings-desc">
                Ajuste le zoom global du launcher.<br>
                La valeur par défaut est <strong>2</strong>.
              </div>
              <div class="zoom-preview">
                <div class="zoom-dot"></div>
                <span id="zoom-preview-text">Zoom actuel : ${pctNum}%</span>
              </div>
            </div>
            <div class="slider-wrap">
              <span class="slider-val" id="scale-val">${appState.uiScale.toFixed(1)}</span>
              <input type="range" class="ui-slider" id="ui-scale-slider"
                min="1" max="3" step="0.1"
                value="${appState.uiScale}"
                style="--pct: ${pct}" />
              <div class="slider-ticks"><span>1</span><span>2</span><span>3</span></div>
            </div>
          </div>
        </div>
      </div>

      <div class="settings-group">
        <p class="settings-group-label">Lancement</p>
        <div class="settings-card">
          <div class="settings-info">
            <div class="settings-title">Option de lancement</div>
            <div class="settings-desc">Choisissez comment le launcher s'affiche au démarrage.</div>
          </div>
          <div class="launch-options">
            ${launchOption('loading', SVG.loader, 'Chargement',
              "Affiche une petite fenêtre avec le logo et un indicateur de chargement pendant le démarrage.")}
            ${launchOption('instant', SVG.zap, 'Instantané',
              "Ouvre directement le launcher sans fenêtre intermédiaire.")}
          </div>
        </div>

        <div class="settings-card">
          <div class="settings-row">
            <div class="settings-info">
              <div class="settings-title">Rafraîchir les comptes au lancement</div>
              <div class="settings-desc">
                Actualise automatiquement les tokens de tous les comptes Microsoft
                à chaque démarrage du launcher.
              </div>
            </div>
            <button class="toggle-switch ${appState.refreshAccountsOnLaunch ? 'on' : ''}"
                    id="toggle-refresh-launch" role="switch"
                    aria-checked="${appState.refreshAccountsOnLaunch}">
              <span class="toggle-knob"></span>
            </button>
          </div>
        </div>
      </div>

      <div class="settings-group">
        <p class="settings-group-label">Après le lancement d'un jeu</p>
        <div class="settings-card">
          <div class="settings-info">
            <div class="settings-title">Comportement du launcher</div>
            <div class="settings-desc">Choisissez ce qui se passe une fois qu'une instance a démarré.</div>
          </div>
          <div class="launch-options">
            ${postLaunchOption('close', SVG.power, 'Fermer le launcher',
              'Ferme complètement XoeLauncher dès que le jeu démarre.')}
            ${postLaunchOption('background', SVG.minimize, 'Mettre en arrière-plan',
              "Masque l'interface, mais le launcher continue de tourner (icône dans la zone de notification pour la rouvrir).")}
            ${postLaunchOption('keep_open', SVG.window, 'Garder ouvert',
              "Le launcher reste affiché normalement pendant que le jeu tourne.")}
          </div>
        </div>
      </div>

      <div class="settings-group">
        <p class="settings-group-label">Données</p>
        <div class="settings-card">
          <div class="settings-import-row">
            <div class="settings-info">
              <div class="settings-title">Importer les données de l'ancien XoeLauncher</div>
              <div class="settings-desc">Reprenez vos instances, skins et paramètres compatibles depuis le dossier <code>.xoelauncher</code> de l'ancienne version.</div>
            </div>
            <button class="btn-ghost" id="open-old-import" style="width:auto;white-space:nowrap">Importer…</button>
          </div>
        </div>
      </div>

      <div class="settings-group">
        <p class="settings-group-label">Fond d'écran de l'Accueil</p>
        <div class="settings-card">
          <div class="settings-info">
            <div class="settings-title">Image de fond</div>
            <div class="settings-desc">Affiche une image derrière l'onglet Accueil, qui se fond dans le dégradé bleu-violet du launcher.</div>
            <div class="hbg-preview" id="hbg-preview"><div class="hbg-preview-empty">Aucune image</div></div>
            <div class="hbg-actions">
              <button class="btn-ghost" style="width:auto" id="hbg-pick">Choisir une image…</button>
              <button class="btn-ghost" style="width:auto" id="hbg-clear" disabled>Retirer</button>
            </div>
            <div class="hbg-note">Astuce : vous pouvez aussi choisir directement une capture depuis l'onglet Galerie, avec le bouton « Définir comme fond d'écran de l'Accueil » dans la visionneuse.</div>
          </div>
          <div class="settings-row">
            <div class="settings-info">
              <div class="settings-title">Opacité</div>
              <div class="settings-desc">De 0 % (invisible) à 100 % (opaque et nette). Plus l'image est transparente, plus elle se fond dans le fond du launcher.</div>
            </div>
            <div class="slider-wrap">
              <span class="slider-val" id="hbg-opacity-val">${appState.homeBackground.opacity} %</span>
              <input type="range" class="ui-slider" id="hbg-opacity" min="0" max="100" step="1"
                value="${appState.homeBackground.opacity}" style="--pct: ${appState.homeBackground.opacity}" />
              <div class="slider-ticks"><span>0</span><span>50</span><span>100</span></div>
            </div>
          </div>
          <div class="settings-row">
            <div class="settings-info">
              <div class="settings-title">Taux d'apparence</div>
              <div class="settings-desc">Étendue de l'image : plus la valeur est haute, plus elle s'étend vers la gauche à partir de la droite.</div>
            </div>
            <div class="slider-wrap">
              <span class="slider-val" id="hbg-reach-val">${appState.homeBackground.reach} %</span>
              <input type="range" class="ui-slider" id="hbg-reach" min="0" max="100" step="1"
                value="${appState.homeBackground.reach}" style="--pct: ${appState.homeBackground.reach}" />
              <div class="slider-ticks"><span>0</span><span>50</span><span>100</span></div>
            </div>
          </div>
        </div>
      </div>

      <div class="settings-group">
        <p class="settings-group-label">Actualités</p>
        <div class="settings-card">
          <div class="settings-row">
            <div class="settings-info">
              <div class="settings-title">Afficher la dernière actualité sur l'Accueil</div>
              <div class="settings-desc">
                Montre sous la dernière instance jouée l'article le plus récent correspondant aux filtres ci-dessous
                (les mêmes que dans l'onglet Actualités). Sans filtre, tous les articles sont pris en compte.
              </div>
            </div>
            <button class="toggle-switch ${appState.homeNews.enabled ? 'on' : ''}"
                    id="toggle-home-news" role="switch" aria-checked="${appState.homeNews.enabled}">
              <span class="toggle-knob"></span>
            </button>
          </div>
          <div class="nw-filters nw-settings-filters" id="home-news-filters">
            ${filterControlsHtml(appState.homeNews as NewsFilters, 'hs', knownVersions(getNews()))}
          </div>
        </div>
      </div>

      <div class="settings-group">
        <p class="settings-group-label">Console</p>
        <div class="settings-card">
          <div class="settings-row">
            <div class="settings-info">
              <div class="settings-title">Ouvrir la Console au lancement d'une instance</div>
              <div class="settings-desc">
                Affiche automatiquement l'onglet Console dès que le jeu démarre. Si le launcher est
                mis en arrière-plan, la Console sera affichée à sa réouverture.
              </div>
            </div>
            <button class="toggle-switch ${appState.consoleAutoSwitch ? 'on' : ''}"
                    id="toggle-console-auto" role="switch"
                    aria-checked="${appState.consoleAutoSwitch}">
              <span class="toggle-knob"></span>
            </button>
          </div>
        </div>
      </div>

      <button class="defaults-entry about-entry" id="open-about">
        <span class="defaults-entry-icon"><svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><line x1="12" y1="11" x2="12" y2="16"/><circle cx="12" cy="8" r="0.6"/></svg></span>
        <span class="defaults-entry-text">
          <span class="defaults-entry-title" style="display:block">À propos de XoeLauncher</span>
          <span class="defaults-entry-desc" style="display:block">Version, auteur, licence, vie privée et composants tiers.</span>
        </span>
        <span class="defaults-entry-arrow">›</span>
      </button>
    </div>`;
}

export function bindSettings(): void {
  document.getElementById('open-about')?.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent('xoe:navigate', { detail: 'about' }));
  });

  document.getElementById('open-instance-defaults')?.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent('xoe:navigate', { detail: 'defaults' }));
  });

  document.getElementById('open-old-import')?.addEventListener('click', () => { void openOldImportWizard(() => window.dispatchEvent(new CustomEvent('xoe:navigate', { detail: 'settings' }))); });

  const slider    = document.getElementById('ui-scale-slider') as HTMLInputElement | null;
  const valEl     = document.getElementById('scale-val');
  const previewEl = document.getElementById('zoom-preview-text');

  slider?.addEventListener('input', () => {
    const v = parseFloat(slider.value);
    if (valEl)     valEl.textContent     = v.toFixed(1);
    if (previewEl) previewEl.textContent = `Zoom actuel : ${Math.round(scaleFromSlider(v) * 100)}%`;
    slider.style.setProperty('--pct', sliderPct(v));
  });

  slider?.addEventListener('change', () => {
    const v = parseFloat(slider.value);
    setState({ uiScale: v });
    applyUIScale(v);
    saveConfig();
  });

  // "Option de lancement" (loading/instant) — reconnu via data-launch
  document.querySelectorAll<HTMLElement>('.launch-option[data-launch]').forEach(opt => {
    opt.addEventListener('click', () => {
      setState({ launchMode: opt.dataset['launch'] as 'loading' | 'instant' });
      document.querySelectorAll('.launch-option[data-launch]').forEach(o => o.classList.remove('selected'));
      opt.classList.add('selected');
      saveConfig();
    });
  });

  // "Après le lancement d'un jeu" (close/background/keep_open) — data-post-launch
  document.querySelectorAll<HTMLElement>('.launch-option[data-post-launch]').forEach(opt => {
    opt.addEventListener('click', () => {
      setState({ postLaunchBehavior: opt.dataset['postLaunch'] as 'close' | 'background' | 'keep_open' });
      document.querySelectorAll('.launch-option[data-post-launch]').forEach(o => o.classList.remove('selected'));
      opt.classList.add('selected');
      saveConfig();
    });
  });


  // ── Fond d'écran de l'Accueil ──
  const hbgPreview = document.getElementById('hbg-preview');
  const hbgClear = document.getElementById('hbg-clear') as HTMLButtonElement | null;
  const refreshHbgPreview = async () => {
    const url = await homeBackgroundUrl();
    if (!hbgPreview) return;
    if (!url) {
      hbgPreview.innerHTML = '<div class="hbg-preview-empty">Aucune image</div>';
    } else {
      hbgPreview.innerHTML = '<div class="home-bg" id="hbg-preview-layer"></div>';
      const layer = document.getElementById('hbg-preview-layer')!;
      layer.style.backgroundImage = `url("${url}")`;
      styleHomeBackground(layer);
    }
    if (hbgClear) hbgClear.disabled = !url;
  };
  void refreshHbgPreview();
  document.getElementById('hbg-pick')?.addEventListener('click', async () => {
    try {
      const sel = await openFileDialog({
        multiple: false,
        filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'] }],
      });
      if (!sel || typeof sel !== 'string') return;
      await setHomeBackground(sel);
      await refreshHbgPreview();
      showToast('Fond d\'écran de l\'Accueil mis à jour');
    } catch (err) { showToast(`Impossible de définir l'image : ${err}`, true); }
  });
  hbgClear?.addEventListener('click', async () => {
    try { await clearHomeBackground(); await refreshHbgPreview(); }
    catch (err) { showToast(`Erreur : ${err}`, true); }
  });
  const bindHbgSlider = (id: string, valId: string, key: 'opacity' | 'reach') => {
    const input = document.getElementById(id) as HTMLInputElement | null;
    input?.addEventListener('input', () => {
      const v = Number(input.value);
      appState.homeBackground = { ...appState.homeBackground, [key]: v };
      input.style.setProperty('--pct', String(v));
      const lbl = document.getElementById(valId);
      if (lbl) lbl.textContent = `${v} %`;
      const layer = document.getElementById('hbg-preview-layer');
      if (layer) styleHomeBackground(layer);
    });
    input?.addEventListener('change', () => { saveConfig(); });
  };
  bindHbgSlider('hbg-opacity', 'hbg-opacity-val', 'opacity');
  bindHbgSlider('hbg-reach', 'hbg-reach-val', 'reach');

  const newsToggle = document.getElementById('toggle-home-news');
  newsToggle?.addEventListener('click', () => {
    const next = !appState.homeNews.enabled;
    appState.homeNews.enabled = next;
    newsToggle.classList.toggle('on', next);
    newsToggle.setAttribute('aria-checked', String(next));
    saveConfig();
  });
  const newsFilters = document.getElementById('home-news-filters');
  if (newsFilters) bindFilterControls(newsFilters, 'hs', appState.homeNews as NewsFilters, () => { saveConfig(); });

  const consoleToggle = document.getElementById('toggle-console-auto');
  consoleToggle?.addEventListener('click', () => {
    const next = !appState.consoleAutoSwitch;
    setState({ consoleAutoSwitch: next });
    consoleToggle.classList.toggle('on', next);
    consoleToggle.setAttribute('aria-checked', String(next));
    saveConfig();
  });

  const toggle = document.getElementById('toggle-refresh-launch');
  toggle?.addEventListener('click', () => {
    const next = !appState.refreshAccountsOnLaunch;
    setState({ refreshAccountsOnLaunch: next });
    toggle.classList.toggle('on', next);
    toggle.setAttribute('aria-checked', String(next));
    saveConfig();
  });
}
