import { useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { AccountNoteSyncMode } from '@shared/accountNotes'
import {
  accountNoteQuery,
  isAccountNoteCheckDue,
  syncAccountNote,
  type AccountNoteView
} from '../queries/friendNote'
import { useSettingsStore } from '../stores/settings'
import type { FriendNote } from './useFriendNote'

/** A drawer that stays open this long checks the account copy. Flicking
 *  through friends never sends a read. */
const ACCOUNT_NOTE_CHECK_DWELL_MS = 700

const IDLE: AccountNoteView = { kind: 'idle' }

export interface AccountNoteSync {
  view: AccountNoteView
  saveNow: () => void
  keepMine: () => void
  useAccountCopy: () => void
  retry: () => void
}

/**
 * Keeps one friend's note in step with the copy on the signed-in account.
 * Checks after the drawer has been open a moment, takes the account copy on
 * its own only when VRX's copy did not change, and otherwise leaves the
 * choice to the user. Saves after an edit go through `saveNoteToAccount`.
 */
export function useAccountNote(note: FriendNote, isShown: boolean): AccountNoteSync {
  const client = useQueryClient()
  const isOn = useSettingsStore((s) => s.settings.saveNotesToAccounts)
  const { saved, isEditing } = note
  const target = isOn && isShown ? note.target : null
  const { data } = useQuery(accountNoteQuery(target))
  const view = data?.view ?? IDLE

  useEffect(() => {
    if (target === null) return
    const timer = setTimeout(() => {
      if (isAccountNoteCheckDue(client, target)) void syncAccountNote(client, target, 'check')
    }, ACCOUNT_NOTE_CHECK_DWELL_MS)
    return () => clearTimeout(timer)
  }, [client, target])

  // Only the account copy changed: take it, unless the user is typing or VRX's
  // copy changed since main compared them (then the save that follows decides).
  useEffect(() => {
    if (target === null || isEditing || view.kind !== 'account-changed') return
    if (view.localNote.trimEnd() === saved.trimEnd()) {
      void syncAccountNote(client, target, 'use-account')
    }
  }, [client, target, isEditing, saved, view])

  const run = (mode: AccountNoteSyncMode) => (): void => {
    if (target !== null) void syncAccountNote(client, target, mode)
  }
  return {
    view,
    saveNow: run('save'),
    keepMine: run('keep-mine'),
    useAccountCopy: run('use-account'),
    retry: run(view.kind === 'failed' ? view.mode : 'check')
  }
}
