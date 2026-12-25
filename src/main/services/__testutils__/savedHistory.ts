import type { Platform } from '@shared/types'
import { HistoryDatabase, type HistoryAccess } from '../historyDatabase'

export interface SavedHistory extends HistoryAccess {
  /** Whose rows are read and saved. A platform without one is signed out. */
  accounts: Partial<Record<Platform, string>>
  isSaving: boolean
}

/** Saved history as one list uses it, for the accounts a test signs in. */
export function savedHistory(database = new HistoryDatabase({ path: null })): SavedHistory {
  const saved: SavedHistory = {
    database,
    accounts: { vrchat: 'vrchat:usr_me', chilloutvr: 'chilloutvr:me-1' },
    isSaving: true,
    readKey: (platform) => saved.accounts[platform] ?? null,
    saveKey: (platform) => (saved.isSaving ? saved.readKey(platform) : null)
  }
  return saved
}
