// ============================================================
//  XoeLauncher — pages/gallery.ts
//  Onglet Galerie : captures d'écran de toutes les instances (<gameDir>/screenshots),
//  grille à défilement (images chargées à l'approche, déchargées quand elles s'éloignent),
//  tri par date, filtre d'instances, recherche, visionneuse avec infos et actions.
// ============================================================
import { invoke } from '@tauri-apps/api/core';
import { getInstances, getInstanceById, resolveInstanceImage } from '../instances';
import { escapeHtml } from '../modrinth/format';
import { IC } from '../modrinth/icons';
import { dropdownHtml } from '../components/dropdown';
import { pagerHtml } from './news';
import { showToast } from '../toast';
import { setHomeBackground } from '../homeBackground';
import {
  ORDER_LABELS, filterShots, formatBytes, formatShotDate, sortShots, toShot,
  type GalleryEntry, type GalleryOrder, type Shot,
} from '../gallery/model';

const PER_PAGE = 20;
const MAX_PARALLEL = 3;
const MARGIN = '700px 0px';

/** État conservé quand on change d'onglet du launcher. */
const st = { q: '', instanceIds: [] as string[], order: 'date-desc' as GalleryOrder, page: 1 };

let root: HTMLElement | null = null;
let all: Shot[] = [];
let shown: Shot[] = [];
let loading = false;
let observer: IntersectionObserver | null = null;
let seq = 0;

// Chargement des vignettes : file d'attente + URL objet par index affiché.
const urls = new Map<number, string>();
const wanted = new Set<number>();
const queue: number[] = [];
let running = 0;

let lightbox: HTMLElement | null = null;
let lightboxKey: ((e: KeyboardEvent) => void) | null = null;

const instName = (id: string): string => getInstanceById(id)?.name ?? 'Instance supprimée';

export function renderGallery(): string {
  return `<div class="ga-page" id="ga-root"></div>`;
}

export function disposeGallery(): void {
  closeViewer();
  teardownGrid();
  root = null;
}

export async function initGallery(): Promise<void> {
  root = document.getElementById('ga-root');
  if (!root) return;
  drawShell();
  await reload();
}

// ─── Données ─────────────────────────────────────────────────

async function reload(): Promise<void> {
  if (loading) return;
  loading = true;
  setStatus('Analyse des dossiers de captures…');
  try {
    const roots = getInstances().filter(i => i.gameDir).map(i => ({ id: i.id, gameDir: i.gameDir! }));
    const list = await invoke<GalleryEntry[]>('list_gallery', { roots });
    all = list.map(toShot);
  } catch (e) {
    console.warn('Impossible de lister les captures :', e);
    all = [];
    setStatus('Impossible de lire les captures d\'écran.');
  }
  loading = false;
  if (!root?.isConnected) return;
  // Retire les filtres d'instances qui n'ont plus de capture.
  const present = new Set(all.map(s => s.instanceId));
  st.instanceIds = st.instanceIds.filter(id => present.has(id));
  drawChips();
  applyFilters();
}

// ─── Page ────────────────────────────────────────────────────

function drawShell(): void {
  if (!root) return;
  root.innerHTML = `
    <div class="nw-head">
      <div>
        <p class="page-eyebrow">Captures d'écran</p>
        <h1 class="page-title">Galerie</h1>
      </div>
      <span class="ga-count" id="ga-count"></span>
    </div>
    <div class="nw-toolbar">
      <label class="nw-search">${IC.search}
        <input type="text" id="ga-q" value="${escapeHtml(st.q)}" placeholder="Rechercher une capture ou une instance…" autocomplete="off" spellcheck="false" />
      </label>
      ${dropdownHtml('ga-order', {
        items: (Object.keys(ORDER_LABELS) as GalleryOrder[]).map(o => ({ value: o, label: ORDER_LABELS[o] })),
        value: st.order,
      })}
      <button class="nw-refresh" id="ga-refresh" title="Actualiser">${IC.refresh}</button>
    </div>
    <div class="nw-filters" id="ga-chips"></div>
    <div class="nw-status" id="ga-status"></div>
    <div class="ga-grid" id="ga-grid"></div>
    <div class="mr-pager nw-pager" id="ga-pager"></div>`;

  root.querySelector<HTMLInputElement>('#ga-q')?.addEventListener('input', e => {
    st.q = (e.target as HTMLInputElement).value; st.page = 1; applyFilters();
  });
  root.querySelector('#ga-order')?.addEventListener('change', e => {
    st.order = (e.target as HTMLInputElement).value as GalleryOrder; st.page = 1; applyFilters();
  });
  root.querySelector('#ga-refresh')?.addEventListener('click', () => { void reload(); });
  root.querySelector('#ga-pager')?.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-page]');
    if (!b || b.hasAttribute('disabled')) return;
    st.page = Number(b.dataset['page']);
    buildGrid();
    document.getElementById('main-content')?.scrollTo?.({ top: 0 });
  });
  root.querySelector('#ga-grid')?.addEventListener('click', e => {
    const cell = (e.target as HTMLElement).closest<HTMLElement>('[data-i]');
    if (cell) openViewer(Number(cell.dataset['i']));
  });
}

