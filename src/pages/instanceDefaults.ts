// ============================================================
//  XoeLauncher — pages/instanceDefaults.ts
//  Paramètres → « Options par défaut des instances et du jeu » :
//  RAM par défaut, options de Minecraft (options.txt) appliquées aux nouvelles
//  instances, et éléments de config copiés dans les instances moddées.
// ============================================================
import { invoke } from '@tauri-apps/api/core';
import { ask } from '@tauri-apps/plugin-dialog';
import { appState, setState } from '../state';
import { saveConfig } from '../config';
import { getInstances } from '../instances';
import { showToast } from '../toast';
import type { InstanceDefaults } from '../types';
import { dropdownHtml } from '../components/dropdown';
import {
  KEYS, KEY_GROUPS, LANGUAGES, OPTION_BY_KEY, fmtFloat, keyFromEvent, keyLabel,
  keyOptionName, mouseFromButton, type KeyDef, type Opt,
} from '../gameOptions/catalog';
import {
  LAUNCHER_BUTTONS, MAIN_BUTTONS, MAIN_OPTION, SCREEN_BY_ID, SCREENS, extraGroups, itemLabel,
  type Item, type Screen, type Section,
} from '../gameOptions/screens';
import {
  cloneDefaults, countCustomOptions, getInstanceDefaults, parseOptionsText,
} from '../gameOptions/defaults';

// ─── État de la page ─────────────────────────────────────────

type TabId = 'minecraft' | 'modded';

let work: InstanceDefaults = getInstanceDefaults();
let dirty = false;
/** Options telles qu'enregistrées : sert à ne surligner que ce qui a été modifié depuis. */
let savedOptions: Record<string, string> = { ...work.options };
/** Instance dont le hotbar.nbt sera (re)capturé à l'enregistrement. */
let pendingHotbar: string | null = null;
const changed = (key: string): boolean => work.options[key] !== savedOptions[key];
let tab: TabId = 'minecraft';
let screen = 'main';                 // écran affiché (comme dans le menu Options de Minecraft)
let stack: string[] = [];            // écrans précédents (bouton « Terminé »)
let search = '';
let capturingKey: string | null = null;
let captureCleanup: (() => void) | null = null;

// Onglet « Moddé »
let moddedSourceId = '';
let savedPaths: string[] = [];
let pendingAdds = new Map<string, string>();     // chemin relatif → dossier de jeu source
let pendingRemoves = new Set<string>();

