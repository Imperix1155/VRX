import { z } from 'zod'
import { FRIEND_NOTE_MAX_LENGTH } from '@shared/accountNotes'
import type { AccountNoteService } from '../services/accountNotes'
import { handle } from './handle'
import { account, platformId } from './schemas'

const target = { ...account, friendId: platformId }
const saveRequest = z.strictObject({
  ...target,
  note: z.string().refine((note) => note.trimEnd().length <= FRIEND_NOTE_MAX_LENGTH)
})
const syncRequest = z.strictObject({
  ...target,
  mode: z.enum(['check', 'save', 'keep-mine', 'use-account'])
})

export function registerNotesHandlers(notes: AccountNoteService): void {
  handle('get-friend-note', z.strictObject(target), (friend) => notes.read(friend))
  handle('set-friend-note', saveRequest, ({ note, ...friend }) => notes.save(friend, note))
  handle('sync-friend-note', syncRequest, (request) => notes.sync(request))
}
