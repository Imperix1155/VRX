import { useSyncExternalStore } from 'react'
import type { Platform } from '@shared/types'

const MAX_NOTE_LENGTH = 500

/**
 * Longer than main saves. Only a note taken from an account before VRX kept to
 * the cap can be: the field never grows past it.
 */
export function isOverNoteLimit(text: string): boolean {
  return text.trimEnd().length > MAX_NOTE_LENGTH
}

/** A note the user can edit, as the signed-in account sees it. */
export interface EditableNote {
  /** Unique to the note and its account; carries the account epoch. */
  key: string
  /** Whose sign-out ends it. Null for a linked person's note: either one's. */
  platform: Platform | null
  /** False shows the saved copy and takes no text. */
  isWritable: boolean
  /** The saved copy as it is now. */
  saved: () => string
  /** Save the text and update the saved copy. False, or a rejection, when it was not saved. */
  save: (text: string) => Promise<boolean>
}

/** Text that is not saved yet. A note without one shows its saved copy. */
interface Edit {
  platform: Platform | null
  text: string
  /** The last save failed: only Retry sends it again. */
  failed: boolean
  /** The save running now, and the text to save after it. */
  saving: { next: string | null } | null
}

// Outlives the drawer: closing it, or opening another friend, must not lose a
// save that is running or failed, or start a second one beside it. In memory
// only, and gone when the account signs out.
const edits = new Map<string, Edit>()
const epochs: Record<Platform, number> = { vrchat: 0, chilloutvr: 0 }
const listeners = new Set<() => void>()
let stopWatching: (() => void) | undefined

function notify(): void {
  listeners.forEach((listener) => listener())
}

function put(key: string, edit: Edit | null): void {
  if (edit === null) edits.delete(key)
  else edits.set(key, edit)
  notify()
}

function subscribe(listener: () => void): () => void {
  // Once, and never undone by a closing drawer: a sign-out while nothing is
  // open still has to drop the old account's text.
  stopWatching ??= window.vrx?.onIdentityBoundary?.(({ platform }) => {
    epochs[platform] += 1
    for (const [key, edit] of edits) {
      if (edit.platform === null || edit.platform === platform) edits.delete(key)
    }
    notify()
  })
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Changes whenever the platform's account does. Null: whenever either one does. */
export function useAccountEpoch(platform: Platform | null): number {
  const read = (): number =>
    platform === null ? epochs.vrchat + epochs.chilloutvr : epochs[platform]
  return useSyncExternalStore(subscribe, read, read)
}

/** Which of these notes hold text that is not saved yet; asks again on every call. */
export function useUnsavedNotes(keys: readonly string[]): () => string[] {
  const unsaved = (): string[] => keys.filter((key) => edits.has(key))
  const read = (): string => unsaved().join()
  useSyncExternalStore(subscribe, read, read)
  return unsaved
}

/** Trailing spaces are never saved, so they are not a change. */
function sameNote(left: string, right: string): boolean {
  return left.trimEnd() === right.trimEnd()
}

function type(note: EditableNote, typed: string): void {
  const edit = edits.get(note.key)
  const shown = edit?.text ?? note.saved()
  // Never longer than the cap, or than a note already over it: deleting from
  // one of those must not cut its end.
  const text = typed.slice(0, Math.max(MAX_NOTE_LENGTH, shown.length))
  put(note.key, {
    platform: note.platform,
    text,
    failed: edit?.failed === true && !sameNote(text, note.saved()),
    saving: edit?.saving ?? null
  })
}

function submit(note: EditableNote, retry: boolean): void {
  const edit = edits.get(note.key)
  if (edit === undefined || (edit.failed && !retry) || isOverNoteLimit(edit.text)) return
  // Queued even when it matches the saved copy, which the running save replaces.
  if (edit.saving !== null) edit.saving.next = edit.text
  else if (sameNote(edit.text, note.saved())) put(note.key, null)
  else void write(note, edit, edit.text)
}

/** The note's only writer: one save, then another for what was submitted meanwhile. */
async function write(note: EditableNote, edit: Edit, text: string): Promise<void> {
  const saving: Edit['saving'] = { next: null }
  put(note.key, { ...edit, saving })
  const saved = await note.save(text).catch(() => false)
  const now = edits.get(note.key)
  // Signed out meanwhile: the text is gone, and so is anything queued.
  if (now?.saving !== saving) return
  const submitted = saving.next ?? text
  if (saved && !sameNote(submitted, text)) return write(note, now, submitted)
  const unsaved = !sameNote(now.text, saved ? text : note.saved())
  // Typed since, if only a space: the field has the focus, so it keeps its text.
  const typing = now.text !== submitted
  const failed = unsaved && (now.failed || !saved)
  put(note.key, unsaved || typing ? { ...now, failed, saving: null } : null)
}

export interface NoteEditor {
  value: string
  isWritable: boolean
  setValue: (text: string) => void
  /** Save what was typed, unless the last save failed. */
  onBlur: () => void
  /** Save what was typed after a save failed. */
  retry: () => void
  /** The last save failed and its text is still not saved. */
  saveFailed: boolean
  /** Some text is not saved yet, or a save is running. */
  isEditing: boolean
}

/** The editor behind every note field. Null while there is no note to edit. */
export function useNoteEditor(note: EditableNote | null): NoteEditor {
  const read = (): Edit | undefined => (note === null ? undefined : edits.get(note.key))
  const edit = useSyncExternalStore(subscribe, read, read)
  const saved = note?.saved() ?? ''
  const unsaved = edit !== undefined && !sameNote(edit.text, saved)
  return {
    value: edit?.text ?? saved,
    isWritable: note?.isWritable === true,
    setValue: (text) => note?.isWritable && type(note, text),
    onBlur: () => note?.isWritable && submit(note, false),
    retry: () => note?.isWritable && submit(note, true),
    saveFailed: unsaved && edit.failed,
    isEditing: unsaved || (edit !== undefined && edit.saving !== null)
  }
}

/** Test-only: a fresh page. */
export function resetNoteEditsForTests(): void {
  stopWatching?.()
  stopWatching = undefined
  edits.clear()
  epochs.vrchat = 0
  epochs.chilloutvr = 0
  notify()
}
