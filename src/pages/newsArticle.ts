// ============================================================
//  XoeLauncher — pages/newsArticle.ts
//  Page d'un article de minecraft.net : l'article est récupéré, son contenu extrait puis réaffiché
//  dans le style du launcher (bannière, colonne d'infos à gauche, texte à droite).
// ============================================================
import { invoke } from '@tauri-apps/api/core';
import { BASE, GAME_LABELS, KIND_LABELS, inlineBody, refreshNews, siteUrl, type NewsArticle } from '../news/api';
import { escapeHtml } from '../modrinth/format';
import { IC } from '../modrinth/icons';
import { bindMarkdownLinks, sanitizeHtml } from '../modrinth/markdown';

let seq = 0;

export const fullDateFr = (ms: number): string =>
  ms ? new Date(ms).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : '';

export function tagsHtml(a: NewsArticle): string {
  return [
    ...a.games.map(g => `<span class="nw-tag g-${g}">${GAME_LABELS[g]}</span>`),
    ...a.kinds.map(k => `<span class="nw-tag k-${k}">${KIND_LABELS[k]}</span>`),
    ...(a.version ? [`<span class="nw-tag">${escapeHtml(a.version)}</span>`] : []),
  ].join('');
}

function absolutize(url: string, base: string): string | null {
  try { return new URL(url, base).toString(); } catch { return null; }
}

/** Corps HTML d'un article : liens et images rendus absolus, puis assaini. */
function prepareBody(raw: string, title: string): string {
  const doc = new DOMParser().parseFromString(`<div id="r">${raw}</div>`, 'text/html');
  const root = doc.getElementById('r')!;
  root.querySelectorAll('script, style, noscript, form, button').forEach(e => e.remove());
  const h1 = root.querySelector('h1');
  if (h1 && h1.textContent?.trim().toLowerCase() === title.trim().toLowerCase()) h1.remove();
  root.querySelectorAll('img').forEach(img => {
    const src = absolutize(img.getAttribute('data-src') ?? img.getAttribute('src') ?? '', BASE + '/');
    if (src) img.setAttribute('src', src); else img.remove();
    img.removeAttribute('srcset');
  });
  root.querySelectorAll('a[href]').forEach(a => {
    const u = absolutize(a.getAttribute('href') ?? '', 'https://www.minecraft.net/');
    if (u) a.setAttribute('href', u);
  });
  root.querySelectorAll('iframe').forEach(f => {
    const u = absolutize(f.getAttribute('src') ?? '', BASE + '/');
    if (u) f.setAttribute('src', u);
  });
  return sanitizeHtml(root.innerHTML);
}

export function disposeNewsArticle(): void { seq++; }

export interface ArticleCtx { onBack: () => void; }

export async function renderNewsArticle(root: HTMLElement, a: NewsArticle, ctx: ArticleCtx): Promise<void> {
  const my = ++seq;
  const url = siteUrl(a);
  root.innerHTML = `
    <div class="nw-article">
      <button class="mr-back nw-back" id="nw-back">${IC.back}<span>Retour</span></button>
      <div class="nw-hero" id="nw-hero" style="${a.image ? `background-image:url('${escapeHtml(a.image)}')` : ''}"></div>
      <div class="nw-acols">
        <aside class="nw-aside">
          <div class="nw-aside-block"><span class="nw-flabel">Publié</span><div>${escapeHtml(fullDateFr(a.date) || '—')}</div></div>
          <div class="nw-aside-block"><span class="nw-flabel">Tags</span><div class="nw-tags">${tagsHtml(a)}</div></div>
          <button class="nw-open" id="nw-open">${IC.external}<span>Voir sur minecraft.net</span></button>
        </aside>
        <article class="nw-content">
          <h1 class="nw-title">${escapeHtml(a.title)}</h1>
          ${a.subtitle ? `<p class="nw-subtitle">${escapeHtml(a.subtitle)}</p>` : ''}
          <div class="nw-body" id="nw-body"><div class="mr-state">Chargement de l'article…</div></div>
        </article>
      </div>
    </div>`;
  root.querySelector('#nw-back')?.addEventListener('click', ctx.onBack);
  root.querySelector('#nw-open')?.addEventListener('click', () => { void invoke('open_browser', { url }).catch(() => {}); });

  const body = root.querySelector<HTMLElement>('#nw-body')!;
  const fail = (msg: string): void => {
    body.innerHTML = `<div class="mr-state mr-state-error"><span>${escapeHtml(msg)}</span>
      <button class="nw-open" id="nw-retry"><span>Réessayer</span></button></div>`;
    body.querySelector('#nw-retry')?.addEventListener('click', () => { void renderNewsArticle(root, a, ctx); });
  };
  try {
    let raw = a.content ? '' : inlineBody(a.id) ?? '';
    if (a.content) {
      const data = JSON.parse(await invoke<string>('news_fetch', { url: a.content })) as Record<string, unknown>;
      raw = String(data['body'] ?? data['text'] ?? data['content'] ?? '');
    } else if (!raw) {
      await refreshNews();            // corps fourni dans la liste : on la recharge pour le retrouver
      raw = inlineBody(a.id) ?? '';
    }
    if (my !== seq) return;
    const html = raw ? prepareBody(raw, a.title) : '';
    if (!html.trim()) { fail("Cet article n'a pas de contenu lisible ici : ouvre-le sur minecraft.net."); return; }
    body.innerHTML = html;
    bindMarkdownLinks(body, () => {});
  } catch (e) {
    if (my !== seq) return;
    fail(typeof e === 'string' ? e : e instanceof Error ? e.message : String(e));
  }
}