const RAM_MIN = 512, RAM_MAX = 16384, RAM_STEP = 256;

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const SVG = {
  back: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>`,
  folder: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>`,
  file: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><polyline points="14 3 14 8 19 8"/></svg>`,
};

// ─── Accès aux valeurs ───────────────────────────────────────

const getOpt = (key: string): string => work.options[key] ?? OPTION_BY_KEY.get(key)?.def ?? '';
const getKey = (k: KeyDef): string => work.options[keyOptionName(k.id)] ?? k.def;

function markDirty(): void {
  dirty = true;
  updateFooter();
}

// ─── Rendu : squelette ───────────────────────────────────────

export function renderInstanceDefaults(): string {
  return `
    <div class="defaults-page">
      <div class="defaults-header">
        <button class="console-btn" id="defaults-back">${SVG.back}<span>Paramètres</span></button>
        <div>
          <p class="page-eyebrow">Paramètres</p>
          <h1>Options par défaut</h1>
        </div>
      </div>
      <p class="defaults-intro">Ces réglages s'appliquent aux <strong>nouvelles</strong> instances, au moment de leur création. Les instances existantes ne sont pas modifiées.</p>

      <div class="instance-subtabs defaults-tabs" id="defaults-tabs">
        <button class="instance-subtab" data-tab="minecraft">Minecraft</button>
        <button class="instance-subtab" data-tab="modded">Moddé</button>
      </div>

      <div class="defaults-content" id="defaults-content"></div>

      <div class="defaults-footer" id="defaults-footer"></div>
    </div>`;
}

export function initInstanceDefaults(): void {
  disposeCapture();
  work = getInstanceDefaults();
  savedOptions = { ...work.options };
  pendingHotbar = null;
  savedPaths = [...work.moddedConfigPaths];
  pendingAdds = new Map();
  pendingRemoves = new Set();
  dirty = false;
  tab = 'minecraft';
  screen = 'main'; stack = [];
  search = '';
  moddedSourceId = '';

  document.getElementById('defaults-back')?.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent('xoe:navigate', { detail: 'settings' }));
  });
  document.querySelectorAll<HTMLElement>('#defaults-tabs .instance-subtab').forEach(b => {
    b.addEventListener('click', () => { tab = b.dataset['tab'] as TabId; disposeCapture(); renderTab(); });
  });
  renderTab();
  updateFooter();
}

export function disposeInstanceDefaults(): void { disposeCapture(); }

/** Appelé par le routeur avant de quitter la page : propose d'abandonner les modifications non enregistrées. */
export async function canLeaveInstanceDefaults(): Promise<boolean> {
  if (!dirty) return true;
  try {
    return await ask('Des modifications ne sont pas enregistrées. Quitter sans sauvegarder ?', {
      title: 'Options par défaut', kind: 'warning', okLabel: 'Quitter', cancelLabel: 'Rester',
    });
  } catch { return true; }
}

function renderTab(): void {
  document.querySelectorAll<HTMLElement>('#defaults-tabs .instance-subtab').forEach(b =>
    b.classList.toggle('active', b.dataset['tab'] === tab));
  const host = document.getElementById('defaults-content');
  if (!host) return;
  host.innerHTML = tab === 'minecraft' ? renderMinecraftTab() : renderModdedTab();
  if (tab === 'minecraft') bindMinecraftTab(); else void bindModdedTab();
}

// ─── Pied de page (Sauvegarder) ──────────────────────────────

function updateFooter(): void {
  const f = document.getElementById('defaults-footer');
  if (!f) return;
  f.innerHTML = `
    <span class="defaults-state ${dirty ? 'dirty' : ''}">${dirty ? 'Modifications non enregistrées' : 'Tout est enregistré'}</span>
    <div class="defaults-footer-actions">
      <button class="console-btn" id="defaults-discard" ${dirty ? '' : 'disabled'}>Annuler les modifications</button>
      <button class="console-btn primary" id="defaults-save" ${dirty ? '' : 'disabled'}>Sauvegarder</button>
    </div>`;
  document.getElementById('defaults-save')?.addEventListener('click', () => { void save(); });
  document.getElementById('defaults-discard')?.addEventListener('click', () => {
    work = getInstanceDefaults();
    savedOptions = { ...work.options };
    pendingHotbar = null;
    savedPaths = [...work.moddedConfigPaths];
    pendingAdds = new Map(); pendingRemoves = new Set();
    dirty = false;
    disposeCapture();
    renderTab(); updateFooter();
  });
}

async function save(): Promise<void> {
  try {
    if (pendingAdds.size > 0 || pendingRemoves.size > 0) {
      await invoke('update_default_config', {
        adds: [...pendingAdds].map(([rel, gameDir]) => ({ gameDir, rel })),
        removes: [...pendingRemoves],
      });
    }
    if (pendingHotbar) {
      const inst = getInstances().find(i => i.id === pendingHotbar);
      if (!inst?.gameDir) throw 'L\'instance source du hotbar.nbt est introuvable.';
      work.hotbarCapturedAt = await invoke<number>('capture_default_hotbar', { gameDir: inst.gameDir });
      work.hotbarSourceName = inst.name;
    }
    setState({ instanceDefaults: cloneDefaults(work) });
    await saveConfig();
    savedOptions = { ...work.options };
    pendingHotbar = null;
    savedPaths = [...work.moddedConfigPaths];
    pendingAdds = new Map(); pendingRemoves = new Set();
    dirty = false;
    showToast('Options par défaut enregistrées.');
    renderTab(); updateFooter();
  } catch (e) {
    console.warn('Échec de l\'enregistrement des options par défaut :', e);
    showToast(typeof e === 'string' ? e : 'Impossible d\'enregistrer les options par défaut.', true);
  }
}

// ═════════════════════════════════════════════════════════════
//  Onglet « Minecraft »
// ═════════════════════════════════════════════════════════════

function renderMinecraftTab(): string {
  const instances = getInstances();
  return `
    <div class="defaults-toolbar">
      <div class="defaults-load">
        ${dropdownHtml('defaults-load-select', {
          items: instances.length ? instances.map(i => ({ value: i.id, label: `${i.name} — ${i.minecraftVersion}` })) : [{ value: '', label: 'Aucune instance' }],
          value: instances[0]?.id ?? '', disabled: !instances.length,
        })}
        <button class="console-btn" id="defaults-load-btn" ${instances.length ? '' : 'disabled'}>Charger les options de cette instance</button>
      </div>
      <input type="text" class="wizard-input defaults-search" id="defaults-search" placeholder="Rechercher une option…" value="${esc(search)}" autocomplete="off" spellcheck="false" />
      <button class="console-btn" id="defaults-reset-all">Tout réinitialiser</button>
    </div>
    <div class="defaults-body">
      <div class="defaults-panel" id="defaults-panel">${renderPanel()}</div>
    </div>`;
}

// ─── Navigation entre écrans ─────────────────────────────────

const screenTitle = (id: string): string => (id === 'main' ? 'Options' : SCREEN_BY_ID.get(id)?.title ?? id);

function openScreen(id: string): void {
  disposeCapture();
  if (id !== screen) stack.push(screen);
  screen = id;
  search = '';
  const s = document.getElementById('defaults-search') as HTMLInputElement | null;
  if (s) s.value = '';
  refreshPanel();
  document.getElementById('defaults-panel')?.scrollTo?.({ top: 0 });
}

function goBack(): void {
  disposeCapture();
  screen = stack.pop() ?? 'main';
  refreshPanel();
  document.getElementById('defaults-panel')?.scrollTo?.({ top: 0 });
}

/** Clés d'options (et touches) contenues dans un écran et ses sous-écrans. */
function screenOptionKeys(id: string, seen = new Set<string>(), out = new Set<string>()): Set<string> {
  if (seen.has(id)) return out;
  seen.add(id);
  const sc = SCREEN_BY_ID.get(id);
  if (!sc) return out;
  for (const sec of sc.sections) {
    for (const it of sec.items ?? []) {
      if (it.opt) out.add(it.opt);
      if (it.nav) screenOptionKeys(it.nav, seen, out);
    }
    if (sec.special === 'keys') KEYS.forEach(k => out.add(keyOptionName(k.id)));
    if (sec.special === 'langs') out.add('lang');
    if (sec.special === 'extras') extraGroups().forEach(g => g.opts.forEach(x => out.add(x.key)));
  }
  return out;
}

const modifiedIn = (id: string): number => [...screenOptionKeys(id)].filter(changed).length;

const badge = (n: number): string => (n > 0 ? `<span class="mc-nav-n" title="Options personnalisées">${n}</span>` : '');

function navButton(id: string, label: string): string {
  const n = id === 'ram' ? 0 : id === 'hotbar' ? (hotbarChanged() ? 1 : 0) : modifiedIn(id);
  return `<button class="mc-nav" data-nav="${esc(id)}"><span class="mc-nav-label">${esc(label)}</span>${badge(n)}</button>`;
}

function renderPanel(): string {
  if (search.trim()) return renderSearchResults();
  if (screen === 'main') return renderMain();
  const sc = SCREEN_BY_ID.get(screen);
  if (!sc) return renderMain();
  return `<div class="mc-screen">${renderHead(sc.title)}${sc.sections.map(sec => renderSection(sc, sec)).join('')}</div>`;
}

function renderHead(title: string): string {
  const crumbs = [...stack.filter(x => x !== 'main').map(screenTitle)];
  return `
    <div class="mc-head">
      <button class="console-btn" data-mc-back>${SVG.back}<span>Terminé</span></button>
      <div class="mc-crumbs"><span>Options</span>${crumbs.map(c => `<span>${esc(c)}</span>`).join('')}<b>${esc(title)}</b></div>
    </div>`;
}

function renderMain(): string {
  const fov = OPTION_BY_KEY.get(MAIN_OPTION)!;
  return `
    <div class="mc-screen mc-main">
      <h2 class="mc-title">Options</h2>
      <div class="mc-grid">
        ${renderTile(fov, { opt: MAIN_OPTION, label: 'Champ de vision' })}
        ${navButton('online', 'En ligne…')}
      </div>
      <div class="mc-gap"></div>
      <div class="mc-grid">
        ${MAIN_BUTTONS.map(id => navButton(id, SCREEN_BY_ID.get(id)!.button ?? SCREEN_BY_ID.get(id)!.title)).join('')}
      </div>
      <h3 class="mc-section">Launcher</h3>
      <p class="mc-hint">Réglages absents du menu du jeu.</p>
      ${renderHotbar()}
      <div class="mc-grid">
        ${LAUNCHER_BUTTONS.map(id => navButton(id, id === 'ram' ? 'Mémoire (RAM)…' : 'Autres options…')).join('')}
      </div>
    </div>`;
}

const hotbarChanged = (): boolean =>
  pendingHotbar !== null || !!work.copyHotbar !== !!getInstanceDefaults().copyHotbar;

/** Copie de hotbar.nbt vers les nouvelles instances (fichier gardé dans .xoelauncher/defaults). */
function renderHotbar(): string {
  const insts = getInstances().filter(i => i.gameDir);
  const src = pendingHotbar ?? work.hotbarSourceId ?? '';
  const when = work.hotbarCapturedAt ? new Date(work.hotbarCapturedAt * 1000).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' }) : '';
  const status = pendingHotbar
    ? 'La barre d\'action de cette instance sera copiée dans le launcher à l\'enregistrement.'
    : work.hotbarSourceName && when
      ? `Barre d'action enregistrée depuis « ${esc(work.hotbarSourceName)} » le ${esc(when)}.`
      : 'Aucune barre d\'action enregistrée pour l\'instant.';
  return `
    <div class="mc-tile wide hb-tile ${hotbarChanged() ? 'modified' : ''}" data-tip-title="Barre d'action (hotbar.nbt)" data-tip="Copie le fichier hotbar.nbt d'une instance (barres d'action du mode Créatif) dans chaque nouvelle instance. Le fichier est gardé dans le dossier du launcher (.xoelauncher/defaults).">
      <div class="mc-tile-top">
        <span class="opt-label">Copier le hotbar.nbt dans les nouvelles instances<span class="opt-dot"></span></span>
        <div class="opt-ctl"><button class="toggle-switch ${work.copyHotbar ? 'on' : ''}" data-hb-toggle role="switch" aria-checked="${work.copyHotbar ? 'true' : 'false'}"><span class="toggle-knob"></span></button></div>
      </div>
      <div class="hb-row ${work.copyHotbar ? '' : 'off'}">
        ${dropdownHtml('hb-source', {
          items: insts.length ? insts.map(i => ({ value: i.id, label: `${i.name} — ${i.minecraftVersion}` })) : [{ value: '', label: 'Aucune instance' }],
          value: src, placeholder: 'Choisir l\'instance source…', full: true, disabled: !insts.length || !work.copyHotbar,
        })}
        <button class="console-btn" data-hb-refresh ${work.copyHotbar && src ? '' : 'disabled'} data-tip-title="Actualiser" data-tip="Recopie le hotbar.nbt actuel de l'instance source (à l'enregistrement).">↻ Actualiser</button>
      </div>
      <p class="hb-status">${status}</p>
    </div>`;
}

