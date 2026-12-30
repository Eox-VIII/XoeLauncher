// ============================================================
//  XoeLauncher — auth.ts
//  Rafraîchissement des tokens de compte Microsoft/Minecraft
// ============================================================
import { invoke } from '@tauri-apps/api/core';
import { appState, upsertAccount } from './state';
import { saveConfig } from './config';
import type { Account, RustAccountInfo } from './types';

function rustInfoToAccount(r: RustAccountInfo, keepId?: string): Account {
  return {
    id: keepId ?? r.id,
    username:     r.username,
    type:         'microsoft',
    expiresAt:    r.expires_at,
    skinUrl:      r.skin_url,
    capeUrl:      r.cape_url,
    skinVariant:  r.skin_variant as 'classic' | 'slim' | undefined,
  };
}

/**
 * Rafraîchit un compte Microsoft via son refresh_token.
 * Retourne le compte mis à jour, ou null en cas d'échec
 * (refresh_token expiré/révoqué — l'utilisateur devra se reconnecter).
 */
export async function refreshAccount(account: Account): Promise<Account | null> {
  if (account.type !== 'microsoft') return account;

  try {
    const info: RustAccountInfo = await invoke('refresh_account', {
      accountId: account.id,
    });
    // On garde le même id pour ne pas casser la sélection / les références
    const updated = rustInfoToAccount(info, account.id);
    upsertAccount(updated);
    return updated;
  } catch (err) {
    console.warn(`Échec du refresh pour ${account.username} :`, err);
    return null;
  }
}

/**
 * Rafraîchit tous les comptes Microsoft enregistrés.
 * Appelé au démarrage du launcher.
 */
export async function refreshAllAccounts(): Promise<void> {
  const accounts = appState.accounts.filter(a => a.type === 'microsoft');
  if (accounts.length === 0) return;

  await Promise.all(accounts.map(a => refreshAccount(a)));
  await saveConfig();
}

/**
 * Rafraîchit uniquement le compte actuellement sélectionné.
 * Retourne true si le refresh a réussi (ou n'était pas nécessaire).
 */
export async function refreshSelectedAccount(): Promise<boolean> {
  const id = appState.selectedAccountId;
  if (!id) return true;

  const account = appState.accounts.find(a => a.id === id);
  if (!account || account.type !== 'microsoft') return true;

  const result = await refreshAccount(account);
  await saveConfig();
  return result !== null;
}
