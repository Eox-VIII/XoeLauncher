// ============================================================
//  XoeLauncher — components/dropdown.ts
//  Menu déroulant UNIQUE du launcher (celui du tri des instances) : élément <x-dropdown>.
//  - s'utilise comme un <select> : attribut `value`, propriété `.value`, évènement `change`, `disabled` ;
//  - recherche intégrée dès qu'il y a beaucoup de choix, groupes et pastilles (badges) optionnels ;
//  - menu déplacé dans <body> (position fixe + zoom de l'interface appliqué) : jamais rogné par un conteneur
//    défilant ou une fenêtre de dialogue, ouvre vers le haut s'il manque de place en bas.
// ============================================================
import { appState } from '../state';

export interface DDItem { value: string; label?: string; badge?: string; group?: string }

export interface DDOptions {
  items: DDItem[];
  value: string;
  placeholder?: string;
  /** SVG affiché avant le libellé (ex. icône de tri). */
  icon?: string;
  /** Prend toute la largeur du conteneur. */
  full?: boolean;
  disabled?: boolean;
  /** Barre de recherche : auto au-dessus de 10 choix. */
  searchable?: boolean;
  /** Menu aligné sur le bord droit du bouton (barres d'outils). */
  alignRight?: boolean;
  cls?: string;
  /** Attributs HTML supplémentaires (ex. `data-ctl="select"`). */
  attrs?: string;
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const CHEVRON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>';
const SEARCH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>';

/** HTML d'un menu déroulant ; `id` permet de le retrouver (`document.getElementById(id)` → `.value`). */
export function dropdownHtml(id: string, o: DDOptions): string {
  return `<x-dropdown ${id ? `id="${esc(id)}"` : ''} class="xd ${o.full ? 'xd-full' : ''} ${o.cls ?? ''}" value="${esc(o.value)}"
    data-items="${esc(JSON.stringify(o.items))}" data-placeholder="${esc(o.placeholder ?? '')}"
    ${o.icon ? `data-icon="${esc(o.icon)}"` : ''} ${o.searchable !== undefined ? `data-searchable="${o.searchable}"` : ''}
    ${o.alignRight ? 'data-right="1"' : ''} ${o.disabled ? 'disabled' : ''} ${o.attrs ?? ''}></x-dropdown>`;
}

/** Raccourci : liste de [valeur, libellé]. */
export const ddItems = (pairs: [string, string][]): DDItem[] => pairs.map(([value, label]) => ({ value, label }));

// ─── Menu ouvert (un seul à la fois) ─────────────────────────

let current: { owner: XDropdown; menu: HTMLElement } | null = null;

function closeMenu(): void {
  if (!current) return;
  current.menu.remove();
  current.owner.classList.remove('open');
  current = null;
}

const uiScale = (): number => 0.8 + ((appState.uiScale ?? 2) - 1) * 0.2;

document.addEventListener('mousedown', e => {
  if (!current) return;
  const t = e.target as Node;
  if (current.menu.contains(t) || current.owner.contains(t)) return;
  closeMenu();
}, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(); });
window.addEventListener('resize', closeMenu);
window.addEventListener('scroll', e => {
  if (current && !current.menu.contains(e.target as Node)) closeMenu();
}, true);
window.addEventListener('xoe:navigate', closeMenu);

class XDropdown extends HTMLElement {
  private button: HTMLButtonElement | null = null;

  connectedCallback(): void {
    if (this.button) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'xd-btn';
    btn.disabled = this.hasAttribute('disabled');
    btn.addEventListener('click', () => { if (current?.owner === this) closeMenu(); else this.open(); });
    this.button = btn;
    this.appendChild(btn);
    this.refreshLabel();
  }

  static get observedAttributes(): string[] { return ['disabled', 'value']; }
  attributeChangedCallback(name: string): void {
    if (!this.button) return;
    if (name === 'disabled') this.button.disabled = this.hasAttribute('disabled');
    else this.refreshLabel();
  }

  get items(): DDItem[] {
    try { return JSON.parse(this.dataset['items'] ?? '[]') as DDItem[]; } catch { return []; }
  }
  /** Remplace la liste des choix (la valeur est conservée si elle existe encore). */
  set items(list: DDItem[]) { this.dataset['items'] = JSON.stringify(list); this.refreshLabel(); }

  get value(): string { return this.getAttribute('value') ?? ''; }
  set value(v: string) { this.setAttribute('value', v); }

