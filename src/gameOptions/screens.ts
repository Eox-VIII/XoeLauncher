// ============================================================
//  XoeLauncher — gameOptions/screens.ts
//  Arborescence des écrans d'options, calquée sur le menu « Options » de
//  Minecraft (mêmes écrans, mêmes sections, même ordre). Les options absentes
//  du jeu (RAM, réglages techniques…) sont ajoutées dans des écrans à part.
// ============================================================
import { CATEGORIES, OPTIONS, OPTION_BY_KEY, type CatId, type Opt } from './catalog';

/** Élément d'un écran : une option (par sa clé), un lien vers un autre écran. */
export interface Item {
  opt?: string;
  nav?: string;
  /** Libellé affiché (celui de Minecraft) à la place du libellé du catalogue. */
  label?: string;
  /** Occupe toute la largeur. */
  wide?: boolean;
  /** Option booléenne affichée comme un choix : [libellé de « false », libellé de « true »]. */
  as?: [string, string];
}

export type Special = 'keys' | 'langs' | 'ram' | 'extras' | 'credits';

export interface Section { title?: string; items?: Item[]; special?: Special; }

export interface Screen {
  id: string;
  /** Titre de l'écran (« Graphismes »…). */
  title: string;
  /** Libellé du bouton qui y mène. */
  button?: string;
  sections: Section[];
}

const o = (opt: string, label?: string, extra: Partial<Item> = {}): Item => ({ opt, ...(label ? { label } : {}), ...extra });
const nav = (id: string, label: string): Item => ({ nav: id, label });

