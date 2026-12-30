// ============================================================
//  XoeLauncher — pages/modrinthUser.ts
//  Page d'un utilisateur Modrinth : profil, onglets par type, liste de ses projets.
// ============================================================
import { apiErrorMessage, apiGet, kindOfProject, KINDS, type Project, type ProjectKind, type Tags } from '../modrinth/api';
import { categoryLabel, compactNumber, envLabel, escapeHtml, loaderLabel, relativeDate } from '../modrinth/format';
import { IC } from '../modrinth/icons';
import { loaderIcon } from '../modrinth/loaderIcons';
import { sanitizeSvg } from '../modrinth/markdown';

export interface UserCtx {
  username: string;
  tags: Tags | null;
  onBack: () => void;
  onOpenProject: (slug: string) => void;
}

interface User { id: string; username: string; avatar_url: string | null; bio?: string | null; created: string; role?: string; }
interface Org { id: string; slug: string; name: string; icon_url: string | null; }

let seq = 0;
let tab: ProjectKind | 'all' = 'all';
let tabFor = '';

export function disposeUserPage(): void { seq++; }

export function renderUserPage(root: HTMLElement, ctx: UserCtx): void {
  const my = ++seq;
  if (tabFor !== ctx.username) { tabFor = ctx.username; tab = 'all'; }
  root.innerHTML = `<div class="mr-project"><button class="mr-back" id="mr-back">${IC.back}<span>Retour</span></button><div class="mr-state">Chargement du profil…</div></div>`;
  root.querySelector('#mr-back')?.addEventListener('click', ctx.onBack);

  void (async () => {
    try {
      const user = await apiGet<User>(`/user/${encodeURIComponent(ctx.username)}`);
      const [projects, orgs] = await Promise.all([
        apiGet<Project[]>(`/user/${encodeURIComponent(user.id)}/projects`),
        apiGet<Org[]>(`/user/${encodeURIComponent(user.id)}/organizations`).catch(() => [] as Org[]),
      ]);
      if (my !== seq) return;
      projects.sort((a, b) => b.downloads - a.downloads);
      paint(root, ctx, user, projects, orgs);
    } catch (e) {
      if (my !== seq) return;
      root.innerHTML = `<div class="mr-project"><button class="mr-back" id="mr-back">${IC.back}<span>Retour</span></button>
        <div class="mr-state mr-state-error"><p>${escapeHtml(apiErrorMessage(e))}</p>
        <button class="btn-ghost" id="mr-retry">${IC.refresh}<span>Réessayer</span></button></div></div>`;
      root.querySelector('#mr-back')?.addEventListener('click', ctx.onBack);
      root.querySelector('#mr-retry')?.addEventListener('click', () => renderUserPage(root, ctx));
    }
  })();
}

