import type { LeasedAdapter } from './IPlatformAdapter'
import { recordOf } from './replyFields'

/**
 * The private note the signed-in user keeps on a friend in their own VRChat or
 * ChilloutVR account. Each call follows something the user did (opened a
 * friend's details, saved an edit, made a choice) and goes out once.
 */
export interface AccountNoteAdapter extends LeasedAdapter {
  /**
   * The note on that person, `''` when there is none, or null when the reply
   * did not say (VRX then refuses to write, since it cannot tell what a write
   * would replace).
   */
  readAccountNote(userId: string, lease: AbortSignal): Promise<string | null>
  /** Replace the note on that person. `''` clears it. */
  writeAccountNote(userId: string, note: string, lease: AbortSignal): Promise<void>
}

/** The note in a `/users/{id}` reply about that person, as it was written. */
export function parseAccountNote(value: unknown, userId: string): string | null {
  const { note } = recordOf(value, userId)
  if (note === null) return ''
  return typeof note === 'string' ? note : null
}
