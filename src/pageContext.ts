// ============================================================
//  XoeLauncher — pageContext.ts
//  Petit état de navigation partagé, sans dépendances, pour que des
//  composants globaux (barre de progression) puissent savoir quelle page
//  est actuellement affichée sans créer de dépendance circulaire avec
//  les modules de page eux-mêmes.
// ============================================================

let viewedInstanceId: string | null = null;

/** Id de l'instance actuellement affichée en page détail, ou null si on est
 * ailleurs (liste d'instances, autre onglet…). */
export function setViewedInstanceId(id: string | null): void {
  viewedInstanceId = id;
}

export function getViewedInstanceId(): string | null {
  return viewedInstanceId;
}

/** Instance (et sous-onglet) à rouvrir à la prochaine arrivée sur la page Instances. */
let pendingInstanceOpen: { id: string; tab: string } | null = null;
export function requestInstanceOpen(id: string, tab: string): void { pendingInstanceOpen = { id, tab }; }
export function takePendingInstanceOpen(): { id: string; tab: string } | null {
  const p = pendingInstanceOpen; pendingInstanceOpen = null; return p;
}

/** Article à ouvrir à la prochaine arrivée sur l'onglet Actualités (depuis l'Accueil). */
let pendingNewsOpen: string | null = null;
export function requestNewsOpen(id: string): void { pendingNewsOpen = id; }
export function takePendingNewsOpen(): string | null { const p = pendingNewsOpen; pendingNewsOpen = null; return p; }
