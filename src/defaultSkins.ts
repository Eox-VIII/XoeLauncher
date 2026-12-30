// ============================================================
//  XoeLauncher — defaultSkins.ts
//  Skins par défaut de Minecraft (Steve, Alex, Ari…).
//
//  Ils appartiennent à Mojang et ne sont donc PAS embarqués dans le launcher :
//  le backend les lit dans un client.jar officiel (assets/minecraft/textures/
//  entity/player/{wide,slim}) et les met en cache sur le disque.
//  Tant qu'ils ne sont pas disponibles, un mannequin uni (créé ici) les remplace.
// ============================================================
import { invoke } from '@tauri-apps/api/core';

export type SkinVariant = 'wide' | 'slim';

/** Préfixe des clés logiques (« default:wide/steve ») utilisées dans l'interface. */
const KEY_PREFIX = 'default:';

let skins: Map<string, string> | null = null;      // "wide/steve" -> data URL
let pending: Promise<boolean> | null = null;
let lastFailureAt = 0;
let placeholder: string | null = null;

/** Clé logique d'un skin par défaut. */
export const defaultSkinKey = (variant: SkinVariant, name: string): string =>
  `${KEY_PREFIX}${variant}/${name}`;

/** Mannequin uni de remplacement (créé localement, sans aucune image Mojang). */
function placeholderSkin(): string {
  if (placeholder) return placeholder;
  try {
    const c = document.createElement('canvas');
    c.width = 64; c.height = 64;
    const ctx = c.getContext('2d');
    if (ctx) { ctx.fillStyle = '#6b5bd6'; ctx.fillRect(0, 0, 64, 64); }
    placeholder = c.toDataURL('image/png');
  } catch { placeholder = ''; }
  return placeholder;
}

/** true si les vrais skins par défaut sont disponibles. */
export const hasDefaultSkins = (): boolean => skins !== null;

/**
 * Charge les skins par défaut (cache disque, sinon extraction d'un client.jar).
 * Renvoie false en cas d'échec (hors-ligne…) ; une nouvelle tentative n'a lieu
 * qu'après 60 s.
 */
export function loadDefaultSkins(): Promise<boolean> {
  if (skins) return Promise.resolve(true);
  if (pending) return pending;
  if (Date.now() - lastFailureAt < 60_000) return Promise.resolve(false);
  pending = invoke<Record<string, string>>('load_default_skins')
    .then(map => {
      skins = new Map(Object.entries(map).map(([k, b64]) => [k, `data:image/png;base64,${b64}`]));
      return true;
    })
    .catch(e => {
      console.warn('Skins par défaut indisponibles :', e);
      lastFailureAt = Date.now();
      return false;
    })
    .finally(() => { pending = null; });
  return pending;
}

/** URL (data:) d'un skin par défaut, ou le mannequin de remplacement. */
export function defaultSkinUrl(variant: SkinVariant = 'wide', name = 'steve'): string {
  return skins?.get(`${variant}/${name}`) ?? placeholderSkin();
}

/** Convertit une clé logique « default:… » en URL réelle ; laisse les autres URL telles quelles. */
export function resolveSkinUrl(urlOrKey: string): string {
  if (!urlOrKey.startsWith(KEY_PREFIX)) return urlOrKey;
  const [variant, name] = urlOrKey.slice(KEY_PREFIX.length).split('/');
  return defaultSkinUrl((variant as SkinVariant) ?? 'wide', name ?? 'steve');
}
