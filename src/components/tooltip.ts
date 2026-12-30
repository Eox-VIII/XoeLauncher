// ============================================================
//  XoeLauncher — components/tooltip.ts
//  Infobulle du launcher : apparaît près de la souris quand on reste sur un
//  élément portant `data-tip` (description), avec en option `data-tip-title`
//  (titre) et `data-tip-key` (clé technique, en police monospace).
//  Délégation d'événements globale : rien à initialiser dans les pages.
// ============================================================
import { appState } from '../state';

const DELAY = 380;
const scale = (): number => 0.8 + ((appState.uiScale ?? 2) - 1) * 0.2;

let tip: HTMLElement | null = null;
let timer = 0;
let current: HTMLElement | null = null;
let mx = 0;
let my = 0;

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function hide(): void {
  window.clearTimeout(timer);
  current = null;
  if (tip) { tip.remove(); tip = null; }
}

function place(): void {
  if (!tip) return;
  const s = scale();
  tip.style.transform = `scale(${s})`;
  const w = tip.offsetWidth * s;
  const h = tip.offsetHeight * s;
  let x = mx + 16;
  let y = my + 20;
  if (x + w > window.innerWidth - 8) x = Math.max(8, mx - w - 12);
  if (y + h > window.innerHeight - 8) y = Math.max(8, my - h - 14);
  tip.style.left = `${x}px`;
  tip.style.top = `${y}px`;
}

function show(el: HTMLElement): void {
  const title = el.dataset['tipTitle'] ?? '';
  const text = el.dataset['tip'] ?? '';
  const key = el.dataset['tipKey'] ?? '';
  if (!title && !text && !key) return;
  tip = document.createElement('div');
  tip.className = 'xo-tip';
  tip.innerHTML =
    (title ? `<div class="xo-tip-title">${esc(title)}</div>` : '') +
    (text ? `<div class="xo-tip-text">${esc(text)}</div>` : '') +
    (key ? `<div class="xo-tip-key">${esc(key)}</div>` : '');
  document.body.appendChild(tip);
  place();
  requestAnimationFrame(() => tip?.classList.add('show'));
}

document.addEventListener('mouseover', e => {
  const el = (e.target as HTMLElement | null)?.closest?.<HTMLElement>('[data-tip],[data-tip-title]') ?? null;
  if (el === current) return;
  hide();
  if (!el || el.hasAttribute('disabled')) return;
  current = el;
  mx = (e as MouseEvent).clientX; my = (e as MouseEvent).clientY;
  timer = window.setTimeout(() => { if (current === el && el.isConnected) show(el); }, DELAY);
}, true);

document.addEventListener('mousemove', e => {
  mx = e.clientX; my = e.clientY;
  if (tip) place();
}, true);

document.addEventListener('mouseout', e => {
  const to = (e as MouseEvent).relatedTarget as Node | null;
  if (current && (!to || !current.contains(to))) hide();
}, true);

for (const ev of ['mousedown', 'wheel', 'keydown', 'xoe:navigate']) document.addEventListener(ev, hide, true);
window.addEventListener('blur', hide);