function setStatus(text: string): void {
  const el = root?.querySelector<HTMLElement>('#ga-status');
  if (el) { el.textContent = text; el.classList.toggle('hidden', !text); }
}

function drawChips(): void {
  const el = root?.querySelector<HTMLElement>('#ga-chips');
  if (!el) return;
  const counts = new Map<string, number>();
  all.forEach(s => counts.set(s.instanceId, (counts.get(s.instanceId) ?? 0) + 1));
  if (counts.size < 2) { el.innerHTML = ''; return; }
  const ids = [...counts.keys()].sort((a, b) => instName(a).localeCompare(instName(b)));
  el.innerHTML = `
    <div class="nw-fgroup">
      <span class="nw-flabel">Instances</span>
      <div class="nw-chips">
        <button class="nw-chip ${st.instanceIds.length === 0 ? 'active' : ''}" data-inst="">Toutes</button>
        ${ids.map(id => `<button class="nw-chip ${st.instanceIds.includes(id) ? 'active' : ''}" data-inst="${escapeHtml(id)}">${escapeHtml(instName(id))} <span class="ga-chip-n">${counts.get(id)}</span></button>`).join('')}
      </div>
    </div>`;
  el.querySelectorAll<HTMLElement>('[data-inst]').forEach(b => b.addEventListener('click', () => {
    const id = b.dataset['inst']!;
    if (!id) st.instanceIds = [];
    else st.instanceIds = st.instanceIds.includes(id) ? st.instanceIds.filter(x => x !== id) : [...st.instanceIds, id];
    drawChips();
    st.page = 1;
    applyFilters();
  }));
}

function applyFilters(): void {
  shown = sortShots(filterShots(all, st.instanceIds, st.q, instName), st.order);
  const count = root?.querySelector<HTMLElement>('#ga-count');
  if (count) count.textContent = all.length ? `${shown.length} capture${shown.length > 1 ? 's' : ''}${shown.length !== all.length ? ` sur ${all.length}` : ''}` : '';
  if (loading) return;
  setStatus(all.length === 0
    ? 'Aucune capture d\'écran trouvée dans tes instances. Appuie sur F2 en jeu pour en prendre une.'
    : shown.length === 0 ? 'Aucune capture ne correspond à ta recherche.' : '');
  buildGrid();
}

// ─── Grille à chargement progressif ──────────────────────────

function teardownGrid(): void {
  seq++;
  observer?.disconnect(); observer = null;
  urls.forEach(u => URL.revokeObjectURL(u));
  urls.clear(); wanted.clear(); queue.length = 0;
}

function buildGrid(): void {
  const grid = root?.querySelector<HTMLElement>('#ga-grid');
  if (!grid) return;
  teardownGrid();
  const pages = Math.max(1, Math.ceil(shown.length / PER_PAGE));
  st.page = Math.min(Math.max(1, st.page), pages);
  const from = (st.page - 1) * PER_PAGE;
  grid.innerHTML = shown.slice(from, from + PER_PAGE).map((s, k) => `
    <button class="ga-cell" data-i="${from + k}" title="${escapeHtml(s.name)}">
      <span class="ga-cell-info"><b>${escapeHtml(instName(s.instanceId))}</b><i>${escapeHtml(formatShotDate(s.ts))}</i></span>
    </button>`).join('');
  const pager = root?.querySelector<HTMLElement>('#ga-pager');
  if (pager) pager.innerHTML = shown.length > PER_PAGE ? pagerHtml(st.page, pages) : '';

  observer = new IntersectionObserver(entries => {
    for (const en of entries) {
      const i = Number((en.target as HTMLElement).dataset['i']);
      if (en.isIntersecting) want(i); else unwant(i);
    }
  }, { rootMargin: MARGIN });
  grid.querySelectorAll('.ga-cell').forEach(c => observer!.observe(c));
}

function cellOf(i: number): HTMLElement | null {
  return root?.querySelector<HTMLElement>(`.ga-cell[data-i="${i}"]`) ?? null;
}