  get disabled(): boolean { return this.hasAttribute('disabled'); }
  set disabled(v: boolean) { this.toggleAttribute('disabled', v); }

  private refreshLabel(): void {
    if (!this.button) return;
    const items = this.items;
    const hit = items.find(i => i.value === this.value);
    const label = hit ? (hit.label ?? hit.value) : (this.dataset['placeholder'] || (items[0]?.label ?? items[0]?.value ?? ''));
    const icon = this.dataset['icon'] ?? '';
    this.button.innerHTML = `${icon ? `<span class="xd-icon">${icon}</span>` : ''}<span class="xd-label">${esc(label)}</span>${CHEVRON}`;
  }

  private open(): void {
    closeMenu();
    const items = this.items;
    if (items.length === 0) return;
    const searchable = this.dataset['searchable'] ? this.dataset['searchable'] === 'true' : items.length > 10;

    const menu = document.createElement('div');
    menu.className = 'xd-menu';
    let lastGroup: string | undefined;
    const rows = items.map(i => {
      let head = '';
      if (i.group !== undefined && i.group !== lastGroup) {
        lastGroup = i.group;
        head = `<div class="xd-group" data-group="${esc(i.group)}">${esc(i.group)}</div>`;
      }
      return `${head}<div class="xd-item ${i.value === this.value ? 'active' : ''}" data-value="${esc(i.value)}"
        ${i.group !== undefined ? `data-group="${esc(i.group)}"` : ''}>${esc(i.label ?? i.value)}${i.badge ? `<span class="xd-badge">${esc(i.badge)}</span>` : ''}</div>`;
    }).join('');
    menu.innerHTML = `${searchable ? `<div class="xd-search">${SEARCH}<input type="text" placeholder="Rechercher…" autocomplete="off" spellcheck="false" /></div>` : ''}
      <div class="xd-list">${rows}</div>`;
    document.body.appendChild(menu);
    this.classList.add('open');
    current = { owner: this, menu };

    // Position : sous le bouton (ou au-dessus s'il manque de la place), zoom de l'interface appliqué.
    const scale = uiScale();
    const rect = this.button!.getBoundingClientRect();
    const gap = 6;
    menu.style.transformOrigin = 'top left';
    menu.style.transform = `scale(${scale})`;
    const minW = this.classList.contains('xd-full') ? rect.width / scale : Math.max(rect.width / scale, 170);
    menu.style.minWidth = `${minW}px`;
    if (this.classList.contains('xd-full')) menu.style.width = `${rect.width / scale}px`;
    const list = menu.querySelector<HTMLElement>('.xd-list')!;
    const below = window.innerHeight - rect.bottom - gap - 12;
    const above = rect.top - gap - 12;
    const up = below < 200 && above > below;
    const room = (up ? above : below) / scale;
    list.style.maxHeight = `${Math.max(120, Math.min(280, room - (searchable ? 46 : 0)))}px`;
    const mw = menu.offsetWidth * scale, mh = menu.offsetHeight * scale;
    let left = this.dataset['right'] ? rect.right - mw : rect.left;
    left = Math.max(8, Math.min(left, window.innerWidth - mw - 8));
    menu.style.left = `${left}px`;
    menu.style.top = `${up ? rect.top - gap - mh : rect.bottom + gap}px`;

    const input = menu.querySelector<HTMLInputElement>('.xd-search input');
    input?.focus();
    input?.addEventListener('input', () => {
      const q = input.value.trim().toLowerCase();
      list.querySelectorAll<HTMLElement>('.xd-item').forEach(el => {
        el.style.display = (el.textContent ?? '').toLowerCase().includes(q) ? '' : 'none';
      });
      list.querySelectorAll<HTMLElement>('.xd-group').forEach(g => {
        const any = [...list.querySelectorAll<HTMLElement>('.xd-item')].some(i => i.dataset['group'] === g.dataset['group'] && i.style.display !== 'none');
        g.style.display = any ? '' : 'none';
      });
    });
    list.querySelector<HTMLElement>('.xd-item.active')?.scrollIntoView({ block: 'center' });
    menu.addEventListener('click', e => {
      const it = (e.target as HTMLElement).closest<HTMLElement>('.xd-item');
      if (!it) return;
      const v = it.dataset['value'] ?? '';
      closeMenu();
      if (v !== this.value) {
        this.value = v;
        this.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
  }
}

if (!customElements.get('x-dropdown')) customElements.define('x-dropdown', XDropdown);
export type { XDropdown };