function card(p: Project, ctx: UserCtx): string {
  const loaderNames = new Set(ctx.tags?.loaders.map(l => l.name) ?? []);
  const kind = kindOfProject(p.project_type, p.loaders, ctx.tags);
  const out: string[] = [];
  const env = kind === 'mod' || kind === 'modpack' ? envLabel(p.client_side, p.server_side) : null;
  if (env) out.push(`<span class="mr-tag">${env === 'Client' ? IC.monitor : env === 'Serveur' ? IC.server : IC.both}${env}</span>`);
  for (const c of p.categories.filter(c => !loaderNames.has(c)).slice(0, 4)) {
    const t = ctx.tags?.categories.find(x => x.name === c);
    out.push(`<span class="mr-tag">${t ? sanitizeSvg(t.icon) : ''}${escapeHtml(categoryLabel(c))}</span>`);
  }
  for (const l of p.loaders.filter(l => loaderNames.has(l) && l !== 'datapack' && l !== 'minecraft')) {
    const t = ctx.tags?.loaders.find(x => x.name === l);
    out.push(`<span class="mr-tag mr-tag-loader ml-${escapeHtml(l)}">${loaderIcon(l, 'mr-mask-sm', t?.icon)}${escapeHtml(loaderLabel(l))}</span>`);
  }
  return `
    <article class="mr-card" data-slug="${escapeHtml(p.slug)}">
      ${p.icon_url ? `<img class="mr-icon" src="${escapeHtml(p.icon_url)}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : `<div class="mr-icon mr-icon-empty">${IC.box}</div>`}
      <div class="mr-card-main">
        <div class="mr-card-title"><span class="mr-card-name">${escapeHtml(p.title)}</span></div>
        <p class="mr-card-desc">${escapeHtml(p.description)}</p>
        <div class="mr-card-tags">${out.join('')}</div>
      </div>
      <div class="mr-card-side"><div class="mr-card-stats">
        <span>${IC.download}<b>${compactNumber(p.downloads)}</b></span>
        <span>${IC.heart}<b>${compactNumber(p.followers)}</b></span>
        <span class="mr-stat-date">${IC.clock}${escapeHtml(relativeDate(p.updated))}</span>
      </div></div>
    </article>`;
}

function paint(root: HTMLElement, ctx: UserCtx, user: User, projects: Project[], orgs: Org[]): void {
  const kindOf = (p: Project): ProjectKind => kindOfProject(p.project_type, p.loaders, ctx.tags);
  const present = KINDS.filter(k => projects.some(p => kindOf(p) === k.key));
  if (tab !== 'all' && !present.some(k => k.key === tab)) tab = 'all';
  const shown = tab === 'all' ? projects : projects.filter(p => kindOf(p) === tab);
  const downloads = projects.reduce((n, p) => n + p.downloads, 0);

  root.innerHTML = `
    <div class="mr-project">
      <button class="mr-back" id="mr-back">${IC.back}<span>Retour</span></button>
      <header class="mr-phead mr-uhead">
        ${user.avatar_url ? `<img class="mr-icon mr-icon-lg mr-avatar" src="${escapeHtml(user.avatar_url)}" alt="" referrerpolicy="no-referrer" />` : `<div class="mr-icon mr-icon-lg mr-avatar mr-icon-empty">${IC.box}</div>`}
        <div class="mr-phead-main">
          <h1>${escapeHtml(user.username)}</h1>
          ${user.bio ? `<p class="mr-phead-desc">${escapeHtml(user.bio)}</p>` : ''}
          <div class="mr-card-stats mr-card-stats-inline">
            <span>${IC.box}<b>${projects.length}</b> projet${projects.length > 1 ? 's' : ''}</span>
            <span>${IC.download}<b>${compactNumber(downloads)}</b> téléchargements</span>
            <span>${IC.calendar}Inscrit ${escapeHtml(relativeDate(user.created))}</span>
          </div>
        </div>
        <div class="mr-phead-actions"><button class="btn-ghost" id="mr-open-web">${IC.external}<span>Modrinth</span></button></div>
      </header>
      <div class="mr-pbody">
        <section class="mr-pmain">
          <nav class="mr-kinds mr-ukinds">
            <button class="mr-kind ${tab === 'all' ? 'active' : ''}" data-utab="all">Tous</button>
            ${present.map(k => `<button class="mr-kind ${tab === k.key ? 'active' : ''}" data-utab="${k.key}">${k.label}</button>`).join('')}
          </nav>
          <div class="mr-results">${shown.length ? shown.map(p => card(p, ctx)).join('') : `<div class="mr-state">Aucun projet public.</div>`}</div>
        </section>
        <aside class="mr-pside">
          ${orgs.length ? `<div class="mr-panel"><h3>Organisations</h3><div class="mr-members">${orgs.map(o => `
            <button class="mr-member" data-ext="https://modrinth.com/organization/${escapeHtml(o.slug)}">
              ${o.icon_url ? `<img src="${escapeHtml(o.icon_url)}" alt="" referrerpolicy="no-referrer" />` : `<div class="mr-member-empty"></div>`}
              <span><b>${escapeHtml(o.name)}</b></span></button>`).join('')}</div></div>` : ''}
        </aside>
      </div>
    </div>`;

  root.querySelector('#mr-back')?.addEventListener('click', ctx.onBack);
  root.querySelector('#mr-open-web')?.addEventListener('click', () => {
    void import('@tauri-apps/api/core').then(m => m.invoke('open_browser', { url: `https://modrinth.com/user/${user.username}` }));
  });
  root.querySelectorAll<HTMLElement>('[data-utab]').forEach(b => b.addEventListener('click', () => {
    tab = b.dataset['utab'] as ProjectKind | 'all';
    paint(root, ctx, user, projects, orgs);
  }));
  root.querySelectorAll<HTMLElement>('[data-slug]').forEach(c => c.addEventListener('click', () => ctx.onOpenProject(c.dataset['slug']!)));
  root.querySelectorAll<HTMLElement>('[data-ext]').forEach(b => b.addEventListener('click', e => {
    e.preventDefault();
    void import('@tauri-apps/api/core').then(m => m.invoke('open_browser', { url: b.dataset['ext']! }));
  }));
}