function renderSection(sc: Screen, sec: Section): string {
  const title = sec.title ? `<h3 class="mc-section">${esc(sec.title)}</h3>` : '';
  switch (sec.special) {
    case 'keys': return renderKeys(KEYS);
    case 'langs': return title + renderLanguages();
    case 'ram': return renderRam();
    case 'credits': return `<div class="mc-info">Les crédits et attributions de Minecraft se consultent dans le jeu (Options → Crédits et attributions). Ils ne contiennent aucun réglage.</div>`;
    case 'extras': return renderExtras();
  }
  void sc;
  return title + `<div class="mc-grid">${(sec.items ?? []).map(renderItem).join('')}</div>`;
}

function renderItem(it: Item): string {
  if (it.nav) return navButton(it.nav, it.label ?? screenTitle(it.nav));
  const o = it.opt ? OPTION_BY_KEY.get(it.opt) : undefined;
  if (!o || (o.showIf && !o.showIf(getOpt))) return '';
  return renderTile(o, it);
}

function renderExtras(): string {
  const groups = extraGroups();
  return `<p class="mc-hint">Options de <code>options.txt</code> qui n'apparaissent pas dans le menu du jeu, et réglages techniques.</p>`
    + groups.map(g => `<h3 class="mc-section">${esc(g.title)}</h3><div class="mc-grid">${g.opts.filter(x => !x.showIf || x.showIf(getOpt)).map(x => renderTile(x, { opt: x.key, wide: x.ctl.t === 'list' || x.ctl.t === 'text' })).join('')}</div>`).join('');
}

function renderLanguages(): string {
  const cur = getOpt('lang');
  const list = [...LANGUAGES];
  if (!list.some(([c]) => c === cur)) list.push([cur, cur]);
  list.sort((a, b) => a[1].localeCompare(b[1], 'fr', { sensitivity: 'base' }));
  return `
    <input type="text" class="wizard-input mc-lang-search" id="mc-lang-q" placeholder="Rechercher une langue…" autocomplete="off" spellcheck="false" />
    <div class="mc-langs" id="mc-langs">
      ${list.map(([code, name]) => `<button class="mc-lang ${code === cur ? 'active' : ''}" data-lang="${esc(code)}" data-name="${esc((name + ' ' + code).toLowerCase())}">${esc(name)}<span>${esc(code)}</span></button>`).join('')}
    </div>
    <p class="mc-hint">Certaines traductions peuvent être inexactes.</p>`;
}

