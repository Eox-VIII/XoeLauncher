// ============================================================
//  XoeLauncher — gameOptions/catalog.ts
//  Catalogue des options de options.txt (Minecraft Java, dernière version) :
//  catégorie, contrôle d'édition, valeur par défaut du jeu. Valeurs et plages
//  d'après la documentation officielle (minecraft.wiki « Options.txt »).
//  Les valeurs sont manipulées sous forme de chaînes « comme dans le fichier »
//  (sans guillemets) ; `q` indique qu'elles sont écrites entre guillemets.
// ============================================================

export type CatId =
  | 'ram' | 'graphics' | 'display' | 'camera' | 'controls' | 'keys'
  | 'sound' | 'chat' | 'access' | 'multi' | 'skin' | 'advanced';

export interface Category { id: CatId; label: string; icon: string; desc: string; }

export const CATEGORIES: Category[] = [
  { id: 'ram',      label: 'Mémoire (RAM)',            icon: '▦', desc: 'RAM attribuée par défaut à une nouvelle instance.' },
  { id: 'graphics', label: 'Graphismes',               icon: '◈', desc: 'Qualité du rendu, distances d\'affichage, effets visuels.' },
  { id: 'display',  label: 'Affichage & performances', icon: '▭', desc: 'Fenêtre, plein écran, images par seconde, interface.' },
  { id: 'camera',   label: 'Caméra & effets',          icon: '◉', desc: 'Champ de vision et intensité des effets à l\'écran.' },
  { id: 'controls', label: 'Souris & commandes',       icon: '⌖', desc: 'Souris, bascules de touches et comportements de jeu.' },
  { id: 'keys',     label: 'Touches',                  icon: '⌨', desc: 'Raccourcis clavier et souris (cliquer pour réassigner).' },
  { id: 'sound',    label: 'Son & musique',            icon: '♪', desc: 'Volumes par catégorie, musique, sous-titres.' },
  { id: 'chat',     label: 'Chat',                     icon: '✎', desc: 'Affichage et comportement de la discussion.' },
  { id: 'access',   label: 'Accessibilité & interface', icon: '☺', desc: 'Langue, lisibilité, narrateur, éléments d\'interface.' },
  { id: 'multi',    label: 'Multijoueur & confidentialité', icon: '☍', desc: 'Serveurs, partage de présence, télémétrie.' },
  { id: 'skin',     label: 'Apparence du joueur',      icon: '♜', desc: 'Parties de la peau affichées (cape, veste, manches…).' },
  { id: 'advanced', label: 'Avancé',                   icon: '⚙', desc: 'Réglages techniques, tutoriel, packs de ressources.' },
];

export type Ctl =
  | { t: 'bool' }
  | { t: 'slider'; min: number; max: number; step: number; fmt: (v: number) => string; int?: boolean;
      toUi?: (raw: string) => number; toFile?: (ui: number) => string }
  | { t: 'select'; choices: { v: string; l: string }[] }
  | { t: 'number'; min: number; max: number; unit?: string }
  | { t: 'text'; placeholder?: string }
  | { t: 'list' }
  | { t: 'key' };

export interface Opt {
  key:   string;                  // clé dans options.txt
  label: string;
  desc?: string;
  def:   string;                  // valeur par défaut du jeu (affichage uniquement)
  ctl:   Ctl;
  cat:   CatId;
  group?: string;
  q?:    boolean;                 // valeur écrite entre guillemets
  /** Option visible seulement si… (lit la valeur courante d'une autre option). */
  showIf?: (get: (key: string) => string) => boolean;
}

// ─── Formats d'affichage ─────────────────────────────────────

const pct  = (v: number) => `${Math.round(v * 100)} %`;
const pct200 = (v: number) => (v >= 0.999 ? '*HYPERVITESSE*' : `${Math.round(v * 200)} %`);
const secs = (v: number) => `${v.toFixed(2).replace(/\.?0+$/, '')} s`;
const chunks = (v: number) => `${v} chunks`;
const vol = (v: number) => (v <= 0 ? 'Non' : `${Math.round(v * 100)} %`);
const gammaFmt = (v: number) => (v <= 0.001 ? 'Sombre' : Math.abs(v - 0.5) < 0.005 ? 'Par défaut' : v >= 0.999 ? 'Lumineux' : `${Math.round(v * 100)} %`);
const px = (v: number) => `${Math.round(v)} px`;
const times = (v: number) => `× ${v.toFixed(2).replace(/\.?0+$/, '')}`;

export function fmtFloat(n: number): string {
  const r = Math.round(n * 10000) / 10000;
  return Number.isInteger(r) ? r.toFixed(1) : String(r);
}

const yesNo = (key: string, label: string, def: boolean, cat: CatId, desc?: string, extra: Partial<Opt> = {}): Opt =>
  ({ key, label, desc, def: String(def), ctl: { t: 'bool' }, cat, ...extra });

const slider = (key: string, label: string, def: string, cat: CatId, ctl: Omit<Extract<Ctl, { t: 'slider' }>, 't'>, desc?: string, extra: Partial<Opt> = {}): Opt =>
  ({ key, label, desc, def, ctl: { t: 'slider', ...ctl }, cat, ...extra });

const unit = (key: string, label: string, def: string, cat: CatId, desc?: string, extra: Partial<Opt> = {}): Opt =>
  slider(key, label, def, cat, { min: 0, max: 1, step: 0.01, fmt: pct }, desc, extra);

