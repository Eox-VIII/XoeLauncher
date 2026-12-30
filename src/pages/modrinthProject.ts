// ============================================================
//  XoeLauncher — pages/modrinthProject.ts
//  Page d'un projet Modrinth : Description / Galerie / Changelog / Versions,
//  page d'une version, panneaux latéraux, visionneuse d'images.
// ============================================================
import { invoke } from '@tauri-apps/api/core';
import {
  apiErrorMessage, getProject, getProjectMembers, getProjectVersions, getProjects, getVersion, kindOfProject,
  loadTags,
  type GalleryImage, type Project, type ProjectKind, type TeamMember, type Tags, type Version,
} from '../modrinth/api';
import {
  categoryLabel, compactNumber, envLabel, escapeHtml, fileSize, fullDate, groupGameVersions, loaderLabel,
  relativeDate, shortDate,
} from '../modrinth/format';
import { IC } from '../modrinth/icons';
import { loaderIcon } from '../modrinth/loaderIcons';
import { dropdownHtml } from '../components/dropdown';
import { openInstallDialog } from '../modrinth/installer';
import { bindMarkdownLinks, renderMarkdown, sanitizeSvg } from '../modrinth/markdown';
import type { ModrinthView, ProjectTab } from '../modrinth/state';

const GAMES_MAX = 8;

export interface ProjectCtx {
  view: Extract<ModrinthView, { type: 'project' }>;
  tags: Tags | null;
  onBack: () => void;
  onOpenProject: (slug: string) => void;
  onOpenUser: (username: string) => void;
  onChangeView: (v: ModrinthView) => void;
}

interface Loaded {
  project: Project;
  versions: Version[];
  members: TeamMember[];
  kind: ProjectKind;
  tags: Tags | null;
}

let seq = 0;
let loaded: Loaded | null = null;
let lightbox: HTMLElement | null = null;
let lightboxKey: ((e: KeyboardEvent) => void) | null = null;

// Filtres de l'onglet Versions (conservés tant qu'on reste sur le même projet)
const vf = { game: '', loader: '', channel: '', page: 1 };
let vfSlug = '';
const PAGE = 20;
let changelogLimit = 10;

export function disposeProjectPage(): void {
  seq++;
  closeLightbox();
}

function toTop(el: HTMLElement): void { el.closest('.main')?.scrollTo({ top: 0 }); }

function openExternal(url: string): void { void invoke('open_browser', { url }).catch(() => {}); }

// ─── Chargement ──────────────────────────────────────────────

export function renderProjectPage(root: HTMLElement, ctx: ProjectCtx): void {
  const my = ++seq;
  closeLightbox();
  if (vfSlug !== ctx.view.slug) { vfSlug = ctx.view.slug; vf.game = ''; vf.loader = ''; vf.channel = ''; vf.page = 1; changelogLimit = 10; }

  if (loaded && (loaded.project.slug === ctx.view.slug || loaded.project.id === ctx.view.slug)) {
    paint(root, ctx, loaded);
    return;
  }
  root.innerHTML = `
    <div class="mr-project">
      <button class="mr-back" id="mr-back">${IC.back}<span>Retour</span></button>
      <div class="mr-state">Chargement du projet…</div>
    </div>`;
  root.querySelector('#mr-back')?.addEventListener('click', ctx.onBack);

  void (async () => {
    try {
      const [project, versions, members, tags] = await Promise.all([
        getProject(ctx.view.slug),
        getProjectVersions(ctx.view.slug),
        getProjectMembers(ctx.view.slug).catch(() => [] as TeamMember[]),
        ctx.tags ? Promise.resolve(ctx.tags) : loadTags().catch(() => null),
      ]);
      if (my !== seq) return;
      loaded = { project, versions, members, tags, kind: kindOfProject(project.project_type, project.loaders, tags) };
      paint(root, ctx, loaded);
    } catch (e) {
      if (my !== seq) return;
      root.innerHTML = `
        <div class="mr-project">
          <button class="mr-back" id="mr-back">${IC.back}<span>Retour</span></button>
          <div class="mr-state mr-state-error"><p>${escapeHtml(apiErrorMessage(e))}</p>
            <button class="btn-ghost" id="mr-retry">${IC.refresh}<span>Réessayer</span></button></div>
        </div>`;
      root.querySelector('#mr-back')?.addEventListener('click', ctx.onBack);
      root.querySelector('#mr-retry')?.addEventListener('click', () => renderProjectPage(root, ctx));
    }
  })();
}

