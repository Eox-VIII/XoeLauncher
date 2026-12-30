// ============================================================
//  XoeLauncher — pages/about.ts
//  Page « À propos » (ouverte depuis les Paramètres) : informations sur le
//  launcher, licence, confidentialité, composants tiers.
// ============================================================
import { invoke } from '@tauri-apps/api/core';
import { getVersion } from '@tauri-apps/api/app';
import iconUrl from '../assets/icon512.png';
import licenseText from '../../LICENSE?raw';

const REPO = 'https://github.com/Eox-VIII/XoeLauncher';
const FALLBACK_VERSION = '2.1.1';

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const THIRD_PARTY: { name: string; license: string; url: string }[] = [
  { name: 'Tauri',                 license: 'MIT / Apache-2.0',        url: 'https://tauri.app/' },
  { name: 'marked',                license: 'MIT',                     url: 'https://github.com/markedjs/marked' },
  { name: 'DOMPurify',             license: 'MPL-2.0 / Apache-2.0',    url: 'https://github.com/cure53/DOMPurify' },
  { name: 'skinview3d',            license: 'MIT',                     url: 'https://github.com/bs-community/skinview3d' },
  { name: 'Oxanium (police)',      license: 'SIL OFL 1.1',             url: 'https://github.com/sevmeyer/oxanium' },
  { name: 'Icônes de loaders (Modrinth)', license: 'GPL-3.0',          url: 'https://github.com/modrinth/code' },
  { name: 'reqwest, tokio, serde, zip…', license: 'MIT / Apache-2.0',  url: `${REPO}/blob/main/THIRD_PARTY_NOTICES.md` },
];

export function renderAbout(): string {
  return `
    <div class="settings-page about-page">
      <div class="settings-header">
        <button class="about-back" id="about-back">‹ Paramètres</button>
        <p class="page-eyebrow">Informations</p>
        <h1>À propos</h1>
      </div>

      <div class="about-hero">
        <img src="${iconUrl}" alt="" class="about-logo" width="72" height="72" />
        <div>
          <div class="about-name">XoeLauncher</div>
          <div class="about-version" id="about-version">Version ${FALLBACK_VERSION}</div>
          <div class="about-tag">Un launcher Minecraft: Java Edition personnalisé, gratuit et open source.</div>
        </div>
      </div>

      <div class="settings-group">
        <p class="settings-group-label">Le projet</p>
        <div class="settings-card about-card">
          <p>XoeLauncher est créé et maintenu par <strong>Eox_VIII</strong>.</p>
          <p>Le launcher a été <strong>créé à l'aide de Claude</strong>, l'assistant d'intelligence artificielle d'Anthropic, qui en a écrit le code sous la direction de son auteur.</p>
          <p>Il s'agit d'un projet communautaire <strong>non officiel</strong> : il n'est ni affilié, ni approuvé, ni sponsorisé par Mojang Studios, Microsoft ou Modrinth. « Minecraft » est une marque de Mojang Studios.</p>
        </div>
      </div>

      <div class="settings-group">
        <p class="settings-group-label">Liens</p>
        <div class="settings-card about-card about-links">
          <button class="about-link" data-ext="${REPO}">Code source (GitHub)</button>
          <button class="about-link" data-ext="${REPO}/releases">Téléchargements et sommes SHA-256</button>
          <button class="about-link" data-ext="${REPO}/issues">Signaler un problème</button>
          <button class="about-link" data-ext="${REPO}/security">Signaler une faille de sécurité</button>
        </div>
      </div>

      <div class="settings-group">
        <p class="settings-group-label">Licence</p>
        <div class="settings-card about-card">
          <p>XoeLauncher est un logiciel libre distribué sous la licence <strong>GNU GPL v3 (GPL-3.0-only)</strong>. Vous pouvez l'utiliser, l'étudier, le modifier et le partager, à condition de conserver la même licence et de fournir le code source de vos versions modifiées.</p>
          <p>Copyright © 2026 Eox_VIII. Ce programme est fourni <strong>sans aucune garantie</strong>, dans la mesure permise par la loi.</p>
          <button class="about-link" id="about-toggle-license">Afficher le texte complet de la licence</button>
          <pre class="about-license" id="about-license" hidden>${esc(licenseText)}</pre>
        </div>
      </div>

      <div class="settings-group">
        <p class="settings-group-label">Vie privée et sécurité</p>
        <div class="settings-card about-card">
          <p>XoeLauncher n'envoie <strong>aucune donnée à son auteur</strong> : pas de télémétrie, pas de statistiques, pas de publicité, pas de compte propre.</p>
          <p>Il ne contacte que les services nécessaires au jeu (Microsoft, Xbox et Minecraft pour la connexion, Mojang pour le jeu et les actualités, les sites des mod loaders, Modrinth), uniquement quand vous utilisez la fonctionnalité correspondante.</p>
          <p>Vos données sont stockées localement dans <code>%APPDATA%\\.xoelauncher</code> (réglages, comptes, instances, cache) et dans le dossier <code>.minecraft</code>. Le fichier de réglages contient vos jetons de connexion : ne le partagez jamais.</p>
          <p>Les versions publiées sont compilées automatiquement depuis le code source public. Pensez à vérifier leur somme SHA-256.</p>
        </div>
      </div>

      <div class="settings-group">
        <p class="settings-group-label">Composants tiers</p>
        <div class="settings-card about-card">
          <table class="about-table">
            ${THIRD_PARTY.map(c => `<tr><td><button class="about-link" data-ext="${esc(c.url)}">${esc(c.name)}</button></td><td>${esc(c.license)}</td></tr>`).join('')}
          </table>
          <p class="about-small">Le jeu, ses textures et ses skins appartiennent à Mojang Studios ; ils ne sont pas inclus dans le launcher mais téléchargés depuis les serveurs de Mojang sur votre ordinateur.</p>
        </div>
      </div>
    </div>`;
}

export function initAbout(): void {
  document.getElementById('about-back')?.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent('xoe:navigate', { detail: 'settings' }));
  });

  document.getElementById('about-toggle-license')?.addEventListener('click', e => {
    const pre = document.getElementById('about-license');
    if (!pre) return;
    pre.hidden = !pre.hidden;
    (e.currentTarget as HTMLElement).textContent =
      pre.hidden ? 'Afficher le texte complet de la licence' : 'Masquer le texte de la licence';
  });

  // Liens externes : ouverts dans le navigateur par défaut (https uniquement).
  document.querySelectorAll<HTMLElement>('.about-page [data-ext]').forEach(btn => {
    btn.addEventListener('click', () => {
      const url = btn.dataset['ext'];
      if (url?.startsWith('https://')) void invoke('open_browser', { url }).catch(() => {});
    });
  });

  void getVersion()
    .then(v => { const el = document.getElementById('about-version'); if (el) el.textContent = `Version ${v}`; })
    .catch(() => { /* garde la version par défaut */ });
}
