// ============================================================
//  XoeLauncher — news/filters.ts
//  Filtres communs à l'onglet Actualités et à l'article de l'Accueil (réglé dans les Paramètres).
// ============================================================
import { GAME_LABELS, KIND_LABELS, KIND_ORDER, compareVersions, type NewsArticle, type NewsGame, type NewsKind } from './api';

export interface NewsFilters {
  /** Jeux retenus (vide = tous). */
  games: NewsGame[];
  /** Importances retenues (vide = toutes). */
  kinds: NewsKind[];
  /** Version (préfixe) : « 26.4 » retient 26.4, 26.4.1… ; vide = toutes. */
  version: string;
}

export const emptyFilters = (): NewsFilters => ({ games: [], kinds: [], version: '' });

export type NewsOrder = 'date-desc' | 'date-asc' | 'alpha-asc' | 'alpha-desc';
export const ORDER_LABELS: Record<NewsOrder, string> = {
  'date-desc': 'Plus récent', 'date-asc': 'Plus ancien', 'alpha-asc': 'A → Z', 'alpha-desc': 'Z → A',
};

export function versionMatches(article: NewsArticle, wanted: string): boolean {
  const w = wanted.trim();
  if (!w) return true;
  const v = article.version;
  return !!v && (v === w || v.startsWith(w + '.'));
}

export function matchesFilters(a: NewsArticle, f: NewsFilters): boolean {
  if (f.games.length && !a.games.some(g => f.games.includes(g))) return false;
  if (f.kinds.length && !a.kinds.some(k => f.kinds.includes(k))) return false;
  return versionMatches(a, f.version);
}

export function matchesSearch(a: NewsArticle, q: string): boolean {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  const hay = [a.title, a.subtitle, a.version ?? '', ...a.games.map(g => GAME_LABELS[g]), ...a.kinds.map(k => KIND_LABELS[k])].join(' ').toLowerCase();
  return s.split(/\s+/).every(w => hay.includes(w));
}

export function sortArticles(list: NewsArticle[], order: NewsOrder): NewsArticle[] {
  const out = [...list];
  const byDate = (a: NewsArticle, b: NewsArticle): number => b.date - a.date || compareVersions(b.version, a.version);
  switch (order) {
    case 'date-asc':   return out.sort((a, b) => -byDate(a, b));
    case 'alpha-asc':  return out.sort((a, b) => a.title.localeCompare(b.title, 'en', { numeric: true, sensitivity: 'base' }));
    case 'alpha-desc': return out.sort((a, b) => b.title.localeCompare(a.title, 'en', { numeric: true, sensitivity: 'base' }));
    default:           return out.sort(byDate);
  }
}

/** Versions connues, de la plus récente à la plus ancienne (pour la liste de suggestions). */
export function knownVersions(list: NewsArticle[]): string[] {
  const set = new Set<string>();
  for (const a of list) {
    if (!a.version) continue;
    set.add(a.version);
    const p = a.version.split('.');
    for (let i = 2; i < p.length; i++) set.add(p.slice(0, i).join('.'));
  }
  return [...set].sort((a, b) => compareVersions(b, a));
}

export { KIND_ORDER };