// ─── Page ────────────────────────────────────────────────────

function paint(root: HTMLElement, ctx: ProjectCtx, L: Loaded): void {
  const { project: p, kind } = L;
  const tab = ctx.view.tab;
  const tabs: { key: ProjectTab; label: string; count?: number }[] = [
    { key: 'description', label: 'Description' },
    ...(p.gallery.length ? [{ key: 'gallery' as const, label: 'Galerie', count: p.gallery.length }] : []),
    { key: 'changelog', label: 'Changelog' },
    { key: 'versions', label: 'Versions', count: L.versions.length },
  ];
  const loaderNames = new Set(L.tags?.loaders.map(l => l.name) ?? []);
  const catTags = p.categories.filter(c => !loaderNames.has(c)).concat(p.additional_categories);
  const env = kind === 'mod' || kind === 'modpack' ? envLabel(p.client_side, p.server_side) : null;

  root.innerHTML = `
    <div class="mr-project">
      <button class="mr-back" id="mr-back">${IC.back}<span>Retour</span></button>
      <header class="mr-phead">
        ${p.icon_url ? `<img class="mr-icon mr-icon-lg" src="${escapeHtml(p.icon_url)}" alt="" referrerpolicy="no-referrer" />` : `<div class="mr-icon mr-icon-lg mr-icon-empty">${IC.box}</div>`}
        <div class="mr-phead-main">
          <h1>${escapeHtml(p.title)}</h1>
          <p class="mr-phead-desc">${escapeHtml(p.description)}</p>
          <div class="mr-card-stats mr-card-stats-inline">
            <span title="Téléchargements">${IC.download}<b>${compactNumber(p.downloads)}</b> téléchargements</span>
            <span title="Abonnés">${IC.heart}<b>${compactNumber(p.followers)}</b> abonnés</span>
          </div>
          <div class="mr-card-tags">
            ${env ? `<span class="mr-tag">${env === 'Client' ? IC.monitor : env === 'Serveur' ? IC.server : IC.both}${env}</span>` : ''}
            ${catTags.map(c => {
              const t = L.tags?.categories.find(x => x.name === c);
              return `<span class="mr-tag">${t ? sanitizeSvg(t.icon) : ''}${escapeHtml(categoryLabel(c))}</span>`;
            }).join('')}
          </div>
        </div>
        <div class="mr-phead-actions">
          <button class="btn-primary mr-dl-btn" id="mr-download">${IC.download}<span>Télécharger</span></button>
          <button class="btn-ghost" id="mr-open-web" title="Ouvrir sur modrinth.com">${IC.external}<span>Modrinth</span></button>
        </div>
      </header>
      <nav class="mr-ptabs">
        ${tabs.map(t => `<button class="mr-ptab ${tab === t.key ? 'active' : ''}" data-tab="${t.key}">${t.label}${t.count !== undefined ? `<span class="mr-ptab-count">${t.count}</span>` : ''}</button>`).join('')}
      </nav>
      <div class="mr-pbody">
        <section class="mr-pmain" id="mr-pmain"></section>
        <aside class="mr-pside">${sideHtml(L)}</aside>
      </div>
    </div>`;

  root.querySelector('#mr-back')?.addEventListener('click', ctx.onBack);
  root.querySelector('#mr-open-web')?.addEventListener('click', () => openExternal(`https://modrinth.com/${p.project_type}/${p.slug}`));
  root.querySelector('#mr-download')?.addEventListener('click', () => {
    void openInstallDialog({ project: p, kind, versions: L.versions });
  });
  root.querySelectorAll<HTMLElement>('[data-tab]').forEach(b => b.addEventListener('click', () => {
    const next: ModrinthView = { type: 'project', slug: ctx.view.slug, tab: b.dataset['tab'] as ProjectTab };
    ctx.onChangeView(next);
    ctx.view = next as ProjectCtx['view'];
    paint(root, ctx, L);
    toTop(root);
  }));
  root.querySelector('#mr-games-more')?.addEventListener('click', e => {
    const btn = e.currentTarget as HTMLElement;
    const box = root.querySelector('#mr-games');
    const open = box?.classList.toggle('expanded');
    btn.textContent = open ? 'Afficher moins' : `Afficher plus (${btn.dataset['total']})`;
  });
  root.querySelectorAll<HTMLElement>('[data-user]').forEach(b => b.addEventListener('click', () => ctx.onOpenUser(b.dataset['user']!)));
  root.querySelectorAll<HTMLElement>('[data-ext]').forEach(a => a.addEventListener('click', e => {
    e.preventDefault(); openExternal(a.dataset['ext']!);
  }));

  const main = root.querySelector<HTMLElement>('#mr-pmain')!;
  if (ctx.view.versionId && tab === 'versions') renderVersionPage(main, root, ctx, L);
  else if (tab === 'description') renderDescription(main, ctx, L);
  else if (tab === 'gallery') renderGallery(main, L);
  else if (tab === 'changelog') renderChangelog(main, root, ctx, L);
  else renderVersions(main, root, ctx, L);
}