function renderSearchResults(): string {
  const q = search.trim().toLowerCase();
  const hit = (label: string, key: string, desc?: string) =>
    label.toLowerCase().includes(q) || key.toLowerCase().includes(q) || (desc ?? '').toLowerCase().includes(q);
  const done = new Set<string>();
  let html = '';
  const add = (title: string, tiles: string[]) => { if (tiles.length) html += `<h3 class="mc-section">${esc(title)}</h3><div class="mc-grid">${tiles.join('')}</div>`; };

  for (const sc of SCREENS) {
    const tiles: string[] = [];
    for (const sec of sc.sections) {
      for (const it of sec.items ?? []) {
        const o = it.opt ? OPTION_BY_KEY.get(it.opt) : undefined;
        if (!o || done.has(o.key)) continue;
        if (hit(itemLabel(it), o.key, o.desc) || hit(o.label, o.key)) { done.add(o.key); tiles.push(renderTile(o, { ...it, wide: false })); }
      }
      if (sec.special === 'keys') {
        const ks = KEYS.filter(k => hit(k.label, keyOptionName(k.id)));
        if (ks.length) html += `<h3 class="mc-section">${esc(sc.title)}</h3>${renderKeys(ks, false)}`;
      }
      if (sec.special === 'extras') {
        for (const g of extraGroups()) {
          const t = g.opts.filter(x => hit(x.label, x.key, x.desc) && !done.has(x.key));
          t.forEach(x => done.add(x.key));
          add(`${sc.title} — ${g.title}`, t.map(x => renderTile(x, { opt: x.key })));
        }
      }
    }
    add(sc.title, tiles);
  }
  const fov = OPTION_BY_KEY.get(MAIN_OPTION)!;
  if (!done.has('fov') && hit('Champ de vision', 'fov')) add('Options', [renderTile(fov, { opt: 'fov', label: 'Champ de vision' })]);
  return `<div class="mc-screen"><div class="mc-head"><b>Résultats de la recherche</b></div>`
    + (html || '<div class="defaults-empty">Aucune option ne correspond à cette recherche.</div>') + '</div>';
}

// ─── Tuiles d'options ────────────────────────────────────────

function renderTile(o: Opt, it: Item): string {
  const modified = changed(o.key);
  const custom = o.key in work.options;
  const label = it.label ?? o.label;
  const inline = o.ctl.t === 'bool' && !it.as;
  return `
    <div class="mc-tile ${it.wide ? 'wide' : ''} ${inline ? 'inline' : ''} ${modified ? 'modified' : ''}" data-opt="${esc(o.key)}" data-tip-title="${esc(label)}" data-tip="${esc(o.desc ?? '')}" data-tip-key="${esc(o.key)}">
      <div class="mc-tile-top">
        <span class="opt-label">${esc(label)}<span class="opt-dot"></span></span>
        ${inline ? `<div class="opt-ctl">${renderControl(o)}</div>` : ''}
        <button class="opt-reset" data-reset="${esc(o.key)}" data-tip-title="Rétablir" data-tip="Remet la valeur par défaut du jeu." ${custom ? '' : 'disabled'}>↺</button>
      </div>
      ${inline ? '' : `<div class="opt-ctl">${it.as ? renderAs(o, it.as) : renderControl(o)}</div>`}
    </div>`;
}

/** Option booléenne présentée comme un choix à deux valeurs (ex. Maintenir / Basculer). */
function renderAs(o: Opt, as: [string, string]): string {
  return dropdownHtml('', {
    items: [{ value: 'false', label: as[0] }, { value: 'true', label: as[1] }],
    value: getOpt(o.key) === 'true' ? 'true' : 'false', attrs: 'data-ctl="select"', full: true,
  });
}

function sliderUi(o: Opt & { ctl: Extract<Opt['ctl'], { t: 'slider' }> }): number {
  const raw = getOpt(o.key);
  const v = o.ctl.toUi ? o.ctl.toUi(raw) : parseFloat(raw);
  const n = Number.isFinite(v) ? v : (o.ctl.toUi ? o.ctl.toUi(o.def) : parseFloat(o.def));
  return Math.min(o.ctl.max, Math.max(o.ctl.min, n));
}

function renderControl(o: Opt): string {
  const ctl = o.ctl;
  const cur = getOpt(o.key);
  switch (ctl.t) {
    case 'bool': {
      const on = cur === 'true';
      return `<button class="toggle-switch ${on ? 'on' : ''}" data-ctl="bool" role="switch" aria-checked="${on}"><span class="toggle-knob"></span></button>`;
    }
    case 'slider': {
      const v = sliderUi(o as never);
      const pct = ((v - ctl.min) / (ctl.max - ctl.min)) * 100;
      return `<input type="range" class="ui-slider opt-slider" data-ctl="slider" min="${ctl.min}" max="${ctl.max}" step="${ctl.step}" value="${v}" style="--pct:${pct}%" />
              <span class="opt-value">${esc(ctl.fmt(v))}</span>`;
    }
    case 'select': {
      const has = ctl.choices.some(c => c.v === cur);
      return dropdownHtml('', {
        items: [...(has ? [] : [{ value: cur, label: cur || '—' }]), ...ctl.choices.map(c => ({ value: c.v, label: c.l }))],
        value: cur, attrs: 'data-ctl="select"', full: true,
      });
    }
    case 'number':
      return `<input type="number" class="wizard-input opt-number" data-ctl="number" min="${ctl.min}" max="${ctl.max}" value="${esc(cur)}" />${ctl.unit ? `<span class="opt-value">${ctl.unit}</span>` : ''}`;
    case 'text':
      return `<input type="text" class="wizard-input opt-text" data-ctl="text" value="${esc(cur)}" placeholder="${esc(ctl.placeholder ?? '')}" autocomplete="off" spellcheck="false" />`;
    case 'list': {
      let lines: string[] = [];
      try { const a = JSON.parse(cur) as unknown; if (Array.isArray(a)) lines = a.map(String); } catch { /* valeur invalide */ }
      return `<textarea class="wizard-input opt-list" data-ctl="list" rows="3" spellcheck="false">${esc(lines.join('\n'))}</textarea>`;
    }
    case 'key':
      return '';
  }
}

// ─── Touches ─────────────────────────────────────────────────