const select = (key: string, label: string, def: string, cat: CatId, choices: [string, string][], desc?: string, extra: Partial<Opt> = {}): Opt =>
  ({ key, label, desc, def, ctl: { t: 'select', choices: choices.map(([v, l]) => ({ v, l })) }, cat, ...extra });

// ─── Langues proposées ───────────────────────────────────────

export const LANGUAGES: [string, string][] = [
  ['af_za', 'Afrikaans'], ['ar_sa', 'العربية'], ['ast_es', 'Asturianu'], ['az_az', 'Azərbaycanca'], ['ba_ru', 'Башҡортса'],
  ['bar', 'Boarisch'], ['be_by', 'Беларуская'], ['bg_bg', 'Български'], ['br_fr', 'Brezhoneg'], ['brb', 'Brabbels'],
  ['bs_ba', 'Bosanski'], ['ca_es', 'Català'], ['cs_cz', 'Čeština'], ['cy_gb', 'Cymraeg'], ['da_dk', 'Dansk'],
  ['de_at', 'Deutsch (Österreich)'], ['de_ch', 'Deutsch (Schweiz)'], ['de_de', 'Deutsch (Deutschland)'], ['el_gr', 'Ελληνικά'],
  ['en_au', 'English (Australia)'], ['en_ca', 'English (Canada)'], ['en_gb', 'English (United Kingdom)'], ['en_nz', 'English (New Zealand)'],
  ['en_pt', 'Pirate Speak'], ['en_ud', 'English (Upside Down)'], ['en_us', 'English (US)'], ['enp', 'Anglish'], ['enws', 'Shakespearean English'],
  ['eo_uy', 'Esperanto'], ['es_ar', 'Español (Argentina)'], ['es_cl', 'Español (Chile)'], ['es_ec', 'Español (Ecuador)'],
  ['es_es', 'Español (España)'], ['es_mx', 'Español (México)'], ['es_uy', 'Español (Uruguay)'], ['es_ve', 'Español (Venezuela)'],
  ['esan', 'Andalûh'], ['et_ee', 'Eesti'], ['eu_es', 'Euskara'], ['fa_ir', 'فارسی'], ['fi_fi', 'Suomi'], ['fil_ph', 'Filipino'],
  ['fo_fo', 'Føroyskt'], ['fr_ca', 'Français (Canada)'], ['fr_fr', 'Français (France)'], ['fra_de', 'Fränggisch'], ['fur_it', 'Furlan'],
  ['fy_nl', 'Frysk'], ['ga_ie', 'Gaeilge'], ['gd_gb', 'Gàidhlig'], ['gl_es', 'Galego'], ['haw_us', 'ʻŌlelo Hawaiʻi'], ['he_il', 'עברית'],
  ['hi_in', 'हिन्दी'], ['hr_hr', 'Hrvatski'], ['hu_hu', 'Magyar'], ['hy_am', 'Հայերեն'], ['id_id', 'Bahasa Indonesia'], ['ig_ng', 'Igbo'],
  ['io_en', 'Ido'], ['is_is', 'Íslenska'], ['isv', 'Medžuslovjansky'], ['it_it', 'Italiano'], ['ja_jp', '日本語'], ['jbo_en', 'la .lojban.'],
  ['ka_ge', 'ქართული'], ['kk_kz', 'Қазақша'], ['kn_in', 'ಕನ್ನಡ'], ['ko_kr', '한국어'], ['ksh_de', 'Kölsch'], ['kw_gb', 'Kernewek'],
  ['la_la', 'Latina'], ['lb_lu', 'Lëtzebuergesch'], ['li_li', 'Limburgs'], ['lmo', 'Lombard'], ['lo_la', 'ລາວ'], ['lol_us', 'LOLCAT'],
  ['lt_lt', 'Lietuvių'], ['lv_lv', 'Latviešu'], ['lzh', '文言'], ['mk_mk', 'Македонски'], ['mn_mn', 'Монгол'], ['ms_my', 'Bahasa Melayu'],
  ['mt_mt', 'Malti'], ['nah', 'Mexicayotl'], ['nds_de', 'Platdüütsch'], ['nl_be', 'Vlaams'], ['nl_nl', 'Nederlands'], ['nn_no', 'Norsk nynorsk'],
  ['nb_no', 'Norsk bokmål'], ['oc_fr', 'Occitan'], ['ovd', 'Övdalsk'], ['pl_pl', 'Polski'], ['pt_br', 'Português (Brasil)'],
  ['pt_pt', 'Português (Portugal)'], ['qya_aa', 'Quenya'], ['ro_ro', 'Română'], ['rpr', 'Ripoarisch'], ['ru_ru', 'Русский'],
  ['ry_ua', 'Руснацькый'], ['sah_sah', 'Сахалыы'], ['se_no', 'Davvisámegiella'], ['sk_sk', 'Slovenčina'], ['sl_si', 'Slovenščina'],
  ['so_so', 'Af-Soomaali'], ['sq_al', 'Shqip'], ['sr_cs', 'Srpski'], ['sr_sp', 'Српски'], ['sv_se', 'Svenska'], ['sxu', 'Säggssch'],
  ['szl', 'Ślōnskŏ'], ['ta_in', 'தமிழ்'], ['th_th', 'ไทย'], ['tlh_aa', 'tlhIngan Hol'], ['tok', 'toki pona'], ['tr_tr', 'Türkçe'],
  ['tt_ru', 'Татарча'], ['uk_ua', 'Українська'], ['val_es', 'Valencià'], ['vec_it', 'Vèneto'], ['vi_vn', 'Tiếng Việt'],
  ['vmf_de', 'Mainfränkisch'], ['yi_de', 'ייִדיש'], ['yo_ng', 'Yorùbá'], ['zh_cn', '简体中文'], ['zh_hk', '繁體中文 (香港)'], ['zh_tw', '繁體中文 (臺灣)'],
];