// ─── Panneaux latéraux ───────────────────────────────────────

function sideHtml(L: Loaded): string {
  const { project: p, kind } = L;
  const games = groupGameVersions(p.game_versions, L.tags?.gameVersions ?? []);
  const loaders = p.loaders.filter(l => l !== 'minecraft' && l !== 'datapack');
  const env = kind === 'mod' || kind === 'modpack' ? envLabel(p.client_side, p.server_side) : null;

  const links: [string, string, string][] = [];
  if (p.issues_url) links.push([IC.bug, 'Signaler un bug', p.issues_url]);
  if (p.source_url) links.push([IC.code, 'Code source', p.source_url]);
  if (p.wiki_url) links.push([IC.book, 'Wiki', p.wiki_url]);
  if (p.discord_url) links.push([IC.chat, 'Discord', p.discord_url]);
  for (const d of p.donation_urls ?? []) links.push([IC.gift, `Soutenir (${d.platform})`, d.url]);

  const panel = (title: string, inner: string): string =>
    inner ? `<div class="mr-panel"><h3>${title}</h3>${inner}</div>` : '';

  const members = L.members.slice().sort((a, b) => a.ordering - b.ordering).map(m => `
    <button class="mr-member" data-user="${escapeHtml(m.user.username)}">
      ${m.user.avatar_url ? `<img src="${escapeHtml(m.user.avatar_url)}" alt="" referrerpolicy="no-referrer" />` : `<div class="mr-member-empty"></div>`}
      <span><b>${escapeHtml(m.user.username)}</b><em>${m.role === 'Owner' ? `${IC.crown}Propriétaire` : escapeHtml(m.role)}</em></span>
    </button>`).join('');

  return [
    panel('Compatibilité', `
      <div class="mr-compat">
        <h4>Minecraft : Java Edition</h4>
        <div class="mr-chips" id="mr-games">${games.map((g, i) => `<span class="mr-chip ${i >= GAMES_MAX ? 'mr-extra' : ''}">${escapeHtml(g)}</span>`).join('') || '<span class="mr-muted">—</span>'}</div>
        ${games.length > GAMES_MAX ? `<button class="mr-more" id="mr-games-more" data-total="${games.length - GAMES_MAX}">Afficher plus (${games.length - GAMES_MAX})</button>` : ''}
        ${loaders.length ? `<h4>Plateformes</h4><div class="mr-chips">${loaders.map(l => `<span class="mr-chip mr-tag-loader ml-${escapeHtml(l)}">${loaderIcon(l, 'mr-mask-sm')}${escapeHtml(loaderLabel(l))}</span>`).join('')}</div>` : ''}
        ${env ? `<h4>Environnements</h4><div class="mr-chips"><span class="mr-chip">${escapeHtml(env)}</span></div>` : ''}
      </div>`),
    panel('Liens', links.length ? `<div class="mr-links">${links.map(([ic, label, url]) =>
      `<a href="#" data-ext="${escapeHtml(url)}">${ic}<span>${escapeHtml(label)}</span>${IC.external}</a>`).join('')}</div>` : ''),
    panel('Créateurs', members ? `<div class="mr-members">${members}</div>` : ''),
    panel('Détails', `
      <div class="mr-details">
        <div>${IC.scale}<span>Licence : ${p.license?.url
          ? `<a href="#" data-ext="${escapeHtml(p.license.url)}">${escapeHtml(p.license.name || p.license.id)}</a>`
          : escapeHtml(p.license?.name || p.license?.id || '—')}</span></div>
        <div>${IC.calendar}<span>Publié le ${escapeHtml(fullDate(p.published))}</span></div>
        <div>${IC.refresh}<span>Mis à jour ${escapeHtml(relativeDate(p.updated))}</span></div>
      </div>`),
  ].join('');
}