export const SCREENS: Screen[] = [
  { id: 'online', title: 'Options en ligne', button: 'En ligne…', sections: [
    { title: 'Liste d\'amis', items: [o('inGameNotification', 'Notification en jeu')] },
    { title: 'Serveurs', items: [o('allowServerListing', 'Listage du nom', { wide: true })] },
    { title: 'Realms', items: [o('realmsNotifications', 'Nouvelles et invitations', { wide: true })] },
  ] },

  { id: 'skin', title: 'Personnalisation du skin', button: 'Personnalisation du skin…', sections: [{ items: [
    o('modelPart_cape', 'Cape'), o('modelPart_jacket', 'Veste'),
    o('modelPart_left_sleeve', 'Manche gauche'), o('modelPart_right_sleeve', 'Manche droite'),
    o('modelPart_left_pants_leg', 'Jambe gauche'), o('modelPart_right_pants_leg', 'Jambe droite'),
    o('modelPart_hat', 'Chapeau'), o('mainHand', 'Main principale'),
  ] }] },

  { id: 'sound', title: 'Options pour la musique et les sons', button: 'Musique et sons…', sections: [{ items: [
    o('soundCategory_master', 'Volume principal', { wide: true }),
    o('soundCategory_music', 'Musique'), o('soundCategory_record', 'Blocs musicaux'),
    o('soundCategory_weather', 'Météo'), o('soundCategory_block', 'Blocs'),
    o('soundCategory_hostile', 'Créatures hostiles'), o('soundCategory_neutral', 'Créatures passives'),
    o('soundCategory_player', 'Joueurs'), o('soundCategory_ambient', 'Environnement'),
    o('soundCategory_voice', 'Narrateur'), o('soundCategory_ui', 'Interface'),
    o('soundDevice', 'Périphérique', { wide: true }),
    o('showSubtitles', 'Sous-titres'), o('directionalAudio', 'Audio directionnel'),
    o('musicFrequency', 'Fréquence musicale'), o('musicToast', 'Notification musicale'),
  ] }] },

  { id: 'graphics', title: 'Options graphiques', button: 'Graphismes…', sections: [
    { title: 'Affichage', items: [
      o('fullscreenResolution', 'Mode plein écran exclusif (résolution)', { wide: true }),
      o('maxFps', 'FPS max'), o('enableVsync', 'Synchro verticale'),
      o('inactivityFpsLimit', 'Réduire les FPS si'), o('guiScale', 'Taille de l\'interface'),
      o('fullscreen', 'Plein écran'), o('exclusiveFullscreen', 'Plein écran exclusif'),
      o('gamma', 'Luminosité'), o('preferredGraphicsBackend', 'API graphique'),
    ] },
    { title: 'Qualité et performances', items: [
      o('graphicsPreset', 'Préréglage', { wide: true }),
      o('biomeBlendRadius', 'Fondu des biomes'), o('renderDistance', 'Distance d\'affichage'),
      o('prioritizeChunkUpdates', 'MàJ des chunks'), o('simulationDistance', 'Distance de simulation'),
      o('ao', 'Éclairage adouci'), o('renderClouds', 'Nuages'),
      o('particles', 'Particules'), o('mipmapLevels', 'Niveaux de détails'),
      o('entityShadows', 'Ombre des entités'), o('entityDistanceScaling', 'Distance des entités'),
      o('menuBackgroundBlurriness', 'Flou de l\'arrière-plan des menus'), o('cloudRange', 'Distance des nuages'),
      o('cutoutLeaves', 'Feuilles transparentes'), o('weatherRadius', 'Rayon des effets météo'),
      o('textureFiltering', 'Filtrage des textures'), o('maxAnisotropyBit', 'Filtrage anisotrope'),
      o('improvedTransparency', 'Transparence améliorée'),
    ] },
    { title: 'Préférences', items: [
      o('showAutosaveIndicator', 'Indicateur de sauvegarde'), o('vignette', 'Vignettage'),
      o('attackIndicator', 'Indicateur d\'attaque'), o('chunkSectionFadeInTime', 'Fondu des chunks'),
    ] },
  ] },

  { id: 'controls', title: 'Contrôles', button: 'Contrôles…', sections: [{ items: [
    nav('mouse', 'Options de la souris…'), nav('keys', 'Assignation des touches…'),
    o('toggleCrouch', 'S\'accroupir', { as: ['Maintenir', 'Basculer'] }), o('toggleSprint', 'Courir', { as: ['Maintenir', 'Basculer'] }),
    o('toggleAttack', 'Attaquer/détruire', { as: ['Maintenir', 'Basculer'] }), o('toggleUse', 'Utiliser un objet/placer un bloc', { as: ['Maintenir', 'Basculer'] }),
    o('autoJump', 'Saut automatique'), o('sprintWindow', 'Intervalle pour courir'),
    o('quitShortcuts', 'Raccourcis pour quitter'), o('operatorItemsTab', 'Inventaire d\'opérateur'),
  ] }] },

  { id: 'mouse', title: 'Options de la souris', sections: [{ items: [
    o('mouseSensitivity', 'Sensibilité'), o('mouseWheelSensitivity', 'Sensibilité de la molette'),
    o('discrete_mouse_scroll', 'Défilement discret'), o('invertXMouse', 'Inverser l\'axe X'),
    o('invertYMouse', 'Inverser l\'axe Y'), o('allowCursorChanges', 'Changements du curseur'),
  ] }] },

  { id: 'keys', title: 'Assignation des touches', sections: [{ special: 'keys' }] },

  { id: 'language', title: 'Langue', button: 'Langue…', sections: [
    { special: 'langs' },
    { title: 'Options de police', items: [o('forceUnicodeFont', 'Police Unicode'), o('japaneseGlyphVariants', 'Caractères japonais')] },
  ] },

  { id: 'chat', title: 'Options du tchat', button: 'Tchat…', sections: [{ items: [
    o('chatVisibility', 'Tchat'), o('chatColors', 'Couleurs'),
    o('chatLinks', 'Liens Internet'), o('chatLinksPrompt', 'Avertir sur les liens'),
    o('chatOpacity', 'Opacité du texte'), o('textBackgroundOpacity', 'Opacité du fond du texte'),
    o('chatScale', 'Taille du texte'), o('chatLineSpacing', 'Interligne'),
    o('chatDelay', 'Délai du tchat'), o('chatWidth', 'Largeur'),
    o('chatHeightFocused', 'Hauteur avec focus'), o('chatHeightUnfocused', 'Hauteur sans focus'),
    o('narrator', 'Narrateur'), o('autoSuggestions', 'Commandes assistées'),
    o('hideMatchedNames', 'Masquer par nom'), o('reducedDebugInfo', 'Infos F3 réduites'),
    o('onlyShowSecureChat', 'Tchat sécurisé'), o('saveChatDrafts', 'Sauvegarder les brouillons'),
  ] }] },

  { id: 'packs', title: 'Packs de ressources', button: 'Packs de ressources…', sections: [{ items: [o('resourcePacks', undefined, { wide: true })] }] },

  { id: 'access', title: 'Options d\'accessibilité', button: 'Accessibilité…', sections: [{ items: [
    o('narrator', 'Narrateur'), nav('controls', 'Contrôles…'),
    o('showSubtitles', 'Sous-titres'), o('highContrast', 'Contraste élevé'),
    o('menuBackgroundBlurriness', 'Flou de l\'arrière-plan des menus'), o('textBackgroundOpacity', 'Opacité du fond du texte'),
    o('backgroundForChatOnly', 'Fond du texte', { as: ['Partout', 'Tchat'] }), o('chatOpacity', 'Opacité du texte'),
    o('chatLineSpacing', 'Interligne'), o('chatDelay', 'Délai du tchat'),
    o('notificationDisplayTime', 'Durée des notifications'), o('bobView', 'Mouvement de tête'),
    o('screenEffectScale', 'Effets de distorsion'), o('fovEffectScale', 'Effets de champ de vision'),
    o('darknessEffectScale', 'Pulsations d\'obscurité'), o('damageTiltStrength', 'Secousse de dégâts'),
    o('glintSpeed', 'Vitesse de scintillement'), o('glintStrength', 'Force de scintillement'),
    o('hideLightningFlashes', 'Cacher les flashs'), o('darkMojangStudiosBackground', 'Logo monochrome'),
    o('panoramaScrollSpeed', 'Vitesse du panorama'), o('hideSplashTexts', 'Masquer les textes d\'accueil'),
    o('narratorHotkey', 'Raccourci du narrateur'), o('highContrastBlockOutline', 'Contraste élevé du contour'),
    o('rotateWithMinecart', 'Tourner avec les wagonnets'),
  ] }] },

  { id: 'telemetry', title: 'Données de télémétrie', button: 'Données de télémétrie…', sections: [{ items: [
    o('telemetryOptInExtra', 'Envoyer les données facultatives', { wide: true }),
  ] }] },

  { id: 'credits', title: 'Crédits et attributions', button: 'Crédits et attributions…', sections: [{ special: 'credits' }] },

  // ── Écrans propres au launcher (absents du menu du jeu) ──
  { id: 'ram', title: 'Mémoire (RAM)', sections: [{ special: 'ram' }] },
  { id: 'extras', title: 'Autres options', sections: [{ special: 'extras' }] },
];

