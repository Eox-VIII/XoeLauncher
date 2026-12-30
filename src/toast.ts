// ============================================================
//  XoeLauncher — toast.ts
//  Notification légère réutilisable dans toute l'application
// ============================================================

let toastTimer: ReturnType<typeof setTimeout> | null = null;

export function showToast(msg: string, isError = false): void {
  let toast = document.getElementById('global-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'global-toast';
    toast.className = 'toast hidden';
    // Attaché à #app (et non document.body) pour hériter du zoom de l'UI.
    const app = document.getElementById('app') ?? document.body;
    app.appendChild(toast);
  }
  if (toastTimer) clearTimeout(toastTimer);
  toast.textContent = msg;
  toast.classList.toggle('error', isError);
  toast.classList.remove('hidden');
  toast.classList.add('visible');
  toastTimer = setTimeout(() => {
    toast!.classList.remove('visible');
    toast!.classList.add('hidden');
  }, 3200);
}