// ─── Options ─────────────────────────────────────────────────

const G = 'graphics', D = 'display', C = 'camera', K = 'controls', S = 'sound', H = 'chat',
      A = 'access', M = 'multi', P = 'skin', V = 'advanced';

export const OPTIONS: Opt[] = [
  // ── Graphismes ──
  select('graphicsPreset', 'Préréglage graphique', 'fancy', G, [['fast', 'Rapide'], ['fancy', 'Détaillé'], ['fabulous', 'Fabuleux'], ['custom', 'Personnalisé']],
    'Ensemble de réglages graphiques prédéfini.', { q: true }),
  select('preferredGraphicsBackend', 'API graphique', 'default', G, [['default', 'Automatique'], ['opengl', 'OpenGL'], ['vulkan', 'Vulkan']],
    'Moteur de rendu utilisé par le jeu (versions récentes uniquement).', { q: true }),
  slider('renderDistance', 'Distance d\'affichage', '12', G, { min: 2, max: 32, step: 1, int: true, fmt: chunks }),
  slider('simulationDistance', 'Distance de simulation', '12', G, { min: 5, max: 32, step: 1, int: true, fmt: chunks },
    'Distance à laquelle entités et blocs sont mis à jour.'),
  yesNo('ao', 'Éclairage doux', true, G, 'Ombrage adouci entre les blocs (occlusion ambiante).'),
  slider('biomeBlendRadius', 'Fondu des biomes', '2', G, { min: 0, max: 7, step: 1, int: true, fmt: v => (v === 0 ? 'Désactivé' : `${2 * v + 1} × ${2 * v + 1}`) },
    'Lissage des couleurs entre biomes voisins.'),
  yesNo('cutoutLeaves', 'Feuilles détaillées', true, G, 'Feuillages ajourés plutôt que pleins.'),
  yesNo('entityShadows', 'Ombres des entités', true, G),
  slider('entityDistanceScaling', 'Distance des entités', '1.0', G, { min: 0.5, max: 5, step: 0.25, fmt: v => `${Math.round(v * 100)} %` },
    'Distance maximale à laquelle les entités sont affichées.'),
  select('renderClouds', 'Nuages', 'true', G, [['false', 'Désactivés'], ['fast', 'Rapides'], ['true', 'Détaillés']], undefined, { q: true }),
  slider('cloudRange', 'Portée des nuages', '128', G, { min: 2, max: 128, step: 2, int: true, fmt: chunks },
    undefined, { showIf: get => get('renderClouds') !== 'false' }),
  select('particles', 'Particules', '0', G, [['0', 'Toutes'], ['1', 'Réduites'], ['2', 'Minimales']]),
  slider('weatherRadius', 'Rayon de la météo', '10', G, { min: 3, max: 10, step: 1, int: true, fmt: chunks }, 'Distance d\'affichage de la pluie et de la neige.'),
  yesNo('vignette', 'Vignettage', true, G, 'Assombrissement des bords de l\'écran.'),
  yesNo('improvedTransparency', 'Transparence améliorée', false, G, 'Tri correct des surfaces transparentes (plus coûteux).'),
  slider('mipmapLevels', 'Niveaux de mipmap', '4', G, { min: 0, max: 4, step: 1, int: true, fmt: v => (v === 0 ? 'Désactivé' : String(v)) }),
  select('textureFiltering', 'Filtrage des textures', '0', G, [['0', 'Aucun'], ['1', 'RGSS'], ['2', 'Anisotrope']]),
  select('maxAnisotropyBit', 'Filtrage anisotrope', '2', G, [['1', '2×'], ['2', '4×'], ['3', '8×']], undefined,
    { showIf: get => get('textureFiltering') === '2' }),
  slider('chunkSectionFadeInTime', 'Fondu d\'apparition des chunks', '0.75', G, { min: 0, max: 2, step: 0.05, fmt: secs }),
  select('prioritizeChunkUpdates', 'Mise à jour des chunks', '0', G, [['0', 'Asynchrone'], ['1', 'Semi-bloquante'], ['2', 'Bloquante']],
    'Détermine si la mise à jour des chunks bloque le rendu.'),
  unit('glintStrength', 'Intensité du scintillement des enchantements', '0.75', G),
  unit('glintSpeed', 'Vitesse du scintillement des enchantements', '0.5', G),

  // ── Affichage & performances ──
  yesNo('fullscreen', 'Plein écran', false, D),
  yesNo('exclusiveFullscreen', 'Plein écran exclusif', false, D, 'Mode plein écran dédié (peut réduire la latence).'),
  yesNo('macFullscreenMenuVisibility', 'Barre de menus en plein écran (macOS)', false, D),
  { key: 'fullscreenResolution', label: 'Résolution du plein écran', def: '', cat: D,
    desc: 'Format : largeur x hauteur @ fréquence : bits (ex. 1920x1080@144:32). Vide = résolution actuelle.', ctl: { t: 'text', placeholder: '1920x1080@144:32' } },
  yesNo('enableVsync', 'Synchronisation verticale (VSync)', true, D),
  slider('maxFps', 'Limite d\'images par seconde', '120', D, { min: 10, max: 260, step: 10, int: true, fmt: v => (v >= 260 ? 'Illimité' : `${v} FPS`) }),
  select('inactivityFpsLimit', 'Limite quand le jeu est inactif', 'afk', D, [['afk', 'Après inactivité (AFK)'], ['minimized', 'Fenêtre réduite']],
    'Quand réduire les FPS pour économiser des ressources.', { q: true }),
  slider('guiScale', 'Échelle de l\'interface', '0', D, { min: 0, max: 6, step: 1, int: true, fmt: v => (v === 0 ? 'Auto' : `${v}×`) }),
  slider('debugGuiScale', 'Échelle de l\'écran de débogage', '0', D, { min: -1, max: 6, step: 1, int: true, fmt: v => (v < 0 ? 'Comme l\'interface' : v === 0 ? 'Auto' : `${v}×`) }),
  slider('gamma', 'Luminosité', '0.5', D, { min: 0, max: 1, step: 0.01, fmt: gammaFmt }),
  { key: 'overrideWidth', label: 'Largeur de la fenêtre', def: '0', cat: D, desc: '0 = automatique.', ctl: { t: 'number', min: 0, max: 16384, unit: 'px' } },
  { key: 'overrideHeight', label: 'Hauteur de la fenêtre', def: '0', cat: D, desc: '0 = automatique.', ctl: { t: 'number', min: 0, max: 16384, unit: 'px' } },
  slider('menuBackgroundBlurriness', 'Flou de l\'arrière-plan des menus', '5', D, { min: 0, max: 10, step: 1, int: true, fmt: v => (v === 0 ? 'Désactivé' : String(v)) }),
  unit('panoramaScrollSpeed', 'Vitesse du panorama du menu', '1.0', D),
  yesNo('pauseOnLostFocus', 'Pause quand la fenêtre perd le focus', true, D),

  // ── Caméra & effets ──
  slider('fov', 'Champ de vision (FOV)', '0.0', C, {
    min: 30, max: 110, step: 1, int: true, fmt: v => (v === 70 ? '70 (Normal)' : v === 110 ? '110 (Quake Pro)' : String(v)),
    // Stocké de -1.0 (30°) à 1.0 (110°) : 0.0 = 70°, 0.5 = 90°.
    toUi: raw => Math.round(70 + 40 * (parseFloat(raw) || 0)),
    toFile: ui => fmtFloat((ui - 70) / 40),
  }, 'Largeur du champ de vision en degrés.'),
  unit('fovEffectScale', 'Effets sur le champ de vision', '1.0', C, 'Variation du FOV (course, vitesse, potions).'),
  unit('screenEffectScale', 'Effets de distorsion', '1.0', C, 'Effets de nausée et de portail.'),
  unit('darknessEffectScale', 'Pulsation de l\'obscurité', '1.0', C, 'Effet de pulsation provoqué par certaines créatures.'),
  unit('damageTiltStrength', 'Secousse lors des dégâts', '1.0', C),
  yesNo('bobView', 'Balancement de la vue', true, C, 'Mouvement de la caméra pendant la marche.'),
  yesNo('hideLightningFlashes', 'Masquer les éclairs', false, C, 'Évite le flash lumineux du ciel pendant les orages.'),

  // ── Souris & commandes ──
  slider('mouseSensitivity', 'Sensibilité de la souris', '0.5', K, { min: 0, max: 1, step: 0.01, fmt: pct200 }),
  yesNo('invertYMouse', 'Inverser la souris (vertical)', false, K),
  yesNo('invertXMouse', 'Inverser la souris (horizontal)', false, K),
  yesNo('discrete_mouse_scroll', 'Défilement discret de la molette', false, K),
  slider('mouseWheelSensitivity', 'Sensibilité de la molette', '1.0', K, { min: 1, max: 10, step: 0.25, fmt: v => v.toFixed(2) }),
  yesNo('allowCursorChanges', 'Autoriser les changements de curseur', true, K),
  yesNo('autoJump', 'Saut automatique', false, K),
  yesNo('toggleCrouch', 'Basculer pour s\'accroupir', false, K, 'Appui unique au lieu de maintenir.'),
  yesNo('toggleSprint', 'Basculer pour courir', false, K, 'Appui unique au lieu de maintenir.'),
  yesNo('toggleAttack', 'Basculer pour attaquer', false, K),
  yesNo('toggleUse', 'Basculer pour utiliser', false, K),
  slider('sprintWindow', 'Fenêtre de course (double appui)', '7', K, { min: 0, max: 10, step: 1, int: true, fmt: v => (v === 0 ? 'Désactivée' : `${v} ticks`) },
    'Délai pour déclencher la course en appuyant deux fois sur « avancer ».'),
  yesNo('rotateWithMinecart', 'Suivre la rotation des wagonnets', false, K),
  select('attackIndicator', 'Indicateur d\'attaque', '1', K, [['0', 'Désactivé'], ['1', 'Viseur'], ['2', 'Barre d\'objets']]),
  select('mainHand', 'Main principale', 'right', K, [['left', 'Gauche'], ['right', 'Droite']], undefined, { q: true }),
  yesNo('operatorItemsTab', 'Onglet des objets d\'opérateur', false, K, 'Affiche l\'onglet des objets d\'opérateur dans l\'inventaire créatif.'),
  yesNo('quitShortcuts', 'Raccourcis pour quitter', true, K),
  yesNo('ctrlClickEmulatesRightClick', 'Ctrl + clic = clic droit (macOS)', false, K),

  // ── Son & musique ──
  slider('soundCategory_master', 'Volume général', '1.0', S, { min: 0, max: 1, step: 0.01, fmt: vol }),
  slider('soundCategory_music', 'Musique', '1.0', S, { min: 0, max: 1, step: 0.01, fmt: vol }),
  slider('soundCategory_record', 'Jukebox / Blocs musicaux', '1.0', S, { min: 0, max: 1, step: 0.01, fmt: vol }),
  slider('soundCategory_weather', 'Météo', '1.0', S, { min: 0, max: 1, step: 0.01, fmt: vol }),
  slider('soundCategory_block', 'Blocs', '1.0', S, { min: 0, max: 1, step: 0.01, fmt: vol }),
  slider('soundCategory_hostile', 'Créatures hostiles', '1.0', S, { min: 0, max: 1, step: 0.01, fmt: vol }),
  slider('soundCategory_neutral', 'Créatures amicales', '1.0', S, { min: 0, max: 1, step: 0.01, fmt: vol }),
  slider('soundCategory_player', 'Joueurs', '1.0', S, { min: 0, max: 1, step: 0.01, fmt: vol }),
  slider('soundCategory_ambient', 'Ambiance / Environnement', '1.0', S, { min: 0, max: 1, step: 0.01, fmt: vol }),
  slider('soundCategory_voice', 'Voix / Narrateur', '1.0', S, { min: 0, max: 1, step: 0.01, fmt: vol }),
  slider('soundCategory_ui', 'Interface', '1.0', S, { min: 0, max: 1, step: 0.01, fmt: vol }),
  select('musicFrequency', 'Fréquence de la musique', 'DEFAULT', S, [['DEFAULT', 'Normale'], ['FREQUENT', 'Fréquente'], ['CONSTANT', 'Continue']], undefined, { q: true }),
  select('musicToast', 'Annonce de la musique', 'never', S, [['never', 'Jamais'], ['pause', 'Dans le menu pause'], ['pause_and_toast', 'Pause et notification']],
    'Affichage du titre de la musique en cours.', { q: true }),
  yesNo('showSubtitles', 'Sous-titres', false, S),
  yesNo('directionalAudio', 'Audio directionnel', false, S, 'Son spatialisé (HRTF).'),
  { key: 'soundDevice', label: 'Périphérique audio', def: '', cat: S, q: true, desc: 'Nom exact du périphérique de sortie. Vide = par défaut du système.', ctl: { t: 'text', placeholder: 'Système par défaut' } },

  // ── Chat ──
  select('chatVisibility', 'Visibilité du chat', '0', H, [['0', 'Affiché'], ['1', 'Commandes uniquement'], ['2', 'Masqué']]),
  yesNo('chatColors', 'Couleurs du chat', true, H),
  yesNo('chatLinks', 'Liens web cliquables', true, H),
  yesNo('chatLinksPrompt', 'Confirmer avant d\'ouvrir un lien', true, H),
  yesNo('autoSuggestions', 'Suggestions automatiques de commandes', true, H),
  unit('chatOpacity', 'Opacité du texte', '1.0', H),
  unit('textBackgroundOpacity', 'Opacité de l\'arrière-plan du texte', '0.5', H),
  yesNo('backgroundForChatOnly', 'Arrière-plan pour le chat uniquement', true, H),
  unit('chatLineSpacing', 'Interligne', '0.0', H),
  unit('chatScale', 'Taille du texte', '1.0', H),
  slider('chatWidth', 'Largeur du chat', '1.0', H, { min: 0, max: 1, step: 0.01, fmt: v => px(40 + v * 280) }),
  slider('chatHeightFocused', 'Hauteur (chat ouvert)', '1.0', H, { min: 0, max: 1, step: 0.01, fmt: v => px(20 + v * 160) }),
  slider('chatHeightUnfocused', 'Hauteur (chat fermé)', '0.4375', H, { min: 0, max: 1, step: 0.01, fmt: v => px(20 + v * 160) }),
  slider('chatDelay', 'Délai d\'affichage des messages', '0.0', H, { min: 0, max: 6, step: 0.5, fmt: v => (v === 0 ? 'Aucun' : `${v} s`) }),
  slider('notificationDisplayTime', 'Durée des notifications', '1.0', H, { min: 0, max: 10, step: 0.25, fmt: times }),
  yesNo('onlyShowSecureChat', 'Afficher seulement le chat sécurisé', false, H, 'Masque les messages non signés.'),
  yesNo('saveChatDrafts', 'Conserver le brouillon du chat', false, H),
  yesNo('hideMatchedNames', 'Masquer les noms correspondants', true, H),

  // ── Accessibilité & interface ──
  { key: 'lang', label: 'Langue', def: 'en_us', cat: A, ctl: { t: 'select', choices: LANGUAGES.map(([v, l]) => ({ v, l })) } },
  select('narrator', 'Narrateur', '0', A, [['0', 'Désactivé'], ['1', 'Tout narrer'], ['2', 'Narrer le chat'], ['3', 'Narrer le système']]),
  yesNo('narratorHotkey', 'Raccourci du narrateur (Ctrl + B)', true, A),
  yesNo('highContrast', 'Contraste élevé', false, A),
  yesNo('highContrastBlockOutline', 'Contour de bloc à contraste élevé', false, A),
  yesNo('forceUnicodeFont', 'Forcer la police Unicode', false, A),
  yesNo('japaneseGlyphVariants', 'Variantes de glyphes japonais', false, A),
  yesNo('darkMojangStudiosBackground', 'Fond sombre de l\'écran de chargement', false, A),
  yesNo('hideSplashTexts', 'Masquer les phrases du menu', false, A),
  yesNo('advancedItemTooltips', 'Infobulles avancées', false, A, 'Affiche l\'identifiant et les détails des objets.'),
  yesNo('reducedDebugInfo', 'Informations de débogage réduites', false, A, 'Masque les coordonnées et détails dans l\'écran F3.'),
  yesNo('showAutosaveIndicator', 'Indicateur de sauvegarde automatique', true, A),
  yesNo('onboardAccessibility', 'Écran d\'accessibilité au premier démarrage', true, A, 'Désactiver pour ne pas voir l\'écran d\'accueil de l\'accessibilité.'),

  // ── Multijoueur & confidentialité ──
  yesNo('allowServerListing', 'Apparaître dans les listes de serveurs', true, M),
  select('sharePresence', 'Partage de la présence', 'all', M, [['all', 'Tout'], ['limited', 'Limité'], ['none', 'Rien']], 'Informations de jeu visibles par vos amis.', { q: true }),
  yesNo('inGameNotification', 'Notifications en jeu', false, M),
  yesNo('realmsNotifications', 'Notifications Realms', true, M),
  yesNo('telemetryOptInExtra', 'Télémétrie facultative', false, M, 'Autorise l\'envoi de données de télémétrie supplémentaires.'),
  yesNo('skipMultiplayerWarning', 'Passer l\'avertissement multijoueur', false, M),
  yesNo('joinedFirstServer', 'Premier serveur déjà rejoint', false, M),
  yesNo('useNativeTransport', 'Transport réseau natif', true, M, 'Utilise les optimisations réseau natives du système.'),
  { key: 'lastServer', label: 'Dernier serveur', def: '', cat: M, desc: 'Adresse pré-remplie en connexion directe.', ctl: { t: 'text', placeholder: 'play.exemple.net' } },

  // ── Apparence du joueur ──
  yesNo('modelPart_cape', 'Cape', true, P),
  yesNo('modelPart_hat', 'Chapeau', true, P),
  yesNo('modelPart_jacket', 'Veste', true, P),
  yesNo('modelPart_left_sleeve', 'Manche gauche', true, P),
  yesNo('modelPart_right_sleeve', 'Manche droite', true, P),
  yesNo('modelPart_left_pants_leg', 'Jambe gauche du pantalon', true, P),
  yesNo('modelPart_right_pants_leg', 'Jambe droite du pantalon', true, P),

  // ── Avancé ──
  select('tutorialStep', 'Étape du tutoriel', 'movement', V,
    [['movement', 'Déplacement'], ['find_tree', 'Trouver un arbre'], ['punch_tree', 'Frapper l\'arbre'], ['open_inventory', 'Ouvrir l\'inventaire'], ['craft_planks', 'Fabriquer des planches'], ['none', 'Terminé (aucun tutoriel)']],
    'Choisir « Terminé » désactive les bulles du tutoriel dans les nouveaux mondes.'),
  { key: 'resourcePacks', label: 'Packs de ressources activés', def: '[]', cat: V,
    desc: 'Un identifiant par ligne, dans l\'ordre d\'application (ex. vanilla, file/MonPack.zip).', ctl: { t: 'list' } },
  yesNo('syncChunkWrites', 'Écriture synchrone des chunks', true, V, 'Plus sûr en cas de plantage, légèrement plus lent.'),
  select('glDebugVerbosity', 'Verbosité du débogage OpenGL', '1', V, [['0', 'Aucune'], ['1', 'Élevée'], ['2', 'Moyenne'], ['3', 'Faible'], ['4', 'Notification']]),
];

