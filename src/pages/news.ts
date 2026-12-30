// ============================================================
//  XoeLauncher — pages/news.ts
//  Onglet Actualités : articles de mises à jour Minecraft (Java / Bedrock) du site officiel,
//  en cartes, avec recherche, filtres (jeu, importance, version), tri et pagination.
// ============================================================
import { getNews, findNews, refreshNews, newsStatus, newsRefreshedAt, onNewsChanged, type NewsArticle } from '../news/api';
import { emptyFilters, matchesFilters, matchesSearch, sortArticles, knownVersions, ORDER_LABELS, type NewsFilters, type NewsOrder } from '../news/filters';
import { bindFilterControls, filterControlsHtml, versionItems } from '../news/filterUi';
import { disposeNewsArticle, fullDateFr, renderNewsArticle, tagsHtml } from './newsArticle';
import { takePendingNewsOpen } from '../pageContext';
import { escapeHtml } from '../modrinth/format';
import { IC } from '../modrinth/icons';
import { dropdownHtml, type DDItem } from '../components/dropdown';

const PER_PAGE = 10;
const REFRESH_EVERY = 5 * 60_000;

/** État conservé quand on change d'onglet du launcher. */
const st = {
  q: '',
  filters: emptyFilters() as NewsFilters,
  order: 'date-desc' as NewsOrder,
  page: 1,
  openId: null as string | null,
};

let unsubscribe: (() => void) | null = null;
let root: HTMLElement | null = null;

export function renderNews(): string {
  return `<div class="nw-page" id="nw-root"></div>`;
}

export function disposeNews(): void {
  unsubscribe?.(); unsubscribe = null;
  disposeNewsArticle();
  root = null;
}

export async function initNews(): Promise<void> {
  root = document.getElementById('nw-root');
  if (!root) return;
  const pending = takePendingNewsOpen();
  if (pending) st.openId = pending;
  if (st.openId) { openArticle(st.openId, false); }
  else showList();

  unsubscribe?.();
  unsubscribe = onNewsChanged(() => {
    if (!st.openId && root?.isConnected) updateList();
  });
  if (Date.now() - newsRefreshedAt() > REFRESH_EVERY || getNews().length === 0) void refreshNews();
}

// ─── Article ─────────────────────────────────────────────────

function openArticle(id: string, remember = true): void {
  if (!root) return;
  const a = findNews(id);
  if (!a) { st.openId = null; showList(); return; }
  if (remember) st.openId = id;
  document.getElementById('main-content')?.scrollTo?.({ top: 0 });
  void renderNewsArticle(root, a, {
    onBack: () => { st.openId = null; disposeNewsArticle(); showList(); },
  });
}

// ─── Liste ───────────────────────────────────────────────────

function showList(): void {
  if (!root) return;
  root.innerHTML = `
    <div class="nw-head">
      <div>
        <p class="page-eyebrow">Minecraft</p>
        <h1 class="page-title">Actualités</h1>
      </div>
    </div>
    <div class="nw-toolbar">
      <label class="nw-search">${IC.search}
        <input type="text" id="nw-q" value="${escapeHtml(st.q)}" placeholder="Rechercher un article…" autocomplete="off" spellcheck="false" />
      </label>
      ${dropdownHtml('nw-order', {
        items: (Object.keys(ORDER_LABELS) as NewsOrder[]).map(o => ({ value: o, label: ORDER_LABELS[o] })),
        value: st.order,
      })}
      <button class="nw-refresh" id="nw-refresh" title="Actualiser">${IC.refresh}</button>
    </div>
    <div class="nw-filters" id="nw-filters"></div>
    <div class="nw-status" id="nw-status"></div>
    <div class="nw-grid" id="nw-grid"></div>
    <div class="mr-pager nw-pager" id="nw-pager"></div>`;

  const filtersEl = root.querySelector<HTMLElement>('#nw-filters')!;
  const renderFilters = (): void => {
    filtersEl.innerHTML = filterControlsHtml(st.filters, 'nw', knownVersions(getNews()));
    bindFilterControls(filtersEl, 'nw', st.filters, () => { st.page = 1; updateList(); });
  };
  renderFilters();
  root.dataset['filtersVersions'] = String(knownVersions(getNews()).length);

  root.querySelector<HTMLInputElement>('#nw-q')?.addEventListener('input', e => {
    st.q = (e.target as HTMLInputElement).value; st.page = 1; updateList();
  });
  root.querySelector<HTMLSelectElement>('#nw-order')?.addEventListener('change', e => {
    st.order = (e.target as HTMLSelectElement).value as NewsOrder; st.page = 1; updateList();
  });
  root.querySelector('#nw-refresh')?.addEventListener('click', () => { void refreshNews(); });
  root.querySelector('#nw-pager')?.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-page]');
    if (!b || b.hasAttribute('disabled')) return;
    st.page = Number(b.dataset['page']);
    updateList();
    root?.scrollIntoView?.({ block: 'start' });
    document.getElementById('main-content')?.scrollTo?.({ top: 0 });
  });
  root.querySelector('#nw-grid')?.addEventListener('click', e => {
    const card = (e.target as HTMLElement).closest<HTMLElement>('[data-article]');
    if (card) openArticle(card.dataset['article']!);
  });
  updateList();
}