function want(i: number): void {
  if (wanted.has(i)) return;
  wanted.add(i);
  if (!urls.has(i)) { queue.push(i); pump(); }
}

function unwant(i: number): void {
  wanted.delete(i);
  const qi = queue.indexOf(i);
  if (qi >= 0) queue.splice(qi, 1);
  const u = urls.get(i);
  if (u) { URL.revokeObjectURL(u); urls.delete(i); }
  cellOf(i)?.querySelector('img')?.remove();
  cellOf(i)?.classList.remove('loaded');
}

function pump(): void {
  while (running < MAX_PARALLEL && queue.length) {
    const i = queue.shift()!;
    if (!wanted.has(i)) continue;
    running++;
    const mine = seq;
    void loadShot(shown[i]!).then(url => {
      running--;
      if (mine !== seq || !url) { if (url) URL.revokeObjectURL(url); pump(); return; }
      if (!wanted.has(i)) { URL.revokeObjectURL(url); pump(); return; }
      urls.set(i, url);
      const cell = cellOf(i);
      if (cell) {
        const img = document.createElement('img');
        img.alt = ''; img.draggable = false; img.src = url;
        cell.prepend(img); cell.classList.add('loaded');
      }
      pump();
    });
  }
}

async function loadShot(s: Shot): Promise<string | null> {
  try {
    const b64: string = await invoke('read_screenshot_base64', { gameDir: s.gameDir, path: s.path });
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
    return URL.createObjectURL(new Blob([bytes], { type: s.name.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg' }));
  } catch (e) {
    console.warn('Capture illisible :', s.path, e);
    return null;
  }
}

// ─── Visionneuse ─────────────────────────────────────────────

function closeViewer(): void {
  lightbox?.remove(); lightbox = null;
  if (lightboxKey) { document.removeEventListener('keydown', lightboxKey, true); lightboxKey = null; }
}

function openViewer(start: number): void {
  closeViewer();
  let i = start;
  let viewUrl: string | null = null;
  let token = 0;
  let confirming = false;

  const el = document.createElement('div');
  el.className = 'modal-overlay visible mr-lightbox ga-viewer';
  (document.getElementById('app') ?? document.body).appendChild(el);
  lightbox = el;

  const freeUrl = (): void => { if (viewUrl) { URL.revokeObjectURL(viewUrl); viewUrl = null; } };

  const draw = (): void => {
    const s = shown[i];
    if (!s) { closeViewer(); return; }
    freeUrl();
    const mine = ++token;
    el.innerHTML = `
      <button class="mr-lb-close" id="ga-close">${IC.close}</button>
      ${shown.length > 1 ? `<button class="mr-lb-nav left" id="ga-prev">${IC.left}</button><button class="mr-lb-nav right" id="ga-next">${IC.right}</button>` : ''}
      <figure class="mr-lb-fig ga-fig">
        <div class="ga-stage"><span class="ga-spin"></span><img id="ga-big" alt="" style="visibility:hidden" /></div>
        <figcaption class="ga-info">
          <div class="ga-info-grid">
            <div><span>Instance</span><b class="ga-inst"><span class="ga-inst-ic" id="ga-inst-ic"></span>${escapeHtml(instName(s.instanceId))}</b></div>
            <div><span>Fichier</span><b title="${escapeHtml(s.name)}">${escapeHtml(s.name)}</b></div>
            <div><span>Date${s.fromName ? '' : ' du fichier'}</span><b>${escapeHtml(formatShotDate(s.ts, true))}</b></div>
            <div><span>Taille</span><b>${escapeHtml(formatBytes(s.size))}</b></div>
            <div><span>Dimensions</span><b id="ga-dim">…</b></div>
            <div><span>Position</span><b>${i + 1} / ${shown.length}</b></div>
          </div>
          <div class="ga-actions">
            <button class="ga-btn" id="ga-reveal">${IC.folder}<span>Ouvrir dans l'explorateur</span></button>
            <button class="ga-btn" id="ga-bg">${IC.image}<span>Définir comme fond d'écran de l'Accueil</span></button>
            <button class="ga-btn" id="ga-copy">${IC.copy}<span>Copier</span></button>
            <button class="ga-btn danger" id="ga-del">${IC.trash}<span>Supprimer</span></button>
          </div>
        </figcaption>
      </figure>`;

    el.querySelector('#ga-close')?.addEventListener('click', closeViewer);
    el.querySelector('#ga-prev')?.addEventListener('click', e => { e.stopPropagation(); step(-1); });
    el.querySelector('#ga-next')?.addEventListener('click', e => { e.stopPropagation(); step(1); });
    el.querySelector('#ga-reveal')?.addEventListener('click', () => {
      invoke('reveal_in_explorer', { path: s.path }).catch(err => showToast(`Impossible d'ouvrir l'explorateur : ${err}`, true));
    });
    el.querySelector('#ga-bg')?.addEventListener('click', () => {
      setHomeBackground(s.path)
        .then(() => showToast("Fond d'écran de l'Accueil mis à jour"))
        .catch(err => showToast(`Impossible de définir le fond d'écran : ${err}`, true));
    });
    el.querySelector('#ga-copy')?.addEventListener('click', () => { void copyImage(el.querySelector<HTMLImageElement>('#ga-big')!); });
    el.querySelector('#ga-del')?.addEventListener('click', () => askDelete(s));

    const inst = getInstanceById(s.instanceId);
    void resolveInstanceImage(inst?.icon).then(src => {
      const ic = el.querySelector<HTMLElement>('#ga-inst-ic');
      if (mine === token && ic && src) ic.innerHTML = `<img src="${src}" alt="" />`;
    });

    // Image : celle de la grille si elle est déjà chargée, sinon lecture du fichier.
    void loadShot(s).then(url => {
      if (!url) return;
      if (mine !== token) { URL.revokeObjectURL(url); return; }
      viewUrl = url;
      const big = el.querySelector<HTMLImageElement>('#ga-big');
      if (!big) return;
      big.onload = () => {
        big.style.visibility = 'visible';
        el.querySelector('.ga-spin')?.remove();
        const d = el.querySelector('#ga-dim');
        if (d) d.textContent = `${big.naturalWidth} × ${big.naturalHeight} px`;
      };
      big.src = url;
    });
  };

  const step = (d: number): void => { if (confirming || !shown.length) return; i = (i + d + shown.length) % shown.length; draw(); };

  const askDelete = (s: Shot): void => {
    confirming = true;
    const dlg = document.createElement('div');
    dlg.className = 'modal-overlay visible ga-confirm';
    dlg.innerHTML = `
      <div class="modal-card">
        <h2 class="modal-title">Supprimer cette capture ?</h2>
        <p class="modal-sub"><strong>${escapeHtml(s.name)}</strong><br/>Le fichier sera supprimé définitivement de l'instance « ${escapeHtml(instName(s.instanceId))} ».</p>
        <div class="modal-actions">
          <button class="btn-primary ga-danger" id="ga-yes">${IC.trash}<span>Supprimer</span></button>
          <button class="btn-ghost" id="ga-no">Annuler</button>
        </div>
      </div>`;
    el.appendChild(dlg);
    const close = (): void => { dlg.remove(); confirming = false; };
    dlg.querySelector('#ga-no')?.addEventListener('click', close);
    dlg.addEventListener('mousedown', e => { if (e.target === dlg) close(); });
    dlg.querySelector('#ga-yes')?.addEventListener('click', async () => {
      try {
        await invoke('delete_screenshot', { gameDir: s.gameDir, path: s.path });
      } catch (err) { close(); showToast(`Suppression impossible : ${err}`, true); return; }
      close();
      all = all.filter(x => x.path !== s.path);
      showToast('Capture supprimée.');
      drawChips();
      applyFilters();
      if (shown.length === 0) { closeViewer(); return; }
      i = Math.min(i, shown.length - 1);
      draw();
    });
  };

  el.addEventListener('mousedown', e => { if (e.target === el) closeViewer(); });
  lightboxKey = e => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      const c = el.querySelector<HTMLElement>('.ga-confirm');
      if (c) { c.remove(); confirming = false; } else closeViewer();
    } else if (e.key === 'ArrowLeft') step(-1);
    else if (e.key === 'ArrowRight') step(1);
  };
  document.addEventListener('keydown', lightboxKey, true);
  const prevRemove = el.remove.bind(el);
  el.remove = () => { freeUrl(); prevRemove(); };
  draw();
}

/** Copie l'image affichée dans le presse-papiers (en PNG, seul format largement accepté). */
async function copyImage(img: HTMLImageElement): Promise<void> {
  if (!img.naturalWidth) { showToast('L\'image n\'est pas encore chargée.', true); return; }
  try {
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
    canvas.getContext('2d')!.drawImage(img, 0, 0);
    const blob: Blob = await new Promise((res, rej) => canvas.toBlob(b => (b ? res(b) : rej(new Error('conversion'))), 'image/png'));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    showToast('Capture copiée dans le presse-papiers.');
  } catch (e) {
    showToast(`Copie impossible : ${e instanceof Error ? e.message : e}`, true);
  }
}