// ─── Touches ─────────────────────────────────────────────────

export interface KeyDef { id: string; label: string; def: string; group: string; }

const kb = (c: string) => `key.keyboard.${c}`;
/** Groupes dans l'ordre de l'écran « Assignation des touches » de Minecraft (+ Débogage, propre au launcher). */
export const KEY_GROUPS = ['Mouvements', 'Divers', 'Multijoueur', 'Gameplay', 'Inventaire', 'Mode Créatif', 'Mode Spectateur', 'Débogage (F3 + touche)'];
const [GM, GD, GP, GG, GI, GC, GS, GB] = KEY_GROUPS as [string, string, string, string, string, string, string, string];

export const KEYS: KeyDef[] = [
  { id: 'right', label: 'Aller à droite', def: kb('d'), group: GM },
  { id: 'left', label: 'Aller à gauche', def: kb('a'), group: GM },
  { id: 'forward', label: 'Avancer', def: kb('w'), group: GM },
  { id: 'sprint', label: 'Courir', def: kb('left.control'), group: GM },
  { id: 'back', label: 'Reculer', def: kb('s'), group: GM },
  { id: 'sneak', label: 'S\'accroupir', def: kb('left.shift'), group: GM },
  { id: 'jump', label: 'Sauter', def: kb('space'), group: GM },

  { id: 'quickActions', label: 'Actions rapides', def: kb('g'), group: GD },
  { id: 'toggleGui', label: 'Basculer l\'interface', def: kb('f1'), group: GD },
  { id: 'togglePerspective', label: 'Changer de point de vue', def: kb('f5'), group: GD },
  { id: 'toggleSpectatorShaderEffects', label: 'Effets de shader en mode Spectateur', def: kb('f4'), group: GD },
  { id: 'smoothCamera', label: 'Mode cinématique', def: kb('unknown'), group: GD },
  { id: 'fullscreen', label: 'Plein écran', def: kb('f11'), group: GD },
  { id: 'screenshot', label: 'Prendre une capture d\'écran', def: kb('f2'), group: GD },
  { id: 'advancements', label: 'Progrès', def: kb('l'), group: GD },

  { id: 'playerlist', label: 'Afficher la liste des joueurs', def: kb('tab'), group: GP },
  { id: 'socialInteractions', label: 'Autres joueurs', def: kb('p'), group: GP },
  { id: 'command', label: 'Entrer une commande', def: kb('slash'), group: GP },
  { id: 'friends', label: 'Liste d\'amis', def: kb('o'), group: GP },
  { id: 'chat', label: 'Ouvrir le tchat', def: kb('t'), group: GP },

  { id: 'attack', label: 'Attaquer/détruire', def: 'key.mouse.left', group: GG },
  { id: 'pickItem', label: 'Choisir le bloc', def: 'key.mouse.middle', group: GG },
  { id: 'use', label: 'Utiliser un objet/placer un bloc', def: 'key.mouse.right', group: GG },

  ...Array.from({ length: 9 }, (_, i) => ({ id: `hotbar.${i + 1}`, label: `Case ${i + 1} de la barre d'action`, def: kb(String(i + 1)), group: GI })),
  { id: 'drop', label: 'Jeter l\'objet sélectionné', def: kb('q'), group: GI },
  { id: 'inventory', label: 'Ouvrir/fermer l\'inventaire', def: kb('e'), group: GI },
  { id: 'swapOffhand', label: 'Échanger avec la main secondaire', def: kb('f'), group: GI },

  { id: 'loadToolbarActivator', label: 'Charger une barre d\'action', def: kb('x'), group: GC },
  { id: 'saveToolbarActivator', label: 'Sauvegarder la barre d\'action', def: kb('c'), group: GC },

  { id: 'spectatorOutlines', label: 'Mettre en évidence les joueurs', def: kb('unknown'), group: GS },
  { id: 'spectatorHotbar', label: 'Barre d\'action du spectateur', def: 'key.mouse.middle', group: GS },

  { id: 'debug.overlay', label: 'Afficher l\'écran de débogage', def: kb('f3'), group: GB },
  { id: 'debug.modifier', label: 'Touche de combinaison de débogage', def: kb('f3'), group: GB },
  { id: 'debug.reloadChunk', label: 'Recharger les chunks', def: kb('a'), group: GB },
  { id: 'debug.showHitboxes', label: 'Afficher les hitboxes', def: kb('b'), group: GB },
  { id: 'debug.clearChat', label: 'Effacer le chat', def: kb('d'), group: GB },
  { id: 'debug.showChunkBorders', label: 'Afficher les bordures de chunks', def: kb('g'), group: GB },
  { id: 'debug.showAdvancedTooltips', label: 'Infobulles avancées', def: kb('h'), group: GB },
  { id: 'debug.copyRecreateCommand', label: 'Copier la commande de recréation', def: kb('i'), group: GB },
  { id: 'debug.spectate', label: 'Passer en spectateur', def: kb('n'), group: GB },
  { id: 'debug.switchGameMode', label: 'Menu de mode de jeu', def: kb('f4'), group: GB },
  { id: 'debug.debugOptions', label: 'Options de débogage', def: kb('f6'), group: GB },
  { id: 'debug.focusPause', label: 'Pause à la perte du focus', def: kb('p'), group: GB },
  { id: 'debug.dumpDynamicTextures', label: 'Exporter les textures dynamiques', def: kb('s'), group: GB },
  { id: 'debug.reloadResourcePacks', label: 'Recharger les packs de ressources', def: kb('t'), group: GB },
  { id: 'debug.profiling', label: 'Profilage', def: kb('l'), group: GB },
  { id: 'debug.copyLocation', label: 'Copier la position', def: kb('c'), group: GB },
  { id: 'debug.dumpVersion', label: 'Exporter la version', def: kb('v'), group: GB },
  { id: 'debug.profilingChart', label: 'Graphique de profilage', def: kb('1'), group: GB },
  { id: 'debug.fpsCharts', label: 'Graphiques FPS', def: kb('2'), group: GB },
  { id: 'debug.networkCharts', label: 'Graphiques réseau', def: kb('3'), group: GB },
  { id: 'debug.lightmapTexture', label: 'Texture de lumière', def: kb('4'), group: GB },
  { id: 'debug.improvedTransparency', label: 'Transparence améliorée', def: kb('x'), group: GB },
  { id: 'debug.crash', label: 'Faire planter le jeu (maintenir)', def: kb('c'), group: GB },
];

