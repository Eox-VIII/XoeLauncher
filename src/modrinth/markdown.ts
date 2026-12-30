// ============================================================
//  XoeLauncher — modrinth/markdown.ts
//  Rendu sécurisé du Markdown / HTML des descriptions et changelogs Modrinth.
//  Les liens ne naviguent jamais dans le launcher : ils sont réécrits en
//  attributs data-* puis gérés par bindMarkdownLinks().
// ============================================================
import { invoke } from '@tauri-apps/api/core';
import { marked } from 'marked';
import DOMPurify from 'dompurify';

marked.setOptions({ gfm: true, breaks: false });

const YT = /^https:\/\/(www\.)?(youtube\.com|youtube-nocookie\.com)\/embed\//;
const MR_LINK = /^https?:\/\/(www\.)?modrinth\.com\/(mod|plugin|datapack|resourcepack|shader|modpack|project)\/([^/?#]+)/i;

let hooked = false;
function installHooks(): void {
  if (hooked) return;
  hooked = true;
  DOMPurify.addHook('afterSanitizeAttributes', node => {
    const el = node as Element;
    if (el.tagName === 'A') {
      const href = el.getAttribute('href') ?? '';
      if (/^https?:\/\//i.test(href)) {
        const m = MR_LINK.exec(href);
        if (m) el.setAttribute('data-mr-project', decodeURIComponent(m[3]!));
        else el.setAttribute('data-ext', href);
        el.setAttribute('href', '#');
      } else if (!href.startsWith('#')) {
        el.removeAttribute('href');
      }
    }
    if (el.tagName === 'IMG') {
      const src = el.getAttribute('src') ?? '';
      if (!/^https?:\/\//i.test(src)) el.remove();
      else { el.setAttribute('loading', 'lazy'); el.setAttribute('referrerpolicy', 'no-referrer'); }
    }
    if (el.tagName === 'IFRAME') {
      if (!YT.test(el.getAttribute('src') ?? '')) el.remove();
      // YouTube refuse (erreur 153) un lecteur intégré qui n'envoie aucun référent.
      else {
        el.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
        el.setAttribute('allow', 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share');
        el.setAttribute('allowfullscreen', '');
      }
    }
  });
}

export function renderMarkdown(source: string): string {
  installHooks();
  const html = marked.parse(source ?? '', { async: false }) as string;
  return DOMPurify.sanitize(html, {
    ADD_TAGS: ['iframe'],
    ADD_ATTR: ['allowfullscreen', 'frameborder', 'allow'],
    FORBID_TAGS: ['style', 'form', 'input', 'button', 'script'],
  });
}

/** Assainit du HTML déjà prêt (articles Minecraft) avec les mêmes règles que le Markdown. */
export function sanitizeHtml(html: string): string {
  installHooks();
  return DOMPurify.sanitize(html, {
    ADD_TAGS: ['iframe'],
    ADD_ATTR: ['allowfullscreen', 'frameborder', 'allow'],
    FORBID_TAGS: ['style', 'form', 'input', 'button', 'script'],
  });
}

/** Active les liens d'une zone rendue : externes → navigateur, projets Modrinth → ouverture interne. */
export function bindMarkdownLinks(root: HTMLElement, openProject: (slug: string) => void): void {
  // Repli si le lecteur intégré reste indisponible : lien direct vers la vidéo.
  root.querySelectorAll<HTMLIFrameElement>('iframe').forEach(f => {
    const m = /\/embed\/([\w-]{6,})/.exec(f.getAttribute('src') ?? '');
    if (!m) return;
    const a = document.createElement('a');
    a.className = 'mr-yt-fallback';
    a.href = '#';
    a.setAttribute('data-ext', `https://www.youtube.com/watch?v=${m[1]}`);
    a.textContent = 'La vidéo ne se lance pas ? Ouvrir sur YouTube';
    f.insertAdjacentElement('afterend', a);
  });
  root.addEventListener('click', e => {
    const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a');
    if (!a || !root.contains(a)) return;
    e.preventDefault();
    const proj = a.getAttribute('data-mr-project');
    const ext = a.getAttribute('data-ext');
    if (proj) { openProject(proj); return; }
    if (ext) { void invoke('open_browser', { url: ext }).catch(() => {}); return; }
    const href = a.getAttribute('href') ?? '';
    if (href.startsWith('#') && href.length > 1) {
      const id = decodeURIComponent(href.slice(1));
      const target = root.querySelector(`[id="${id.replace(/"/g, '')}"]`);
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });
}

/** Nettoie une icône SVG fournie par l'API (catégories, loaders). */
export function sanitizeSvg(svg: string): string {
  return DOMPurify.sanitize(svg ?? '', { USE_PROFILES: { svg: true } });
}