// ─── Description ─────────────────────────────────────────────

function renderDescription(main: HTMLElement, ctx: ProjectCtx, L: Loaded): void {
  main.innerHTML = `<div class="mr-card-box"><div class="mr-md" id="mr-md">${renderMarkdown(L.project.body)}</div></div>`;
  const md = main.querySelector<HTMLElement>('#mr-md')!;
  bindMarkdownLinks(md, ctx.onOpenProject);
  if (!md.textContent?.trim() && !md.querySelector('img')) md.innerHTML = `<p class="mr-muted">Ce projet n'a pas de description.</p>`;
}

// ─── Galerie ─────────────────────────────────────────────────

function renderGallery(main: HTMLElement, L: Loaded): void {
  const imgs = [...L.project.gallery].sort((a, b) => Number(b.featured) - Number(a.featured) || a.ordering - b.ordering);
  main.innerHTML = `
    <div class="mr-gallery-grid">
      ${imgs.map((g, i) => `
        <button class="mr-shot" data-shot="${i}">
          <img src="${escapeHtml(g.url)}" alt="" loading="lazy" referrerpolicy="no-referrer" />
          <span class="mr-shot-info"><b>${escapeHtml(g.title ?? '')}</b>${g.description ? `<em>${escapeHtml(g.description)}</em>` : ''}<i>${escapeHtml(shortDate(g.created))}</i></span>
        </button>`).join('')}
    </div>`;
  main.querySelectorAll<HTMLElement>('[data-shot]').forEach(b => b.addEventListener('click', () => openLightbox(imgs, Number(b.dataset['shot']))));
}

function openLightbox(imgs: GalleryImage[], start: number): void {
  closeLightbox();
  let i = start;
  const el = document.createElement('div');
  el.className = 'modal-overlay visible mr-lightbox';
  (document.getElementById('app') ?? document.body).appendChild(el);
  lightbox = el;
  const draw = (): void => {
    const g = imgs[i]!;
    el.innerHTML = `
      <button class="mr-lb-close" id="mr-lb-close">${IC.close}</button>
      ${imgs.length > 1 ? `<button class="mr-lb-nav left" id="mr-lb-prev">${IC.left}</button><button class="mr-lb-nav right" id="mr-lb-next">${IC.right}</button>` : ''}
      <figure class="mr-lb-fig">
        <img src="${escapeHtml(g.raw_url || g.url)}" alt="" referrerpolicy="no-referrer" />
        <figcaption>${g.title ? `<b>${escapeHtml(g.title)}</b>` : ''}${g.description ? `<span>${escapeHtml(g.description)}</span>` : ''}<i>${i + 1} / ${imgs.length}</i></figcaption>
      </figure>`;
    el.querySelector('#mr-lb-close')?.addEventListener('click', closeLightbox);
    el.querySelector('#mr-lb-prev')?.addEventListener('click', e => { e.stopPropagation(); step(-1); });
    el.querySelector('#mr-lb-next')?.addEventListener('click', e => { e.stopPropagation(); step(1); });
  };
  const step = (d: number): void => { i = (i + d + imgs.length) % imgs.length; draw(); };
  el.addEventListener('mousedown', e => { if (e.target === el) closeLightbox(); });
  lightboxKey = e => {
    if (e.key === 'Escape') { e.stopPropagation(); closeLightbox(); }
    else if (e.key === 'ArrowLeft') step(-1);
    else if (e.key === 'ArrowRight') step(1);
  };
  document.addEventListener('keydown', lightboxKey, true);
  draw();
}