function conflictMap(): Map<string, string[]> {
  const byCode = new Map<string, KeyDef[]>();
  for (const k of KEYS) {
    const code = getKey(k);
    if (code === 'key.keyboard.unknown') continue;
    const arr = byCode.get(code) ?? [];
    arr.push(k);
    byCode.set(code, arr);
  }
  const out = new Map<string, string[]>();
  for (const arr of byCode.values()) {
    if (arr.length < 2) continue;
    // Les touches de débogage forment un espace à part (combinées à F3).
    const debug = arr.filter(k => k.id.startsWith('debug.'));
    const normal = arr.filter(k => !k.id.startsWith('debug.'));
    for (const group of [normal, debug]) {
      if (group.length < 2) continue;
      if (!group.some(k => keyOptionName(k.id) in work.options)) continue;   // doublons d'origine du jeu : ignorés
      for (const k of group) out.set(k.id, group.filter(x => x !== k).map(x => x.label));
    }
  }
  return out;
}

function renderKeyRow(k: KeyDef, conflicts: Map<string, string[]>): string {
  const name = keyOptionName(k.id);
  const modified = changed(name);
  const custom = name in work.options;
  const code = getKey(k);
  const clash = conflicts.get(k.id);
  const capturing = capturingKey === k.id;
  return `
    <div class="opt-row key-row ${modified ? 'modified' : ''} ${clash ? 'conflict' : ''}" data-key="${esc(k.id)}">
      <div class="opt-info">
        <div class="opt-label">${esc(k.label)}<span class="opt-dot"></span></div>
        ${clash ? `<div class="opt-desc warn">Même touche que : ${esc(clash.join(', '))}</div>` : ''}
      </div>
      <div class="opt-ctl">
        <button class="key-btn ${capturing ? 'capturing' : ''} ${code === 'key.keyboard.unknown' ? 'unbound' : ''}" data-keybtn="${esc(k.id)}">${capturing ? 'Appuyez sur une touche…' : esc(keyLabel(code))}</button>
        <button class="key-unbind" data-unbind="${esc(k.id)}" title="Retirer l'assignation">✕</button>
      </div>
      <button class="opt-reset" data-resetkey="${esc(k.id)}" data-tip-title="Rétablir" data-tip="Remet la touche par défaut du jeu." ${custom ? '' : 'disabled'}>↺</button>
    </div>`;
}

function renderKeys(list: KeyDef[], withHint = true): string {
  const conflicts = conflictMap();
  let html = withHint ? '<p class="mc-hint">Cliquez sur une touche puis appuyez sur la touche (ou le bouton de souris) souhaitée. Échap annule. ✕ retire l\'assignation.</p>' : '';
  html += '<div class="mc-keys">';
  for (const g of KEY_GROUPS) {
    const ks = list.filter(k => k.group === g);
    if (ks.length) html += `<h3 class="mc-section">${esc(g)}</h3>${ks.map(k => renderKeyRow(k, conflicts)).join('')}`;
  }
  html += '</div>';
  if (withHint) html += `<div class="mc-keys-foot"><button class="console-btn" data-reset-keys>Réinitialiser les touches</button></div>`;
  return html;
}

function disposeCapture(): void {
  captureCleanup?.();
  captureCleanup = null;
  capturingKey = null;
}

function startCapture(id: string): void {
  disposeCapture();
  capturingKey = id;
  refreshPanel();
  const btn = () => document.querySelector<HTMLElement>(`[data-keybtn="${CSS.escape(id)}"]`);

  const finish = (code: string | null) => {
    disposeCapture();
    if (code) setKeyValue(id, code);
    else refreshPanel();
  };
  const onKey = (e: KeyboardEvent) => {
    e.preventDefault(); e.stopPropagation();
    if (e.code === 'Escape') { finish(null); return; }
    const code = keyFromEvent(e);
    if (code) finish(code);
  };
  const onMouse = (e: MouseEvent) => {
    const onBtn = btn()?.contains(e.target as Node) ?? false;
    if (e.button === 0 && !onBtn) { finish(null); return; }   // un clic gauche ailleurs annule
    e.preventDefault(); e.stopPropagation();
    finish(mouseFromButton(e.button));
  };
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('mousedown', onMouse, true);
  captureCleanup = () => {
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('mousedown', onMouse, true);
  };
}

function setKeyValue(id: string, code: string | null): void {
  const name = keyOptionName(id);
  if (code === null) delete work.options[name]; else work.options[name] = code;
  markDirty();
  refreshPanel();
}

// ─── RAM ─────────────────────────────────────────────────────

function ramField(which: 'min' | 'max', label: string, value: number): string {
  const pct = ((Math.min(value, RAM_MAX) - RAM_MIN) / (RAM_MAX - RAM_MIN)) * 100;
  return `
    <div class="opt-row ram-row">
      <div class="opt-info"><div class="opt-label">${label}</div>
        <div class="opt-desc">${which === 'min' ? 'Mémoire allouée au démarrage du jeu (-Xms).' : 'Mémoire maximale utilisable par le jeu (-Xmx).'}</div></div>
      <div class="opt-ctl">
        <input type="range" class="ui-slider opt-slider" data-ram="${which}" min="${RAM_MIN}" max="${RAM_MAX}" step="${RAM_STEP}" value="${Math.min(value, RAM_MAX)}" style="--pct:${pct}%" />
        <input type="number" class="wizard-input opt-number" data-ramnum="${which}" min="${RAM_MIN}" max="32768" step="${RAM_STEP}" value="${value}" /><span class="opt-value">Mo</span>
      </div>
    </div>`;
}

function renderRam(): string {
  return `<p class="defaults-hint">La RAM proposée par défaut dans l'assistant de création d'instance. Elle reste modifiable instance par instance (onglet JVM).</p>`
    + ramField('min', 'RAM minimale', work.ramMinMB) + ramField('max', 'RAM maximale', work.ramMaxMB);
}

function setRam(which: 'min' | 'max', raw: number): void {
  const v = Math.min(32768, Math.max(RAM_MIN, Math.round(raw / RAM_STEP) * RAM_STEP));
  if (which === 'min') { work.ramMinMB = v; if (work.ramMaxMB < v) work.ramMaxMB = v; }
  else { work.ramMaxMB = v; if (work.ramMinMB > v) work.ramMinMB = v; }
  markDirty();
}

// ─── Liaison des événements ──────────────────────────────────

