// ============================================================
//  XoeLauncher — news/api.ts
//  Liste des articles de mises à jour (Java / Bedrock) : contenu officiel du launcher Mojang
//  récupération (une seule requête pour tout l'historique), classement (jeu / importance / version)
//  et mémoire persistante.
//
//  La liste vient du flux JSON « grille d'articles » du site ; seuls les articles de mises à jour
//  sont gardés (snapshots, pre-releases, release candidates, previews, bêtas, releases, hotfix).
// ============================================================
import { invoke } from '@tauri-apps/api/core';

export const BASE = 'https://launchercontent.mojang.com';
export const SITE = 'https://www.minecraft.net';

export type NewsGame = 'java' | 'bedrock';
export type NewsKind = 'release' | 'hotfix' | 'release-candidate' | 'pre-release' | 'snapshot' | 'preview' | 'beta';

export const GAME_LABELS: Record<NewsGame, string> = { java: 'Java', bedrock: 'Bedrock' };
export const KIND_LABELS: Record<NewsKind, string> = {
  release: 'Release', hotfix: 'Hotfix', 'release-candidate': 'Release Candidate',
  'pre-release': 'Pre-Release', snapshot: 'Snapshot', preview: 'Preview', beta: 'Beta',
};
export const KIND_ORDER: NewsKind[] = ['release', 'hotfix', 'release-candidate', 'pre-release', 'snapshot', 'preview', 'beta'];

export interface NewsArticle {
  /** Identifiant : « édition/chemin du contenu » (ex. « java/java-edition/1.21.4.json »). */
  id: string;
  /** Adresse JSON du contenu de l'article (corps HTML) ; null si le corps est fourni dans la liste. */
  content: string | null;
  title: string;
  subtitle: string;
  image: string | null;
  /** Date de publication (ms depuis 1970) ; 0 si inconnue. */
  date: number;
  games: NewsGame[];
  kinds: NewsKind[];
  version: string | null;
  /** Champ « version » brut de Mojang (ex. « 26.4-snapshot-9 », « 25w05a ») — sert à déduire l'adresse du site. */
  raw: string;
}

// ─── Classement ──────────────────────────────────────────────

const VERSION_RE = /(\d{1,2}\.\d{1,3}(?:\.\d{1,3}){0,2})/;

/** Importance(s) d'une entrée à partir de son type Mojang, de son titre et de sa version. */
export function kindsOf(type: string, title: string, version: string): NewsKind[] {
  const text = `${type} ${title} ${version}`.toLowerCase();
  const kinds = new Set<NewsKind>();
  if (/release candidate|\brc\s?\d|-rc-?\d/.test(text)) kinds.add('release-candidate');
  if (/pre-?release|-pre\d/.test(text)) kinds.add('pre-release');
  if (/preview/.test(text)) kinds.add('preview');
  if (/\bbeta\b/.test(text)) kinds.add('beta');
  if (/hotfix/.test(text)) kinds.add('hotfix');
  if (kinds.size === 0) {
    if (/snapshot|\d{2}w\d{2}[a-z]/.test(text)) kinds.add('snapshot');
    else kinds.add('release');
  }
  return KIND_ORDER.filter(k => kinds.has(k));
}

// ─── Liste (contenu du launcher Mojang) ──────────────────────

type Raw = Record<string, any>;   // eslint-disable-line @typescript-eslint/no-explicit-any

const SOURCES: { game: NewsGame; urls: string[] }[] = [
  { game: 'java',    urls: [`${BASE}/v2/javaPatchNotes.json`, `${BASE}/javaPatchNotes.json`] },
  { game: 'bedrock', urls: [`${BASE}/v2/bedrockPatchNotes.json`, `${BASE}/bedrockPatchNotes.json`] },
];

/** Corps fournis directement dans la liste (ancien format) : gardés en mémoire seulement. */
const inlineBodies = new Map<string, string>();
export const inlineBody = (id: string): string | undefined => inlineBodies.get(id);

function fromEntry(game: NewsGame, e: Raw): NewsArticle | null {
  const title = String(e['title'] ?? '').trim();
  const version = String(e['version'] ?? '').trim();
  if (!title && !version) return null;
  const cp = String(e['contentPath'] ?? '').trim();
  const img = String((e['image'] as Raw | undefined)?.['url'] ?? '');
  const key = cp || version || title;
  const id = `${game}/${key}`;
  if (!cp && typeof e['body'] === 'string') inlineBodies.set(id, e['body']);
  const parsed = Date.parse(String(e['date'] ?? ''));
  return {
    id,
    content: cp ? `${BASE}/v2/${cp}` : null,
    title: title || version,
    subtitle: String(e['shortText'] ?? '').trim(),
    image: img ? (img.startsWith('/') ? BASE + img : img) : null,
    date: Number.isNaN(parsed) ? 0 : parsed,
    games: [game],
    kinds: kindsOf(String(e['type'] ?? ''), title, version),
    version: VERSION_RE.exec(version)?.[1] ?? VERSION_RE.exec(title)?.[1] ?? (version || null),
    raw: version,
  };
}

