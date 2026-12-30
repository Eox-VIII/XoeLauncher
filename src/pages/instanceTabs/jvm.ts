// ============================================================
//  XoeLauncher — pages/instanceTabs/jvm.ts
// ============================================================
import { updateInstance } from '../../instances';
import { showToast } from '../../toast';
import { DEFAULT_JVM_ARGS } from '../../types';
import type { Instance } from '../../types';

const SVG = {
  trash: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
    stroke-linecap="round" stroke-linejoin="round">
    <polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
    <path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/>
  </svg>`,
  edit: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
    stroke-linecap="round" stroke-linejoin="round">
    <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
    <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
  </svg>`,
  plus: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
    stroke-linecap="round" stroke-linejoin="round">
    <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
  </svg>`,
};

let boundInstance: Instance;
let boundOnUpdate: (i: Instance) => void;

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function ramValues(instance: Instance): { min: number; max: number } {
  const max = instance.ramMaxMB ?? instance.ramMB ?? 4096;
  // 512 Mo — même valeur par défaut que le launcher officiel Minecraft.
  const min = instance.ramMinMB ?? Math.min(512, max);
  return { min, max };
}

/**
 * Détermine, pour chaque argument, s'il correspond encore exactement à une
 * valeur par défaut non modifiée (badge "Défaut"). Les arguments par défaut
 * restent pleinement éditables/supprimables — le badge disparaît simplement
 * dès que la valeur diverge de l'original.
 */
function computeDefaultFlags(args: string[]): boolean[] {
  const remaining = [...DEFAULT_JVM_ARGS];
  return args.map(a => {
    const idx = remaining.indexOf(a);
    if (idx >= 0) { remaining.splice(idx, 1); return true; }
    return false;
  });
}

// ─── Rendu ───────────────────────────────────────────────────

export function renderJvmTab(instance: Instance): string {
  const { min, max } = ramValues(instance);
  const args = instance.jvmArgs ?? [];

  return `
    <div class="tab-section">
      <p class="tab-section-label">Mémoire allouée (RAM)</p>
      <div class="jvm-ram-grid">
        ${renderRamField('min', 'Minimum', min)}
        ${renderRamField('max', 'Maximum', max)}
      </div>
    </div>

    <div class="tab-section">
      <p class="tab-section-label">Arguments JVM</p>
      <div class="jvm-add-row">
        <input type="text" id="jvm-arg-input" class="wizard-input" placeholder="-Dexemple.propriete=valeur"
               autocomplete="off" spellcheck="false" />
        <button class="btn-primary jvm-add-btn" id="jvm-add-arg-btn">${SVG.plus}<span>Ajouter</span></button>
      </div>
      <div class="jvm-args-list" id="jvm-args-list">
        ${renderArgsListInner(args)}
      </div>
    </div>`;
}

function renderRamField(key: 'min' | 'max', label: string, value: number): string {
  const pct = ((value - 512) / (16384 - 512)) * 100;
  return `
    <div class="jvm-ram-field">
      <label class="wizard-label">${label}</label>
      <div class="wizard-ram-row">
        <input type="range" id="jvm-ram-${key}-slider" class="ui-slider" min="512" max="16384" step="256"
               value="${value}" style="--pct: ${pct}%" />
        <div class="wizard-ram-input-wrap">
          <input type="number" id="jvm-ram-${key}-input" class="wizard-input wizard-ram-input"
                 min="512" max="32768" step="256" value="${value}" />
          <span class="wizard-ram-unit">Mo</span>
        </div>
      </div>
    </div>`;
}

function renderArgsListInner(args: string[]): string {
  const flags = computeDefaultFlags(args);
  return args.map((a, i) => renderArgRow(a, flags[i] ?? false, i)).join('');
}

function renderArgRow(value: string, isDefault: boolean, index: number): string {
  return `
    <div class="jvm-arg-row" data-index="${index}">
      <span class="jvm-arg-text">${escapeHtml(value)}</span>
      ${isDefault ? `<span class="jvm-arg-default-tag">Défaut</span>` : ''}
      <div class="jvm-arg-actions">
        <button class="jvm-arg-btn" data-action="edit" title="Modifier">${SVG.edit}</button>
        <button class="jvm-arg-btn" data-action="delete" title="Supprimer">${SVG.trash}</button>
      </div>
    </div>`;
}

function rerenderArgsList(): void {
  const list = document.getElementById('jvm-args-list');
  if (!list) return;
  list.innerHTML = renderArgsListInner(boundInstance.jvmArgs ?? []);
  bindArgsListEvents();
}

// ─── Events ──────────────────────────────────────────────────

export function bindJvmTab(instance: Instance, onUpdate: (i: Instance) => void): void {
  boundInstance = instance;
  boundOnUpdate = onUpdate;

  // Première visite de l'onglet : on "matérialise" les arguments par défaut
  // dans le JSON de l'instance, pour qu'ils soient réellement modifiables/
  // supprimables comme n'importe quel autre argument.
  if (!boundInstance.jvmArgs || boundInstance.jvmArgs.length === 0) {
    void seedDefaultArgs();
  }

  bindRamField('min');
  bindRamField('max');

  document.getElementById('jvm-add-arg-btn')?.addEventListener('click', async () => {
    const input = document.getElementById('jvm-arg-input') as HTMLInputElement | null;
    const value = input?.value.trim();
    if (!value) return;
    const args = [...(boundInstance.jvmArgs ?? []), value];
    const updated = await updateInstance(boundInstance.id, { jvmArgs: args });
    if (updated) {
      boundInstance = updated;
      boundOnUpdate(updated);
      if (input) input.value = '';
      rerenderArgsList();
      showToast('Argument JVM ajouté.');
    }
  });

  const argInput = document.getElementById('jvm-arg-input') as HTMLInputElement | null;
  argInput?.addEventListener('keydown', e => {
    if (e.key === 'Enter') document.getElementById('jvm-add-arg-btn')?.click();
  });

  bindArgsListEvents();
}

async function seedDefaultArgs(): Promise<void> {
  const updated = await updateInstance(boundInstance.id, { jvmArgs: [...DEFAULT_JVM_ARGS] });
  if (updated) { boundInstance = updated; boundOnUpdate(updated); rerenderArgsList(); }
}

function bindRamField(key: 'min' | 'max'): void {
  const slider = document.getElementById(`jvm-ram-${key}-slider`) as HTMLInputElement | null;
  const input  = document.getElementById(`jvm-ram-${key}-input`)  as HTMLInputElement | null;
  if (!slider || !input) return;

  const commit = async (rawValue: number) => {
    const value = clamp(rawValue, 512, 32768);
    input.value = String(value);
    slider.value = String(Math.min(value, 16384));
    slider.style.setProperty('--pct', `${((Math.min(value, 16384) - 512) / (16384 - 512)) * 100}%`);

    const patch = key === 'min' ? { ramMinMB: value } : { ramMaxMB: value, ramMB: value };
    const updated = await updateInstance(boundInstance.id, patch);
    if (updated) { boundInstance = updated; boundOnUpdate(updated); }
  };

  slider.addEventListener('input', () => {
    const v = parseInt(slider.value, 10);
    input.value = String(v);
    slider.style.setProperty('--pct', `${((v - 512) / (16384 - 512)) * 100}%`);
  });
  slider.addEventListener('change', () => commit(parseInt(slider.value, 10)));

  input.addEventListener('change', () => {
    const v = parseInt(input.value, 10);
    commit(Number.isNaN(v) ? ramValues(boundInstance)[key] : v);
  });
}

function bindArgsListEvents(): void {
  document.querySelectorAll<HTMLElement>('.jvm-arg-btn[data-action="delete"]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const row = btn.closest<HTMLElement>('.jvm-arg-row');
      const idx = parseInt(row?.dataset['index'] ?? '-1', 10);
      if (idx < 0) return;
      const args = [...(boundInstance.jvmArgs ?? [])];
      args.splice(idx, 1);
      const updated = await updateInstance(boundInstance.id, { jvmArgs: args });
      if (updated) { boundInstance = updated; boundOnUpdate(updated); rerenderArgsList(); }
    });
  });

  document.querySelectorAll<HTMLElement>('.jvm-arg-btn[data-action="edit"]').forEach(btn => {
    btn.addEventListener('click', () => {
      const row = btn.closest<HTMLElement>('.jvm-arg-row');
      if (!row) return;
      const idx = parseInt(row.dataset['index'] ?? '-1', 10);
      if (idx < 0) return;
      const current = (boundInstance.jvmArgs ?? [])[idx] ?? '';

      row.innerHTML = `<input type="text" class="wizard-input jvm-arg-edit-input" value="${escapeHtml(current)}" />`;
      const editInput = row.querySelector('input') as HTMLInputElement;
      editInput.focus();
      editInput.select();

      let committed = false;
      const commit = async () => {
        if (committed) return;
        committed = true;
        const value = editInput.value.trim();
        if (value) {
          const args = [...(boundInstance.jvmArgs ?? [])];
          args[idx] = value;
          const updated = await updateInstance(boundInstance.id, { jvmArgs: args });
          if (updated) { boundInstance = updated; boundOnUpdate(updated); }
        }
        rerenderArgsList();
      };

      editInput.addEventListener('blur', commit);
      editInput.addEventListener('keydown', e => {
        if (e.key === 'Enter') editInput.blur();
        if (e.key === 'Escape') { committed = true; rerenderArgsList(); }
      });
    });
  });
}