function refreshPanel(): void {
  const panel = document.getElementById('defaults-panel');
  if (!panel) return;
  const top = panel.scrollTop;
  panel.innerHTML = renderPanel();
  panel.scrollTop = top;
}
function setOption(o: Opt, value: string | null, rerender = false): void {
  if (value === null) delete work.options[o.key]; else work.options[o.key] = value;
  markDirty();
  const row = document.querySelector<HTMLElement>(`[data-opt="${CSS.escape(o.key)}"]`);
  row?.classList.toggle('modified', changed(o.key));
  row?.querySelector<HTMLButtonElement>('.opt-reset')?.toggleAttribute('disabled', !(o.key in work.options));
  if (rerender) refreshPanel();
}

function dependsOnOthers(): boolean {
  if (search.trim()) return false;
  const sc = SCREEN_BY_ID.get(screen);
  const placed = (sc?.sections ?? []).flatMap(sec => sec.items ?? []);
  return placed.some(it => !!(it.opt && OPTION_BY_KEY.get(it.opt)?.showIf))
    || (screen === 'extras' && extraGroups().some(g => g.opts.some(x => x.showIf)));
}

function bindMinecraftTab(): void {
  const panel = document.getElementById('defaults-panel');
  if (!panel) return;

  document.getElementById('defaults-search')?.addEventListener('input', e => {
    search = (e.target as HTMLInputElement).value;
    disposeCapture();
    refreshPanel();
  });

  document.getElementById('defaults-load-btn')?.addEventListener('click', () => { void loadFromInstance(); });
  document.getElementById('defaults-reset-all')?.addEventListener('click', async () => {
    if (countCustomOptions(work) === 0) { showToast('Aucune option personnalisée.'); return; }
    const ok = await ask('Rétablir toutes les options de Minecraft à leurs valeurs par défaut ?', { title: 'Tout réinitialiser', kind: 'warning' });
    if (!ok) return;
    work.options = {}; work.extraOptions = {};
    delete work.optionsDataVersion;
    markDirty(); refreshPanel();
  });

  panel.addEventListener('click', e => {
    const t = e.target as HTMLElement;
    const navBtn = t.closest<HTMLElement>('[data-nav]');
    if (navBtn) { openScreen(navBtn.dataset['nav']!); return; }
    if (t.closest('[data-mc-back]')) { goBack(); return; }
    const langBtn = t.closest<HTMLElement>('[data-lang]');
    if (langBtn) {
      const code = langBtn.dataset['lang']!;
      const lo = OPTION_BY_KEY.get('lang');
      if (lo) {
        setOption(lo, code === lo.def ? null : code);
        panel.querySelectorAll<HTMLElement>('.mc-lang').forEach(b => b.classList.toggle('active', b === langBtn));
      }
      return;
    }
    if (t.closest('[data-reset-keys]')) {
      let changed = false;
      for (const k of KEYS) { const n = keyOptionName(k.id); if (n in work.options) { delete work.options[n]; changed = true; } }
      if (changed) { markDirty(); refreshPanel(); }
      return;
    }
    const keyBtn = t.closest<HTMLElement>('[data-keybtn]');
    if (keyBtn) { startCapture(keyBtn.dataset['keybtn']!); return; }
    const unbind = t.closest<HTMLElement>('[data-unbind]');
    if (unbind) { setKeyValue(unbind.dataset['unbind']!, 'key.keyboard.unknown'); return; }
    const resetKey = t.closest<HTMLElement>('[data-resetkey]');
    if (resetKey && !resetKey.hasAttribute('disabled')) { setKeyValue(resetKey.dataset['resetkey']!, null); return; }
    const reset = t.closest<HTMLElement>('[data-reset]');
    if (reset && !reset.hasAttribute('disabled')) {
      const o = OPTION_BY_KEY.get(reset.dataset['reset']!);
      if (o) { setOption(o, null); refreshPanel(); }
      return;
    }
    if (t.closest('[data-hb-toggle]')) {
      work.copyHotbar = !work.copyHotbar;
      markDirty(); refreshPanel();
      return;
    }
    if (t.closest('[data-hb-refresh]') && !t.closest('[disabled]')) {
      const id = pendingHotbar ?? work.hotbarSourceId;
      if (id) { pendingHotbar = id; markDirty(); refreshPanel(); }
      return;
    }
    const toggle = t.closest<HTMLElement>('[data-ctl="bool"]');
    if (toggle) {
      const o = OPTION_BY_KEY.get(toggle.closest<HTMLElement>('[data-opt]')!.dataset['opt']!);
      if (o) setOption(o, getOpt(o.key) === 'true' ? 'false' : 'true', true);
    }
  });

  panel.addEventListener('input', e => {
    const el = e.target as HTMLInputElement;
    if (el.id === 'mc-lang-q') {
      const q = el.value.trim().toLowerCase();
      panel.querySelectorAll<HTMLElement>('.mc-lang').forEach(b => { b.hidden = !!q && !(b.dataset['name'] ?? '').includes(q); });
      return;
    }
    const ram = el.dataset['ram'] as 'min' | 'max' | undefined;
    if (ram) {
      setRam(ram, parseInt(el.value, 10));
      refreshRamFields(el);
      return;
    }
    if (el.dataset['ctl'] === 'slider') {
      const o = OPTION_BY_KEY.get(el.closest<HTMLElement>('[data-opt]')!.dataset['opt']!);
      if (!o || o.ctl.t !== 'slider') return;
      const ui = parseFloat(el.value);
      const file = o.ctl.toFile ? o.ctl.toFile(ui) : o.ctl.int ? String(Math.round(ui)) : fmtFloat(ui);
      el.style.setProperty('--pct', `${((ui - o.ctl.min) / (o.ctl.max - o.ctl.min)) * 100}%`);
      const label = el.parentElement?.querySelector('.opt-value');
      if (label) label.textContent = o.ctl.fmt(ui);
      setOption(o, file);
    }
  });

  panel.addEventListener('change', e => {
    const el = e.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
    const numRam = (el as HTMLElement).dataset['ramnum'] as 'min' | 'max' | undefined;
    if (numRam) {
      const v = parseInt(el.value, 10);
      setRam(numRam, Number.isNaN(v) ? (numRam === 'min' ? work.ramMinMB : work.ramMaxMB) : v);
      refreshPanel();
      return;
    }
    if ((el as HTMLElement).closest('#hb-source')) {
      const id = (el as HTMLInputElement).value;
      if (id) { work.hotbarSourceId = id; pendingHotbar = id; markDirty(); refreshPanel(); }
      return;
    }
    const ctl = (el as HTMLElement).dataset['ctl'];
    if (!ctl) return;
    const o = OPTION_BY_KEY.get(el.closest<HTMLElement>('[data-opt]')!.dataset['opt']!);
    if (!o) return;
    if (ctl === 'select') setOption(o, el.value, dependsOnOthers());
    else if (ctl === 'number') {
      const c = o.ctl.t === 'number' ? o.ctl : null;
      let v = parseInt(el.value, 10);
      if (Number.isNaN(v)) v = parseInt(o.def, 10) || 0;
      if (c) v = Math.min(c.max, Math.max(c.min, v));
      el.value = String(v);
      setOption(o, String(v));
    } else if (ctl === 'text') setOption(o, el.value.trim());
    else if (ctl === 'list') {
      const lines = el.value.split('\n').map(s => s.trim()).filter(Boolean);
      setOption(o, JSON.stringify(lines));
    }
  });
}

