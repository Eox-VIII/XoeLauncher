// ============================================================
//  XoeLauncher — network.ts
//  Détection de l'état de connexion (en ligne / hors-ligne)
// ============================================================

type OfflineListener = (offline: boolean) => void;

const listeners = new Set<OfflineListener>();

/** État actuel — basé sur navigator.onLine (interface réseau locale). */
export function isOffline(): boolean {
  return !navigator.onLine;
}

/** S'abonne aux changements d'état de connexion. Retourne une fonction de désabonnement. */
export function onConnectivityChange(cb: OfflineListener): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function notify(): void {
  const offline = isOffline();
  listeners.forEach(cb => cb(offline));
}

window.addEventListener('online',  notify);
window.addEventListener('offline', notify);