function closeLightbox(): void {
  lightbox?.remove(); lightbox = null;
  if (lightboxKey) { document.removeEventListener('keydown', lightboxKey, true); lightboxKey = null; }
}

// ─── Versions ────────────────────────────────────────────────

const CHANNEL: Record<string, string> = { release: 'Release', beta: 'Bêta', alpha: 'Alpha' };

function typeBadge(t: string): string {
  return `<span class="mr-vtype ${t}">${CHANNEL[t] ?? t}</span>`;
}

function gameLabel(v: Version, L: Loaded): string {
  const g = groupGameVersions(v.game_versions, L.tags?.gameVersions ?? []);
  const list = g.length ? g : v.game_versions;
  return list.length > 3 ? `${list.slice(0, 3).join(', ')} +${list.length - 3}` : list.join(', ');
}

function renderVersions(main: HTMLElement, root: HTMLElement, ctx: ProjectCtx, L: Loaded): void {
  const allGames = [...new Set(L.versions.flatMap(v => v.game_versions))];
  const order = new Map((L.tags?.gameVersions ?? []).map((g, i) => [g.version, i]));
  allGames.sort((a, b) => (order.get(a) ?? 9999) - (order.get(b) ?? 9999));
  const allLoaders = [...new Set(L.versions.flatMap(v => v.loaders))].filter(l => l !== 'minecraft');

  const filtered = L.versions.filter(v =>
    (!vf.game || v.game_versions.includes(vf.game))
    && (!vf.loader || v.loaders.includes(vf.loader))
    && (!vf.channel || v.version_type === vf.channel));
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  if (vf.page > pages) vf.page = pages;
  const slice = filtered.slice((vf.page - 1) * PAGE, vf.page * PAGE);

  const sel = (id: string, label: string, opts: [string, string][], cur: string): string => `
    <label class="mr-select-label">${label}
      ${dropdownHtml(id, { items: [['', 'Tous'] as [string, string], ...opts].map(([value, label]) => ({ value, label })), value: cur })}
    </label>`;

  main.innerHTML = `
    <div class="mr-vfilters">
      ${sel('mr-vf-game', 'Version du jeu', allGames.map(g => [g, g]), vf.game)}
      ${allLoaders.length > 1 ? sel('mr-vf-loader', 'Plateforme', allLoaders.map(l => [l, loaderLabel(l)]), vf.loader) : ''}
      ${sel('mr-vf-channel', 'Canal', Object.entries(CHANNEL), vf.channel)}
      <span class="mr-muted">${filtered.length} version${filtered.length > 1 ? 's' : ''}</span>
    </div>
    ${slice.length === 0 ? `<div class="mr-state">Aucune version ne correspond à ces filtres.</div>` : `
    <div class="mr-vlist">
      ${slice.map(v => `
        <div class="mr-vrow" data-v="${escapeHtml(v.id)}">
          <button class="mr-vdl" data-dl="${escapeHtml(v.id)}" title="Télécharger cette version">${IC.download}</button>
          <div class="mr-vname"><b>${escapeHtml(v.name || v.version_number)}</b><span>${escapeHtml(v.version_number)}</span></div>
          <div class="mr-vmeta">${typeBadge(v.version_type)}</div>
          <div class="mr-vmeta mr-vgames">${escapeHtml(gameLabel(v, L))}<span>${v.loaders.filter(l => l !== 'minecraft').map(loaderLabel).join(', ')}</span></div>
          <div class="mr-vmeta mr-vdate" title="${escapeHtml(fullDate(v.date_published))}">${escapeHtml(relativeDate(v.date_published))}</div>
          <div class="mr-vmeta mr-vcount">${IC.download}${compactNumber(v.downloads)}</div>
        </div>`).join('')}
    </div>
    ${pages > 1 ? `<div class="mr-pager mr-pager-bottom" id="mr-vpager">
      <button class="mr-page" data-vp="${vf.page - 1}" ${vf.page <= 1 ? 'disabled' : ''}>${IC.left}</button>
      <span class="mr-muted">Page ${vf.page} / ${pages}</span>
      <button class="mr-page" data-vp="${vf.page + 1}" ${vf.page >= pages ? 'disabled' : ''}>${IC.right}</button></div>` : ''}`}`;

  const rerender = (): void => renderVersions(main, root, ctx, L);
  main.querySelector<HTMLSelectElement>('#mr-vf-game')?.addEventListener('change', e => { vf.game = (e.target as HTMLSelectElement).value; vf.page = 1; rerender(); });
  main.querySelector<HTMLSelectElement>('#mr-vf-loader')?.addEventListener('change', e => { vf.loader = (e.target as HTMLSelectElement).value; vf.page = 1; rerender(); });
  main.querySelector<HTMLSelectElement>('#mr-vf-channel')?.addEventListener('change', e => { vf.channel = (e.target as HTMLSelectElement).value; vf.page = 1; rerender(); });
  main.querySelectorAll<HTMLElement>('[data-vp]').forEach(b => b.addEventListener('click', () => { if (!b.hasAttribute('disabled')) { vf.page = Number(b.dataset['vp']); rerender(); } }));
  main.querySelectorAll<HTMLElement>('[data-dl]').forEach(b => b.addEventListener('click', e => {
    e.stopPropagation();
    const v = L.versions.find(x => x.id === b.dataset['dl']);
    if (v) void openInstallDialog({ project: L.project, kind: L.kind, versions: L.versions, preset: v });
  }));
  main.querySelectorAll<HTMLElement>('[data-v]').forEach(r => r.addEventListener('click', () => {
    const next: ModrinthView = { type: 'project', slug: ctx.view.slug, tab: 'versions', versionId: r.dataset['v']! };
    ctx.onChangeView(next);
    ctx.view = next as ProjectCtx['view'];
    paint(root, ctx, L);
    toTop(root);
  }));
}