/** Resynchronise curseur + champ numérique d'une paire RAM après modification d'un des deux. */
function refreshRamFields(source: HTMLElement): void {
  const panel = document.getElementById('defaults-panel');
  if (!panel) return;
  for (const which of ['min', 'max'] as const) {
    const v = which === 'min' ? work.ramMinMB : work.ramMaxMB;
    const slider = panel.querySelector<HTMLInputElement>(`[data-ram="${which}"]`);
    const num = panel.querySelector<HTMLInputElement>(`[data-ramnum="${which}"]`);
    if (slider && slider !== source) slider.value = String(Math.min(v, RAM_MAX));
    slider?.style.setProperty('--pct', `${((Math.min(v, RAM_MAX) - RAM_MIN) / (RAM_MAX - RAM_MIN)) * 100}%`);
    if (num) num.value = String(v);
  }
}

async function loadFromInstance(): Promise<void> {
  const sel = document.getElementById('defaults-load-select') as HTMLSelectElement | null;
  const inst = getInstances().find(i => i.id === sel?.value);
  if (!inst?.gameDir) { showToast('Cette instance n\'a pas de dossier de jeu.', true); return; }
  try {
    const text = await invoke<string | null>('read_instance_options', { gameDir: inst.gameDir });
    if (text === null) { showToast(`« ${inst.name} » n'a pas encore de fichier options.txt (lancez-la une fois).`, true); return; }
    if (countCustomOptions(work) > 0) {
      const ok = await ask(`Remplacer les options actuelles par celles de « ${inst.name} » ?`, { title: 'Charger les options', kind: 'warning' });
      if (!ok) return;
    }
    const parsed = parseOptionsText(text);
    work.options = parsed.options;
    work.extraOptions = parsed.extraOptions;
    if (parsed.dataVersion !== undefined) work.optionsDataVersion = parsed.dataVersion; else delete work.optionsDataVersion;
    markDirty(); refreshPanel();
    showToast(`Options de « ${inst.name} » chargées (${Object.keys(parsed.options).length} options). Pensez à sauvegarder.`);
  } catch (e) {
    console.warn('Impossible de charger options.txt :', e);
    showToast('Impossible de lire les options de cette instance.', true);
  }
}

// ═════════════════════════════════════════════════════════════
//  Onglet « Moddé »
// ═════════════════════════════════════════════════════════════

interface ConfigEntry { name: string; rel: string; is_dir: boolean; size: number; }

function moddedInstances() { return getInstances().filter(i => i.modLoader !== 'vanilla' && i.gameDir); }