async function fetchEdition(game: NewsGame, urls: string[]): Promise<NewsArticle[]> {
  let firstError: unknown = null;
  for (const url of urls) {
    try {
      const data = JSON.parse(await invoke<string>('news_fetch', { url })) as Raw;
      const entries = (data['entries'] ?? []) as Raw[];
      if (!Array.isArray(entries)) throw new Error('Format inattendu');
      return entries.map(e => fromEntry(game, e)).filter((a): a is NewsArticle => a !== null);
    } catch (e) { firstError ??= e; }
  }
  throw firstError;
}

/** Page de l'article sur minecraft.net (adresse déduite du type et de la version ; à défaut, la liste des articles). */
export function siteUrl(a: NewsArticle): string {
  const art = (slug: string): string => `${SITE}/en-us/article/${slug}`;
  if (a.games.length === 1 && a.games[0] === 'java' && a.version) {
    const v = a.version.replace(/\./g, '-');
    const text = `${a.raw} ${a.title}`;
    const num = (re: RegExp): string => re.exec(text)?.[1] ?? '1';
    const code = /\b(\d{2}w\d{2}[a-z])\b/.exec(text)?.[1];
    if (a.kinds.includes('release')) return art(`minecraft-java-edition-${v}`);
    if (a.kinds.includes('pre-release')) return art(`minecraft-${v}-pre-release-${num(/(?:pre-?release|-pre)[-\s]*(\d+)/i)}`);
    if (a.kinds.includes('release-candidate')) return art(`minecraft-${v}-release-candidate-${num(/(?:release candidate|-rc|\brc)[-\s]*(\d+)/i)}`);
    if (a.kinds.includes('snapshot')) {
      return code ? art(`minecraft-snapshot-${code}`) : art(`minecraft-${v}-snapshot-${num(/snapshot[-\s]*(\d+)/i)}`);
    }
  }
  return `${SITE}/en-us/articles`;
}

// ─── Mémoire persistante + chargement progressif ─────────────

const KEY = 'xoe.news.v4';
interface Store { at: number; next: number; complete: boolean; articles: NewsArticle[]; }

function read(): Store {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Store | null;
    if (s && Array.isArray(s.articles)) return s;
  } catch { /* cache illisible : on repart de zéro */ }
  return { at: 0, next: 0, complete: false, articles: [] };
}
function write(s: Store): void {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* stockage plein : sans mémoire */ }
}

let store: Store = read();
const listeners = new Set<() => void>();
export const onNewsChanged = (fn: () => void): (() => void) => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = (): void => listeners.forEach(fn => fn());

export interface NewsStatus { loading: boolean; complete: boolean; error: string | null; count: number; }
let loading = false;
let lastError: string | null = null;
export const newsStatus = (): NewsStatus => ({ loading, complete: store.complete, error: lastError, count: store.articles.length });

/** Articles actuellement connus (cache + chargements en cours), non triés. */
export const getNews = (): NewsArticle[] => store.articles;
/** Dernière mise à jour réussie de la liste (ms) ; 0 si jamais. */
export const newsRefreshedAt = (): number => store.at;
export const findNews = (id: string): NewsArticle | undefined => store.articles.find(a => a.id === id);

/** Récupère la liste des articles Java et Bedrock et la garde en mémoire pour les prochaines ouvertures. */
export async function refreshNews(): Promise<void> {
  if (loading) return;
  loading = true; lastError = null; emit();
  try {
    const results = await Promise.allSettled(SOURCES.map(s => fetchEdition(s.game, s.urls)));
    const ok = results.filter((r): r is PromiseFulfilledResult<NewsArticle[]> => r.status === 'fulfilled');
    if (ok.length === 0) {
      const err = (results[0] as PromiseRejectedResult).reason;
      throw typeof err === 'string' ? err : err instanceof Error ? err.message : String(err);
    }
    // Les éditions chargées remplacent l'ancienne liste ; une édition en échec garde son cache.
    const loaded = new Set(ok.flatMap(r => r.value.map(a => a.games[0]!)));
    const kept = store.articles.filter(a => !loaded.has(a.games[0]!));
    store.articles = [...kept, ...ok.flatMap(r => r.value)];
    store.complete = true;
    store.at = Date.now();
    write(store);
    const failed = results.length - ok.length;
    if (failed > 0) lastError = 'Une des deux éditions (Java / Bedrock) n\'a pas pu être chargée.';
  } catch (e) {
    lastError = typeof e === 'string' ? e : e instanceof Error ? e.message : String(e);
  } finally {
    loading = false; emit();
  }
}

/** Version « famille » pour trier / comparer (« 26.4.1 » → [26,4,1]). */
export function versionParts(v: string | null): number[] {
  return v ? v.split('.').map(n => parseInt(n, 10) || 0) : [];
}
export function compareVersions(a: string | null, b: string | null): number {
  const x = versionParts(a), y = versionParts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? -1) - (y[i] ?? -1);
    if (d !== 0) return d;
  }
  return 0;
}