/** Les écrans accessibles depuis l'écran principal, dans l'ordre de Minecraft (2 colonnes). */
export const MAIN_BUTTONS: string[] = [
  'skin', 'sound', 'graphics', 'controls', 'language', 'chat', 'packs', 'access', 'telemetry', 'credits',
];
/** Écrans ajoutés par le launcher, présentés sous l'écran principal. */
export const LAUNCHER_BUTTONS: string[] = ['ram', 'extras'];

export const SCREEN_BY_ID: Map<string, Screen> = new Map(SCREENS.map(s => [s.id, s]));

/** Option affichée directement sur l'écran principal (à côté de « En ligne… »). */
export const MAIN_OPTION = 'fov';

/** Clés d'options placées sur au moins un écran. */
export function placedKeys(): Set<string> {
  const set = new Set<string>([MAIN_OPTION]);
  for (const s of SCREENS) for (const sec of s.sections) for (const it of sec.items ?? []) if (it.opt) set.add(it.opt);
  set.add('lang');
  return set;
}

/** Options du catalogue absentes des écrans du jeu, regroupées par ancienne catégorie. */
export function extraGroups(): { title: string; opts: Opt[] }[] {
  const placed = placedKeys();
  const out: { title: string; opts: Opt[] }[] = [];
  for (const c of CATEGORIES) {
    if (c.id === 'ram' || c.id === 'keys') continue;
    const opts = OPTIONS.filter(x => x.cat === (c.id as CatId) && !placed.has(x.key));
    if (opts.length) out.push({ title: c.label, opts });
  }
  return out;
}

/** Libellé affiché d'une option (celui de Minecraft si l'écran le précise). */
export function itemLabel(it: Item): string {
  return it.label ?? OPTION_BY_KEY.get(it.opt ?? '')?.label ?? it.opt ?? '';
}