// ─── Page d'une version ──────────────────────────────────────

function renderVersionPage(main: HTMLElement, root: HTMLElement, ctx: ProjectCtx, L: Loaded): void {
  const id = ctx.view.versionId!;
  const known = L.versions.find(v => v.id === id);
  const back = (): void => {
    const next: ModrinthView = { type: 'project', slug: ctx.view.slug, tab: 'versions' };
    ctx.onChangeView(next);
    ctx.view = next as ProjectCtx['view'];
    paint(root, ctx, L);
  };
  const draw = async (v: Version): Promise<void> => {
    // Titres des dépendances
    const depIds = v.dependencies.filter(d => d.project_id && (d.dependency_type === 'required' || d.dependency_type === 'optional')).map(d => d.project_id!);
    const titles = new Map<string, Project>();
    if (depIds.length) {
      try { for (const p of await getProjects([...new Set(depIds)])) titles.set(p.id, p); } catch { /* ignoré */ }
    }
    if (!main.isConnected) return;
    const deps = v.dependencies.filter(d => d.dependency_type === 'required' || d.dependency_type === 'optional');
    main.innerHTML = `
      <button class="mr-back mr-back-inline" id="mr-vback">${IC.back}<span>Toutes les versions</span></button>
      <div class="mr-card-box">
        <div class="mr-vhead">
          <div><h2>${escapeHtml(v.name || v.version_number)}</h2>
            <div class="mr-vsub">${typeBadge(v.version_type)}<span>${escapeHtml(v.version_number)}</span><span>Publiée le ${escapeHtml(fullDate(v.date_published))}</span><span>${IC.download}${compactNumber(v.downloads)}</span></div></div>
          <button class="btn-primary" id="mr-vdl">${IC.download}<span>Télécharger</span></button>
        </div>
        <h3 class="mr-sub">Changelog</h3>
        <div class="mr-md" id="mr-vchange">${v.changelog ? renderMarkdown(v.changelog) : '<p class="mr-muted">Aucun changelog.</p>'}</div>
      </div>
      <div class="mr-card-box">
        <h3 class="mr-sub">Fichiers</h3>
        <div class="mr-files">${v.files.map(f => `
          <div class="mr-file">${IC.box}<div><b>${escapeHtml(f.filename)}</b><span>${fileSize(f.size)}${f.primary ? ' · principal' : ''}${f.file_type ? ` · ${escapeHtml(f.file_type)}` : ''}</span></div></div>`).join('')}</div>
        ${deps.length ? `<h3 class="mr-sub">Dépendances</h3>
        <div class="mr-files">${deps.map(d => {
          const p = d.project_id ? titles.get(d.project_id) : undefined;
          const label = p?.title ?? d.file_name ?? d.project_id ?? 'Projet inconnu';
          return `<button class="mr-file mr-dep-link" ${p ? `data-open="${escapeHtml(p.slug)}"` : 'disabled'}>
            ${p?.icon_url ? `<img class="mr-icon mr-icon-xs" src="${escapeHtml(p.icon_url)}" alt="" referrerpolicy="no-referrer" />` : IC.box}
            <div><b>${escapeHtml(label)}</b><span>${d.dependency_type === 'required' ? 'Requise' : 'Optionnelle'}</span></div></button>`;
        }).join('')}</div>` : ''}
        <h3 class="mr-sub">Compatibilité</h3>
        <div class="mr-chips">${groupGameVersions(v.game_versions, L.tags?.gameVersions ?? []).map(g => `<span class="mr-chip">${escapeHtml(g)}</span>`).join('')}
          ${v.loaders.filter(l => l !== 'minecraft').map(l => `<span class="mr-chip mr-tag-loader ml-${escapeHtml(l)}">${loaderIcon(l, 'mr-mask-sm')}${escapeHtml(loaderLabel(l))}</span>`).join('')}</div>
      </div>`;
    main.querySelector('#mr-vback')?.addEventListener('click', back);
    main.querySelector('#mr-vdl')?.addEventListener('click', () =>
      void openInstallDialog({ project: L.project, kind: L.kind, versions: L.versions, preset: v }));
    bindMarkdownLinks(main.querySelector<HTMLElement>('#mr-vchange')!, ctx.onOpenProject);
    main.querySelectorAll<HTMLElement>('[data-open]').forEach(b => b.addEventListener('click', () => ctx.onOpenProject(b.dataset['open']!)));
  };

  if (known) { void draw(known); return; }
  main.innerHTML = `<div class="mr-state">Chargement de la version…</div>`;
  getVersion(id).then(v => { void draw(v); }).catch(e => {
    main.innerHTML = `<div class="mr-state mr-state-error"><p>${escapeHtml(apiErrorMessage(e))}</p><button class="btn-ghost" id="mr-vback">Retour</button></div>`;
    main.querySelector('#mr-vback')?.addEventListener('click', back);
  });
}

