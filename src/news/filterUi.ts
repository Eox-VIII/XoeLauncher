// ============================================================
//  XoeLauncher — news/filterUi.ts
//  Contrôles de filtre partagés (onglet Actualités + Paramètres) : jeu, importance, version.
// ============================================================
import { GAME_LABELS, KIND_LABELS, KIND_ORDER, type NewsGame, type NewsKind } from './api';
import type { NewsFilters } from './filters';
import { dropdownHtml, type DDItem } from '../components/dropdown';

/** Choix de version : « Toutes », la version déjà retenue (même si elle n'est plus dans la liste), puis les versions connues. */
export function versionItems(versions: string[], current: string): DDItem[] {
  const list = versions.slice(0, 600);
  if (current && !list.includes(current)) list.unshift(current);
  return [{ value: '', label: 'Toutes les versions' }, ...list.map(v => ({ value: v }))];
}

/** HTML des filtres ; `id` distingue plusieurs instances sur une même page. */
export function filterControlsHtml(f: NewsFilters, id: string, versions: string[]): string {
  return `
    <div class="nw-fgroup">
      <span class="nw-flabel">Jeu</span>
      <div class="nw-chips">
        ${(['java', 'bedrock'] as NewsGame[]).map(g => `
          <button class="nw-chip g-${g} ${f.games.includes(g) ? 'active' : ''}" data-ng="${g}">${GAME_LABELS[g]}</button>`).join('')}
      </div>
    </div>
    <div class="nw-fgroup">
      <span class="nw-flabel">Importance</span>
      <div class="nw-chips">
        ${KIND_ORDER.map(k => `
          <button class="nw-chip k-${k} ${f.kinds.includes(k) ? 'active' : ''}" data-nk="${k}">${KIND_LABELS[k]}</button>`).join('')}
      </div>
    </div>
    <div class="nw-fgroup">
      <span class="nw-flabel">Version</span>
      ${dropdownHtml(`${id}-version`, { items: versionItems(versions, f.version), value: f.version, searchable: true })}
    </div>`;
}

/** Lie les contrôles : modifie `f` en place puis appelle `onChange`. */
export function bindFilterControls(root: HTMLElement, id: string, f: NewsFilters, onChange: () => void): void {
  const toggle = <T extends string>(list: T[], v: T): T[] => (list.includes(v) ? list.filter(x => x !== v) : [...list, v]);
  root.querySelectorAll<HTMLElement>('[data-ng]').forEach(b => b.addEventListener('click', () => {
    f.games = toggle(f.games, b.dataset['ng'] as NewsGame);
    b.classList.toggle('active', f.games.includes(b.dataset['ng'] as NewsGame));
    onChange();
  }));
  root.querySelectorAll<HTMLElement>('[data-nk]').forEach(b => b.addEventListener('click', () => {
    f.kinds = toggle(f.kinds, b.dataset['nk'] as NewsKind);
    b.classList.toggle('active', f.kinds.includes(b.dataset['nk'] as NewsKind));
    onChange();
  }));
  root.querySelector<HTMLSelectElement>(`#${id}-version`)?.addEventListener('change', e => {
    f.version = (e.target as HTMLSelectElement).value;
    onChange();
  });
}