function visible(): NewsArticle[] {
  return sortArticles(getNews().filter(a => matchesFilters(a, st.filters) && matchesSearch(a, st.q)), st.order);
}

function cardHtml(a: NewsArticle): string {
  return `
    <div class="nw-card" data-article="${escapeHtml(a.id)}">
      <div class="nw-card-img" ${a.image ? `style="background-image:url('${escapeHtml(a.image)}')"` : ''}>
        ${a.image ? '' : `<span class="nw-card-noimg">${IC.book}</span>`}
      </div>
      <div class="nw-card-body">
        <div class="nw-card-title">${escapeHtml(a.title)}</div>
        <div class="nw-tags">${tagsHtml(a)}</div>
        <div class="nw-card-date">${IC.calendar}<span>${escapeHtml(fullDateFr(a.date) || 'Date inconnue')}</span></div>
      </div>
    </div>`;
}

export function pagerHtml(page: number, pages: number): string {
  if (pages <= 1) return '';
  const nums = new Set<number>([1, pages, page - 1, page, page + 1]);
  const sorted = [...nums].filter(n => n >= 1 && n <= pages).sort((a, c) => a - c);
  let out = `<button class="mr-page" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>${IC.left}</button>`;
  let prev = 0;
  for (const n of sorted) {
    if (n - prev > 1) out += `<span class="mr-page-gap">…</span>`;
    out += `<button class="mr-page ${n === page ? 'active' : ''}" data-page="${n}">${n}</button>`;
    prev = n;
  }
  out += `<button class="mr-page" data-page="${page + 1}" ${page >= pages ? 'disabled' : ''}>${IC.right}</button>`;
  return out;
}

function updateList(): void {
  if (!root) return;
  const grid = root.querySelector<HTMLElement>('#nw-grid');
  const pager = root.querySelector<HTMLElement>('#nw-pager');
  const status = root.querySelector<HTMLElement>('#nw-status');
  if (!grid || !pager || !status) return;

  const list = visible();
  const pages = Math.max(1, Math.ceil(list.length / PER_PAGE));
  st.page = Math.min(Math.max(1, st.page), pages);
  const slice = list.slice((st.page - 1) * PER_PAGE, st.page * PER_PAGE);

  const s = newsStatus();
  if (slice.length > 0) {
    grid.innerHTML = slice.map(cardHtml).join('');
  } else if (s.loading && s.count === 0) {
    grid.innerHTML = `<div class="mr-state nw-span">Chargement des articles…</div>`;
  } else if (s.error && s.count === 0) {
    grid.innerHTML = `<div class="mr-state mr-state-error nw-span"><span>${escapeHtml(s.error)}</span>
      <button class="nw-open" id="nw-retry"><span>Réessayer</span></button></div>`;
    grid.querySelector('#nw-retry')?.addEventListener('click', () => { void refreshNews(); });
  } else {
    grid.innerHTML = `<div class="mr-state nw-span">Aucun article ne correspond à ta recherche.</div>`;
  }
  pager.innerHTML = pagerHtml(st.page, pages);

  status.innerHTML = [
    `${list.length} article${list.length > 1 ? 's' : ''}`,
    s.loading ? `<span class="nw-loading">Chargement de l'historique…</span>` : '',
    s.error && s.count > 0 ? `<span class="nw-err">${escapeHtml(s.error)}</span>` : '',
  ].filter(Boolean).join(' · ');

  // Les versions connues s'enrichissent pendant le chargement de l'historique.
  const n = knownVersions(getNews()).length;
  if (root.dataset['filtersVersions'] !== String(n)) {
    root.dataset['filtersVersions'] = String(n);
    const dd = root.querySelector<HTMLElement & { items: DDItem[] }>('#nw-version');
    if (dd) dd.items = versionItems(knownVersions(getNews()), st.filters.version);
  }
}