export const KEY_PREFIX = 'key_key.';
export const keyOptionName = (id: string): string => KEY_PREFIX + id;

// ─── Noms de touches ─────────────────────────────────────────

const KEY_LABELS: Record<string, string> = {
  'left.shift': 'Maj gauche', 'right.shift': 'Maj droite', 'left.control': 'Ctrl gauche', 'right.control': 'Ctrl droite',
  'left.alt': 'Alt gauche', 'right.alt': 'Alt droite', 'left.win': 'Win gauche', 'right.win': 'Win droite',
  space: 'Espace', tab: 'Tab', enter: 'Entrée', escape: 'Échap', backspace: 'Retour arrière', slash: '/',
  'grave.accent': '`', minus: '-', equal: '=', 'left.bracket': '[', 'right.bracket': ']', backslash: '\\',
  semicolon: ';', apostrophe: '\'', comma: ',', period: '.', up: '↑', down: '↓', left: '←', right: '→',
  insert: 'Inser', delete: 'Suppr', home: 'Début', end: 'Fin', 'page.up': 'Page ↑', 'page.down': 'Page ↓',
  'caps.lock': 'Verr. maj', 'scroll.lock': 'Arrêt défil', 'print.screen': 'Impr. écran', pause: 'Pause', menu: 'Menu',
  'num.lock': 'Verr. num', unknown: 'Non assignée',
};
const MOUSE_LABELS: Record<string, string> = { left: 'Clic gauche', right: 'Clic droit', middle: 'Clic molette' };

