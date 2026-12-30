/// <reference types="vite/client" />
// ============================================================
//  XoeLauncher — lockdown.ts
//  Désactive les comportements "page web" du moteur HTML : menu contextuel
//  (clic droit) et raccourcis du navigateur (rechargement, impression,
//  recherche, zoom, navigation, outils de développement…).
//  Importé en premier par main.ts : les écouteurs sont posés dès le démarrage.
// ============================================================

/** Touches bloquées avec Ctrl (ou Cmd) : recharger, imprimer, enregistrer la
 * page, code source, rechercher, ouvrir un fichier, téléchargements. */
const BLOCKED_CTRL_KEYS = new Set(['r', 'p', 's', 'u', 'f', 'g', 'o', 'j']);

/** Zoom du navigateur (le launcher a son propre réglage d'échelle d'interface). */
const BLOCKED_ZOOM_KEYS = new Set(['+', '=', '-', '_', '0']);

/** Touches de fonction : rechercher (F3), recharger (F5), navigation au curseur (F7). */
const BLOCKED_FUNCTION_KEYS = new Set(['F3', 'F5', 'F7']);

/** Outils de développement : bloqués uniquement dans l'application finale, pour
 * ne pas gêner le développement (`npm run tauri dev`). */
const BLOCK_DEVTOOLS = import.meta.env.PROD;

function isDevtoolsShortcut(e: KeyboardEvent, ctrl: boolean): boolean {
  if (e.key === 'F12') return true;
  // Ctrl+Maj+I (inspecteur), J (console), C (sélecteur d'élément)
  return ctrl && e.shiftKey && ['i', 'j', 'c'].includes(e.key.toLowerCase());
}

function shouldBlock(e: KeyboardEvent): boolean {
  const ctrl = e.ctrlKey || e.metaKey;
  const key  = e.key;

  if (BLOCKED_FUNCTION_KEYS.has(key)) return true;
  if (BLOCK_DEVTOOLS && isDevtoolsShortcut(e, ctrl)) return true;

  if (ctrl) {
    // Ctrl+Maj+J (console) est géré avec les outils de développement ci-dessus.
    const isShiftJ = e.shiftKey && key.toLowerCase() === 'j';
    if (!isShiftJ && BLOCKED_CTRL_KEYS.has(key.toLowerCase())) return true;   // inclut Ctrl+R et Ctrl+Maj+R
    if (BLOCKED_ZOOM_KEYS.has(key)) return true;
    if (e.code === 'NumpadAdd' || e.code === 'NumpadSubtract' || e.code === 'Numpad0') return true;
  }

  // Navigation dans l'historique (Alt + ← / →) : pourrait quitter l'interface.
  if (e.altKey && (key === 'ArrowLeft' || key === 'ArrowRight')) return true;

  return false;
}

// Menu contextuel (clic droit, touche "Menu", Maj+F10).
window.addEventListener('contextmenu', e => e.preventDefault(), true);

window.addEventListener('keydown', e => {
  if (shouldBlock(e)) {
    e.preventDefault();
    e.stopPropagation();
  }
}, true);

// Zoom à la molette (Ctrl + molette) et pincement tactile.
window.addEventListener('wheel', e => {
  if (e.ctrlKey || e.metaKey) e.preventDefault();
}, { capture: true, passive: false });
