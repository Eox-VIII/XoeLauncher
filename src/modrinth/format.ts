// ============================================================
//  XoeLauncher — modrinth/format.ts
//  Formatage (nombres, dates, tailles) et libellés français.
// ============================================================
import type { GameVersionTag } from './api';

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** 289940000 → « 289.94M », 38200 → « 38.2K ». */
export function compactNumber(n: number): string {
  const trim = (x: number, d: number) => String(Number(x.toFixed(d)));
  if (n >= 1e9) return `${trim(n / 1e9, 2)}B`;
  if (n >= 1e6) return `${trim(n / 1e6, 2)}M`;
  if (n >= 1e3) return `${trim(n / 1e3, 1)}K`;
  return String(n);
}

const rtf = new Intl.RelativeTimeFormat('fr', { numeric: 'auto' });

export function relativeDate(iso: string): string {
  const t = new Date(iso).getTime();
  if (isNaN(t)) return '';
  const diff = (t - Date.now()) / 1000;
  const abs = Math.abs(diff);
  const units: [number, Intl.RelativeTimeFormatUnit][] = [
    [60, 'second'], [3600, 'minute'], [86400, 'hour'], [604800, 'day'],
    [2629800, 'week'], [31557600, 'month'], [Infinity, 'year'],
  ];
  const divisors = [1, 60, 3600, 86400, 604800, 2629800, 31557600];
  for (let i = 0; i < units.length; i++) {
    if (abs < units[i]![0]) {
      const v = Math.round(diff / divisors[i]!);
      return rtf.format(v === 0 ? 0 : v, units[i]![1]);
    }
  }
  return '';
}

export function fullDate(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
}

export function shortDate(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function fileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} Mo`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} Ko`;
  return `${bytes} o`;
}

// ─── Libellés ────────────────────────────────────────────────

const CATEGORY_FR: Record<string, string> = {
  // Mods / modpacks
  adventure: 'Aventure', cursed: 'Maudit', decoration: 'Décoration', economy: 'Économie',
  equipment: 'Équipement', food: 'Nourriture', 'game-mechanics': 'Mécaniques de jeu', library: 'Bibliothèque',
  magic: 'Magie', management: 'Gestion', minigame: 'Mini-jeu', mobs: 'Créatures', optimization: 'Optimisation',
  social: 'Social', storage: 'Stockage', technology: 'Technologie', transportation: 'Transport',
  utility: 'Utilitaire', worldgen: 'Génération du monde',
  challenging: 'Difficile', combat: 'Combat', 'kitchen-sink': 'Tout-en-un', lightweight: 'Léger',
  multiplayer: 'Multijoueur', quests: 'Quêtes',
  // Packs de ressources
  audio: 'Audio', blocks: 'Blocs', 'core-shaders': 'Core shaders', entities: 'Entités', environment: 'Environnement',
  fonts: 'Polices', gui: 'Interface', items: 'Objets', locale: 'Langues', models: 'Modèles',
  modded: 'Moddé', realistic: 'Réaliste', simplistic: 'Simpliste', themed: 'Thématique', tweaks: 'Ajustements',
  'vanilla-like': 'Proche du vanilla',
  // Shaders
  atmosphere: 'Atmosphère', bloom: 'Bloom', 'colored-lighting': 'Éclairage coloré', foliage: 'Feuillage',
  'path-tracing': 'Path tracing', pbr: 'PBR', reflections: 'Reflets', shadows: 'Ombres',
  cartoon: 'Cartoon', fantasy: 'Fantaisie', 'semi-realistic': 'Semi-réaliste',
  potato: 'Patate', low: 'Faible', medium: 'Moyen', high: 'Élevé', screenshot: 'Capture d\'écran',
  // Résolutions
  '8x-': '8x ou moins', '16x': '16x', '32x': '32x', '48x': '48x', '64x': '64x', '128x': '128x', '256x': '256x', '512x+': '512x ou plus',
};

const LOADER_LABELS: Record<string, string> = {
  fabric: 'Fabric', forge: 'Forge', neoforge: 'NeoForge', quilt: 'Quilt', liteloader: 'LiteLoader',
  modloader: 'ModLoader', rift: 'Rift', 'legacy-fabric': 'Legacy Fabric', babric: 'Babric', 'bta-babric': 'BTA (Babric)',
  nilloader: 'NilLoader', ornithe: 'Ornithe', 'java-agent': 'Java Agent',
  iris: 'Iris', optifine: 'OptiFine', canvas: 'Canvas', vanilla: 'Vanilla (shaders)',
  bukkit: 'Bukkit', spigot: 'Spigot', paper: 'Paper', purpur: 'Purpur', folia: 'Folia', sponge: 'Sponge',
  bungeecord: 'BungeeCord', geyser: 'Geyser Extension', waterfall: 'Waterfall', velocity: 'Velocity', datapack: 'Data Pack',
  minecraft: 'Minecraft',
};

export function prettify(slug: string): string {
  return slug.replace(/[-_]/g, ' ').replace(/^./, c => c.toUpperCase());
}

/** Loader d'une instance du launcher (« vanilla » = sans loader, pas le pack de shaders). */
export function instanceLoaderLabel(slug: string): string { return slug === 'vanilla' ? 'Vanilla' : loaderLabel(slug); }
export function categoryLabel(slug: string): string { return CATEGORY_FR[slug] ?? prettify(slug); }
export function loaderLabel(slug: string): string { return LOADER_LABELS[slug] ?? prettify(slug); }

export const HEADER_LABELS: Record<string, string> = {
  categories: 'Catégorie', features: 'Fonctionnalités', resolutions: 'Résolution',
  'performance impact': 'Impact sur les performances',
};

/** « Client ou serveur » / « Client » / « Serveur » / « Client et serveur ». */
export function envLabel(client: string, server: string): string | null {
  const c = client !== 'unsupported' && client !== 'unknown';
  const s = server !== 'unsupported' && server !== 'unknown';
  if (client === 'required' && server === 'required') return 'Client et serveur';
  if (c && s) return 'Client ou serveur';
  if (c) return 'Client';
  if (s) return 'Serveur';
  return null;
}

// ─── Versions du jeu ─────────────────────────────────────────

function seriesOf(v: string): string {
  const parts = v.split('.');
  return parts.length >= 2 ? `${parts[0]}.${parts[1]}` : v;
}

/** Regroupe des versions du jeu : « 1.21.x » quand toute la série est supportée. */
export function groupGameVersions(supported: string[], all: GameVersionTag[]): string[] {
  const sup = new Set(supported);
  const releases = all.filter(v => v.version_type === 'release');
  const bySeries = new Map<string, string[]>();
  for (const r of releases) {
    const k = seriesOf(r.version);
    if (!bySeries.has(k)) bySeries.set(k, []);
    bySeries.get(k)!.push(r.version);
  }
  const out: string[] = [];
  const seen = new Set<string>();
  for (const v of all) {
    if (!sup.has(v.version)) continue;
    if (v.version_type !== 'release') { out.push(v.version); continue; }
    const k = seriesOf(v.version);
    const members = bySeries.get(k) ?? [];
    if (members.length >= 2 && members.every(m => sup.has(m))) {
      if (!seen.has(k)) { seen.add(k); out.push(`${k}.x`); }
    } else {
      out.push(v.version);
    }
  }
  // Versions inconnues des étiquettes (ajoutées depuis) : on les garde telles quelles.
  const known = new Set(all.map(v => v.version));
  for (const s of supported) if (!known.has(s)) out.push(s);
  return out;
}