function formatSize(n: number): string {
  if (n < 1024) return `${n} o`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} Ko`;
  return `${(n / 1048576).toFixed(1)} Mo`;
}

function renderModdedTab(): string {
  const list = moddedInstances();
  if (!moddedSourceId && list[0]) moddedSourceId = list[0].id;
  return `
    <p class="defaults-hint">Choisissez des fichiers ou dossiers du dossier <code>config</code> d'une instance moddée : ils seront copiés dans chaque <strong>nouvelle</strong> instance avec un mod loader (sans écraser un fichier déjà présent). Une copie est conservée par le launcher ; elle ne dépend plus de l'instance d'origine.</p>
    <div class="defaults-modded">
      <div class="defaults-card">
        <div class="defaults-card-head">
          <h3>Dossier config d'une instance</h3>
          ${dropdownHtml('modded-source', {
            items: list.length ? list.map(i => ({ value: i.id, label: `${i.name} — ${i.minecraftVersion}` })) : [{ value: '', label: 'Aucune instance moddée' }],
            value: moddedSourceId || list[0]?.id || '', disabled: !list.length, alignRight: true,
          })}
        </div>
        <div class="cfg-tree" id="cfg-tree"></div>
      </div>
      <div class="defaults-card">
        <div class="defaults-card-head"><h3>Éléments par défaut</h3><span class="defaults-card-sub" id="cfg-count"></span></div>
        <div class="cfg-selected" id="cfg-selected"></div>
      </div>
    </div>`;
}

const underSelected = (rel: string): boolean =>
  work.moddedConfigPaths.some(p => rel === p || rel.startsWith(p + '/'));
const hasSelectedAncestor = (rel: string): boolean =>
  work.moddedConfigPaths.some(p => rel.startsWith(p + '/'));

function sourceDir(): string {
  return moddedInstances().find(i => i.id === moddedSourceId)?.gameDir ?? '';
}

async function bindModdedTab(): Promise<void> {
  const sel = document.getElementById('modded-source') as HTMLSelectElement | null;
  sel?.addEventListener('change', () => { moddedSourceId = sel.value; void loadTreeRoot(); });
  const tree = document.getElementById('cfg-tree');
  tree?.addEventListener('click', e => { void onTreeClick(e); });
  tree?.addEventListener('change', e => onTreeCheck(e));
  document.getElementById('cfg-selected')?.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-remove]');
    if (b) removeSelected(b.dataset['remove']!);
  });
  renderSelectedList();
  await loadTreeRoot();
}

async function loadTreeRoot(): Promise<void> {
  const tree = document.getElementById('cfg-tree');
  if (!tree) return;
  if (!sourceDir()) { tree.innerHTML = '<div class="defaults-empty">Créez d\'abord une instance avec un mod loader pour pouvoir choisir ses fichiers de configuration.</div>'; return; }
  tree.innerHTML = '<div class="defaults-empty">Chargement…</div>';
  tree.innerHTML = await renderLevel('', 0);
}

async function renderLevel(rel: string, depth: number): Promise<string> {
  let entries: ConfigEntry[] = [];
  try {
    entries = await invoke<ConfigEntry[]>('list_config_entries', { gameDir: sourceDir(), rel });
  } catch (e) {
    console.warn('Impossible de lister le dossier config :', e);
    return '<div class="defaults-empty">Impossible de lire ce dossier.</div>';
  }
  if (entries.length === 0) {
    return depth === 0
      ? '<div class="defaults-empty">Cette instance n\'a pas de dossier config (ou il est vide). Lancez-la au moins une fois avec ses mods.</div>'
      : '<div class="cfg-empty" style="padding-left:' + (depth * 18 + 30) + 'px">Dossier vide</div>';
  }
  return entries.map(en => {
    const inherited = hasSelectedAncestor(en.rel);
    const checked = underSelected(en.rel);
    return `
      <div class="cfg-node" data-rel="${esc(en.rel)}" data-dir="${en.is_dir}">
        <div class="cfg-row" style="padding-left:${depth * 18 + 8}px">
          ${en.is_dir ? '<button class="cfg-toggle" data-toggle>▸</button>' : '<span class="cfg-toggle-space"></span>'}
          <input type="checkbox" class="cfg-check" data-rel="${esc(en.rel)}" ${checked ? 'checked' : ''} ${inherited ? 'disabled' : ''} />
          <span class="cfg-icon">${en.is_dir ? SVG.folder : SVG.file}</span>
          <span class="cfg-name" data-toggle-name>${esc(en.name)}</span>
          <span class="cfg-size">${en.is_dir ? '' : formatSize(en.size)}</span>
        </div>
        <div class="cfg-children" hidden></div>
      </div>`;
  }).join('');
}

async function onTreeClick(e: Event): Promise<void> {
  const t = e.target as HTMLElement;
  const toggler = t.closest<HTMLElement>('[data-toggle], [data-toggle-name]');
  if (!toggler) return;
  const node = toggler.closest<HTMLElement>('.cfg-node');
  if (!node || node.dataset['dir'] !== 'true') return;
  const children = node.querySelector<HTMLElement>(':scope > .cfg-children')!;
  const arrow = node.querySelector<HTMLElement>(':scope > .cfg-row > .cfg-toggle');
  if (!children.hidden) { children.hidden = true; if (arrow) arrow.textContent = '▸'; return; }
  if (!children.dataset['loaded']) {
    const depth = (node.dataset['rel'] ?? '').split('/').length;
    children.innerHTML = '<div class="cfg-empty">Chargement…</div>';
    children.innerHTML = await renderLevel(node.dataset['rel']!, depth);
    children.dataset['loaded'] = '1';
  }
  children.hidden = false;
  if (arrow) arrow.textContent = '▾';
}

function onTreeCheck(e: Event): void {
  const box = e.target as HTMLInputElement;
  if (!box.classList.contains('cfg-check')) return;
  const rel = box.dataset['rel']!;
  if (box.checked) {
    // Un dossier sélectionné englobe ses éléments : on retire les sélections redondantes.
    work.moddedConfigPaths = work.moddedConfigPaths.filter(p => !p.startsWith(rel + '/'));
    for (const p of [...pendingAdds.keys()]) if (p.startsWith(rel + '/')) pendingAdds.delete(p);
    if (!work.moddedConfigPaths.includes(rel)) work.moddedConfigPaths.push(rel);
    pendingAdds.set(rel, sourceDir());
    pendingRemoves.delete(rel);
  } else {
    removeSelected(rel, false);
  }
  markDirty();
  syncTreeChecks();
  renderSelectedList();
}

function removeSelected(rel: string, rerender = true): void {
  work.moddedConfigPaths = work.moddedConfigPaths.filter(p => p !== rel);
  pendingAdds.delete(rel);
  if (savedPaths.includes(rel)) pendingRemoves.add(rel);
  if (rerender) { markDirty(); syncTreeChecks(); renderSelectedList(); }
}

function syncTreeChecks(): void {
  document.querySelectorAll<HTMLInputElement>('#cfg-tree .cfg-check').forEach(box => {
    const rel = box.dataset['rel']!;
    box.checked = underSelected(rel);
    box.disabled = hasSelectedAncestor(rel);
  });
}

function renderSelectedList(): void {
  const host = document.getElementById('cfg-selected');
  const count = document.getElementById('cfg-count');
  if (!host) return;
  const paths = [...work.moddedConfigPaths].sort((a, b) => a.localeCompare(b));
  if (count) count.textContent = paths.length ? `${paths.length} élément${paths.length > 1 ? 's' : ''}` : '';
  host.innerHTML = paths.length
    ? paths.map(p => {
        const fresh = pendingAdds.has(p);
        return `<div class="cfg-sel-row"><span class="cfg-sel-path" title="config/${esc(p)}">config/${esc(p)}</span>
          ${fresh ? '<span class="cfg-sel-tag">à enregistrer</span>' : ''}
          <button class="key-unbind" data-remove="${esc(p)}" title="Retirer">✕</button></div>`;
      }).join('')
    : '<div class="defaults-empty">Aucun élément : les nouvelles instances moddées n\'auront pas de configuration pré-remplie.</div>';
}

// Les valeurs par défaut vivent aussi dans appState : réexport pratique pour les tests.
export function getWorkingDefaults(): InstanceDefaults { return work; }
export function currentDefaultsInState(): InstanceDefaults { return appState.instanceDefaults; }
