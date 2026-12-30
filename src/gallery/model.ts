// ============================================================
//  XoeLauncher — gallery/model.ts
//  Logique pure de la Galerie : date d'une capture, tri, filtres, formats.
// ============================================================

/** Réponse de la commande Rust `list_gallery`. */
export interface GalleryEntry {
  instanceId: string;
  gameDir:    string;
  path:       string;
  name:       string;
  modified:   number;   // secondes (date du fichier)
  size:       number;   // octets
}

/** Entrée enrichie de la date retenue pour le tri. */
export interface Shot extends GalleryEntry {
  /** Date retenue, en secondes : celle du nom si le nom est de la forme Minecraft, sinon celle du fichier. */
  ts:         number;
  /** `true` si la date vient du nom du fichier. */
  fromName:   boolean;
}

export type GalleryOrder = 'date-desc' | 'date-asc';
export const ORDER_LABELS: Record<GalleryOrder, string> = {
  'date-desc': 'Plus récentes',
  'date-asc':  'Plus anciennes',
};

const NAME_RE = /^(\d{4})-(\d{2})-(\d{2})_(\d{2})\.(\d{2})\.(\d{2})/;

/** Date (secondes) lue dans un nom du type « 2024-03-17_17.51.20(_1).png », ou null. */
export function dateFromName(name: string): number | null {
  const m = NAME_RE.exec(name);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number) as [number, number, number, number, number, number];
  const date = new Date(y, mo - 1, d, h, mi, s);
  // Refuse les dates impossibles (ex : 2024-13-45) : `Date` les « corrige » silencieusement.
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d
      || date.getHours() !== h || date.getMinutes() !== mi || date.getSeconds() !== s) return null;
  return Math.floor(date.getTime() / 1000);
}

export function toShot(e: GalleryEntry): Shot {
  const n = dateFromName(e.name);
  return { ...e, ts: n ?? e.modified, fromName: n !== null };
}

export function sortShots(list: Shot[], order: GalleryOrder): Shot[] {
  const sign = order === 'date-desc' ? -1 : 1;
  return [...list].sort((a, b) => sign * (a.ts - b.ts) || sign * a.name.localeCompare(b.name));
}

/** Filtre par instances (liste vide = toutes) et par texte (nom du fichier ou de l'instance). */
export function filterShots(list: Shot[], instanceIds: string[], q: string, instanceName: (id: string) => string): Shot[] {
  const needle = q.trim().toLowerCase();
  return list.filter(s => {
    if (instanceIds.length && !instanceIds.includes(s.instanceId)) return false;
    if (!needle) return true;
    return s.name.toLowerCase().includes(needle) || instanceName(s.instanceId).toLowerCase().includes(needle);
  });
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} o`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} Ko`;
  return `${(n / 1024 / 1024).toFixed(2).replace('.', ',')} Mo`;
}

export function formatShotDate(ts: number, long = false): string {
  return new Date(ts * 1000).toLocaleString('fr-FR', long ? { dateStyle: 'long', timeStyle: 'medium' } : { dateStyle: 'medium', timeStyle: 'short' });
}
