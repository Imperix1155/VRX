/**
 * The signed-in account's note about a friend: VRX's own copy, and what is
 * known about the one on the account itself. Both go when the account does.
 */
import { skipToken, type QueryClient, type UseQueryOptions } from '@tanstack/react-query'
import type { AccountNoteSyncMode, AccountNoteSyncResult } from '@shared/accountNotes'
import type { AccountRef } from '@shared/types'
import { useSettingsStore } from '../stores/settings'

/** A friend, and the account whose note about them it is. */
export type NoteTarget = AccountRef & { friendId: string }

type NoteKey = readonly [string, ...unknown[]]

function noteKey(name: string, target: NoteTarget | null): NoteKey {
  return [name, target?.platform, target?.accountId, target?.friendId]
}

/** VRX's own copy. Null when main says the account is not signed in. */
export function friendNoteQuery(
  target: NoteTarget | null
): UseQueryOptions<string | null, Error, string | null, NoteKey> {
  return {
    queryKey: noteKey('friend-note', target),
    queryFn: target === null ? skipToken : () => window.vrx.getFriendNote(target),
    staleTime: Infinity,
    retry: false,
    // Local IPC: never pause while the browser reports offline.
    networkMode: 'always'
  }
}

/** Show a copy main already saved, unless the account and its notes are gone. */
export function showFriendNote(client: QueryClient, target: NoteTarget, note: string): void {
  client.setQueryData<string | null, NoteKey>(noteKey('friend-note', target), (shown) =>
    typeof shown === 'string' ? note : shown
  )
}

export type AccountNoteView =
  | { kind: 'idle' }
  | { kind: 'working'; mode: AccountNoteSyncMode }
  | { kind: 'saved' }
  | { kind: 'local-only' }
  | { kind: 'too-long' }
  | { kind: 'account-too-long' }
  | { kind: 'account-changed'; accountNote: string; localNote: string }
  | { kind: 'conflict'; accountNote: string }
  | { kind: 'failed'; mode: AccountNoteSyncMode; slowDown: boolean }

interface AccountNote {
  view: AccountNoteView
  /** On the clock of `performance.now()`. */
  at: number
}

/** Kept beside the note, so a call that outlives its drawer still shows when
 *  the drawer opens again. Only `syncAccountNote` changes it. */
export function accountNoteQuery(
  target: NoteTarget | null
): UseQueryOptions<AccountNote, Error, AccountNote, NoteKey> {
  return { queryKey: noteKey('account-note', target), queryFn: skipToken }
}

/** A check older than this runs again when the drawer reopens. */
const CHECK_FRESH_MS = 5 * 60_000

export function isAccountNoteCheckDue(client: QueryClient, target: NoteTarget): boolean {
  const known = client.getQueryData<AccountNote>(noteKey('account-note', target))
  if (known === undefined) return true
  return known.view.kind !== 'working' && performance.now() - known.at >= CHECK_FRESH_MS
}

/** One call to main about the copy on the account. */
export async function syncAccountNote(
  client: QueryClient,
  target: NoteTarget,
  mode: AccountNoteSyncMode
): Promise<void> {
  const show = (view: AccountNoteView): void => {
    const known: AccountNote = { view, at: performance.now() }
    client.setQueryData(noteKey('account-note', target), known)
  }
  show({ kind: 'working', mode })
  const result = await window.vrx
    .syncFriendNote({ ...target, mode })
    .catch((): AccountNoteSyncResult => ({ ok: false, reason: 'unavailable' }))
  if (result.ok && mode === 'use-account') showFriendNote(client, target, result.note)
  show(viewOf(result, mode))
}

function viewOf(result: AccountNoteSyncResult, mode: AccountNoteSyncMode): AccountNoteView {
  if (!result.ok) {
    // Nothing to say about someone who is no longer a friend, or after an
    // account change; the drawer moves on.
    return result.reason === 'not-friend' || result.reason === 'stale'
      ? { kind: 'idle' }
      : { kind: 'failed', mode, slowDown: result.reason === 'rate-limited' }
  }
  switch (result.state) {
    case 'off':
      return { kind: 'idle' }
    case 'account-changed':
      return { kind: result.state, accountNote: result.accountNote, localNote: result.note }
    case 'conflict':
      return { kind: result.state, accountNote: result.accountNote }
    default:
      return { kind: result.state }
  }
}

/** Every edit VRX saved goes to the account too, also one saved as its drawer
 *  closes or moves to another friend. */
export function saveNoteToAccount(client: QueryClient, target: NoteTarget): void {
  if (useSettingsStore.getState().settings.saveNotesToAccounts) {
    void syncAccountNote(client, target, 'save')
  }
}