export function keyLabel(code: string): string {
  if (code.startsWith('key.mouse.')) {
    const b = code.slice('key.mouse.'.length);
    return MOUSE_LABELS[b] ?? `Bouton souris ${b}`;
  }
  const name = code.replace(/^key\.keyboard\./, '');
  if (KEY_LABELS[name]) return KEY_LABELS[name]!;
  if (name.startsWith('keypad.')) return `Pavé num. ${name.slice(7)}`;
  return name.length === 1 || /^f\d+$/.test(name) ? name.toUpperCase() : name;
}

const CODE_TO_KEY: Record<string, string> = {
  Space: 'space', Tab: 'tab', Enter: 'enter', Escape: 'escape', Backspace: 'backspace', Slash: 'slash',
  Backquote: 'grave.accent', Minus: 'minus', Equal: 'equal', BracketLeft: 'left.bracket', BracketRight: 'right.bracket',
  Backslash: 'backslash', Semicolon: 'semicolon', Quote: 'apostrophe', Comma: 'comma', Period: 'period',
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Insert: 'insert', Delete: 'delete',
  Home: 'home', End: 'end', PageUp: 'page.up', PageDown: 'page.down', CapsLock: 'caps.lock', ScrollLock: 'scroll.lock',
  PrintScreen: 'print.screen', Pause: 'pause', ContextMenu: 'menu', NumLock: 'num.lock',
  ShiftLeft: 'left.shift', ShiftRight: 'right.shift', ControlLeft: 'left.control', ControlRight: 'right.control',
  AltLeft: 'left.alt', AltRight: 'right.alt', MetaLeft: 'left.win', MetaRight: 'right.win',
  NumpadAdd: 'keypad.add', NumpadSubtract: 'keypad.subtract', NumpadMultiply: 'keypad.multiply',
  NumpadDivide: 'keypad.divide', NumpadDecimal: 'keypad.decimal', NumpadEnter: 'keypad.enter', NumpadEqual: 'keypad.equal',
};

