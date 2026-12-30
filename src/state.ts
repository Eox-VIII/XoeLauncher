// ============================================================
//  XoeLauncher — state.ts
//  État global de l'application
// ============================================================
import type { AppSettings, Account } from './types';

export const DEFAULT_SETTINGS: AppSettings = {
  uiScale:                2,
  launchMode:             'loading',
  refreshAccountsOnLaunch: true,
  accounts:               [],
  selectedAccountId:      null,
  instancesViewMode:      'grid',
  instancesImageStyle:    'modern',
  postLaunchBehavior:     'keep_open',
  consoleAutoSwitch:      false,
  homeBackground:         { enabled: false, opacity: 25, reach: 70 },
  homeNews:               { enabled: true, games: [], kinds: [], version: '' },
  instanceDefaults:       { ramMinMB: 512, ramMaxMB: 4096, options: {}, extraOptions: {}, moddedConfigPaths: [] },
};

export let appState: AppSettings = structuredClone(DEFAULT_SETTINGS);

export function setState(partial: Partial<AppSettings>): void {
  appState = { ...appState, ...partial };
}

export function getSelectedAccount(): Account | null {
  if (!appState.selectedAccountId) return null;
  return appState.accounts.find(a => a.id === appState.selectedAccountId) ?? null;
}

export function upsertAccount(account: Account): void {
  const idx = appState.accounts.findIndex(a => a.id === account.id);
  if (idx >= 0) appState.accounts[idx] = account;
  else          appState.accounts.push(account);
}

export function removeAccount(id: string): void {
  appState.accounts = appState.accounts.filter(a => a.id !== id);
  if (appState.selectedAccountId === id) {
    appState.selectedAccountId = appState.accounts[0]?.id ?? null;
  }
}
