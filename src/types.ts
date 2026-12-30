// ============================================================
//  XoeLauncher — types.ts
// ============================================================

export interface Account {
  id:           string;
  username:     string;
  type:         'microsoft' | 'offline';
  // Les jetons de connexion ne sont JAMAIS côté interface : ils restent dans le
  // backend Rust (chiffrés sur disque). On ne manipule ici que l'identifiant du compte.
  expiresAt?:   number;
  skinUrl?:     string;
  capeUrl?:     string;
  skinVariant?: 'classic' | 'slim';
}

export type PostLaunchBehavior = 'close' | 'background' | 'keep_open';

/** Réglages appliqués par défaut aux NOUVELLES instances (Paramètres → Options par défaut). */
export interface InstanceDefaults {
  ramMinMB:  number;
  ramMaxMB:  number;
  /** Options d'options.txt définies explicitement (clé → valeur telle qu'écrite dans le fichier, sans guillemets). */
  options:   Record<string, string>;
  /** Lignes d'options.txt hors catalogue (ex. touches de mods), valeur brute. */
  extraOptions: Record<string, string>;
  /** Version de données (ligne `version:`) à écrire dans options.txt. */
  optionsDataVersion?: number;
  /** Éléments du dossier config copiés dans les nouvelles instances avec mod loader (chemins relatifs à config/). */
  moddedConfigPaths: string[];
  /** Copie le hotbar.nbt gardé par le launcher (`.xoelauncher/defaults/hotbar.nbt`) dans chaque nouvelle instance. */
  copyHotbar?: boolean;
  /** Instance dont provient le hotbar.nbt enregistré. */
  hotbarSourceId?: string;
  hotbarSourceName?: string;
  /** Date de la capture (secondes Unix). */
  hotbarCapturedAt?: number;
}

export interface AppSettings {
  uiScale:                number;
  launchMode:              'loading' | 'instant';
  refreshAccountsOnLaunch: boolean;
  accounts:                Account[];
  selectedAccountId:       string | null;
  instancesViewMode:       'list' | 'grid';
  instancesImageStyle:     'classic' | 'modern';
  postLaunchBehavior:      PostLaunchBehavior;
  instanceDefaults:        InstanceDefaults;
  consoleAutoSwitch:       boolean;
  /** Dernière actualité affichée sur l'Accueil : activée ou non + filtres (mêmes que l'onglet Actualités). */
  homeBackground:          { enabled: boolean; opacity: number; reach: number };   // fond d'écran de l'Accueil (opacité et étendue en %)
  homeNews:                { enabled: boolean; games: ('java' | 'bedrock')[]; kinds: string[]; version: string };   // passe sur l'onglet Console quand une instance est lancée
}

export interface DeviceCodeResponse {
  device_code:      string;
  user_code:        string;
  verification_uri: string;
  expires_in:       number;
  interval:         number;
}

// Rust AccountInfo → mapped to Account on the TS side
export interface RustAccountInfo {
  id:           string;
  username:     string;
  expires_at:   number;
  skin_url?:    string;
  cape_url?:    string;
  skin_variant?: string;
}

export type PollResult =
  | { status: 'pending'  }
  | { status: 'expired'  }
  | { status: 'error';    error:   string           }
  | { status: 'complete'; account: RustAccountInfo  };

export interface SkinEntry {
  filename: string;
  path:     string;
  name:     string;
}

export interface DefaultSkin {
  name:     string;   // "Steve", "Alex", …
  variant:  'wide' | 'slim';
  url:      string;   // clé logique « default:wide/steve » (voir defaultSkins.ts)
}

// ─── Instances ──────────────────────────────────────────────

export type ModLoader = 'vanilla' | 'fabric' | 'forge' | 'quilt' | 'neoforge';

export interface Instance {
  id:                string;
  name:              string;
  minecraftVersion:  string;
  modLoader:         ModLoader;
  modLoaderVersion?: string;
  icon?:             string;                    // nom de fichier dans .xoelauncher/instances/
  iconPosition?:     { x: number; y: number };   // % — point focal de l'image (défaut 50/50)
  pixelated?:        boolean;                    // défaut true — image-rendering: pixelated
  favorite:          boolean;
  lastPlayed?:       string;   // ISO 8601, absent si jamais lancée
  createdAt:         string;   // ISO 8601
  gameDir?:          string;   // dossier de jeu (mods, saves, resourcepacks…)
  ramMB?:            number;   // legacy — RAM unique fixée à la création (repli si ramMaxMB absent)
  ramMinMB?:         number;   // RAM minimum (onglet JVM)
  ramMaxMB?:         number;   // RAM maximum (onglet JVM) — remplace ramMB
  jvmArgs?:          string[]; // arguments JVM personnalisés ajoutés par l'utilisateur
  playTimeMinutes?:  number;   // temps de jeu cumulé sur cette instance
  launchCount?:      number;   // nombre de fois où l'instance a été lancée
  notes?:            string;   // notes libres de l'utilisateur (sous-onglet Aperçu)
}

/** Arguments JVM de base, toujours appliqués (affichés en lecture seule dans l'onglet JVM). */
export const DEFAULT_JVM_ARGS: string[] = [
  '-XX:+UnlockExperimentalVMOptions',
  '-XX:+UseG1GC',
  '-XX:G1NewSizePercent=20',
  '-XX:G1ReservePercent=20',
  '-XX:MaxGCPauseMillis=50',
  '-XX:G1HeapRegionSize=32M',
];

// ─── Contenu d'instance (mods / resourcepacks / shaderpacks) ─────────────────

export interface ContentItem {
  filename:     string;
  name:         string;
  icon_base64?: string;
}

export type ContentKind = 'mods' | 'resourcepacks' | 'shaderpacks';