// ─── Changelog ───────────────────────────────────────────────

function renderChangelog(main: HTMLElement, root: HTMLElement, ctx: ProjectCtx, L: Loaded): void {
  const shown = L.versions.slice(0, changelogLimit);
  main.innerHTML = `
    <div class="mr-changelog">
      ${shown.map(v => `
        <article class="mr-change">
          <div class="mr-change-head">
            <span class="mr-change-dot ${v.version_type}"></span>
            <button class="mr-change-title" data-v="${escapeHtml(v.id)}">${escapeHtml(v.name || v.version_number)}</button>
            ${typeBadge(v.version_type)}
            <span class="mr-muted">${escapeHtml(fullDate(v.date_published))} · ${escapeHtml(gameLabel(v, L))}</span>
          </div>
          <div class="mr-md">${v.changelog ? renderMarkdown(v.changelog) : '<p class="mr-muted">Aucun changelog.</p>'}</div>
        </article>`).join('')}
      ${L.versions.length > shown.length ? `<button class="btn-ghost mr-more-btn" id="mr-cl-more">Afficher plus (${L.versions.length - shown.length})</button>` : ''}
    </div>`;
  main.querySelectorAll<HTMLElement>('.mr-md').forEach(m => bindMarkdownLinks(m, ctx.onOpenProject));
  main.querySelector('#mr-cl-more')?.addEventListener('click', () => { changelogLimit += 10; renderChangelog(main, root, ctx, L); });
  main.querySelectorAll<HTMLElement>('[data-v]').forEach(b => b.addEventListener('click', () => {
    const next: ModrinthView = { type: 'project', slug: ctx.view.slug, tab: 'versions', versionId: b.dataset['v']! };
    ctx.onChangeView(next);
    ctx.view = next as ProjectCtx['view'];
    paint(root, ctx, L);
    toTop(root);
  }));
}