/** Convertit un événement clavier en nom de touche Minecraft (`key.keyboard.*`), ou null. */
export function keyFromEvent(e: KeyboardEvent): string | null {
  const c = e.code;
  let name: string | undefined = CODE_TO_KEY[c];
  if (!name) {
    let m: RegExpExecArray | null;
    if ((m = /^Key([A-Z])$/.exec(c))) name = m[1]!.toLowerCase();
    else if ((m = /^Digit(\d)$/.exec(c))) name = m[1]!;
    else if ((m = /^F(\d{1,2})$/.exec(c))) name = `f${m[1]}`;
    else if ((m = /^Numpad(\d)$/.exec(c))) name = `keypad.${m[1]}`;
  }
  return name ? `key.keyboard.${name}` : null;
}

/** Convertit un bouton de souris (MouseEvent.button) en nom Minecraft. */
export function mouseFromButton(b: number): string {
  return ['key.mouse.left', 'key.mouse.middle', 'key.mouse.right'][b] ?? `key.mouse.${b + 1}`;
}
// Remarque : MouseEvent.button vaut 0 = gauche, 1 = molette, 2 = droit, 3/4 = boutons latéraux.

// ─── Outils ──────────────────────────────────────────────────

export const OPTION_BY_KEY: Map<string, Opt> = new Map(OPTIONS.map(o => [o.key, o]));
export const KEY_BY_OPTION: Map<string, KeyDef> = new Map(KEYS.map(k => [keyOptionName(k.id), k]));

/** Options connues du catalogue (y compris les touches) : tout le reste est « supplémentaire ». */
export function isKnownKey(key: string): boolean {
  return OPTION_BY_KEY.has(key) || KEY_BY_OPTION.has(key);
}

/** Options du fichier que le launcher ne reprend jamais (gérées par le jeu lui-même). */
export const IGNORED_KEYS = new Set(['version', 'startedCleanly', 'incompatibleResourcePacks']);
