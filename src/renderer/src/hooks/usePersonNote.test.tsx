// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import type { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LinkChange, LinkedProfile, LinkResult } from '@shared/linkedProfiles'
import { PLATFORMS, type Platform } from '@shared/types'
import { linkedProfilesKey, useLinkedProfileEvents } from '../queries/linkedProfiles'
import { linkedPerson } from '../test-utils/friendFixture'
import { clientWrapper, emptyClient } from '../test-utils/render'
import { stubBridge } from '../test-utils/stubBridge'
import type { NoteField } from './useFriendNote'
import { resetNoteEditsForTests } from './useNoteEditor'
import { usePersonNote } from './usePersonNote'

// The editor itself: useFriendNote.test.tsx.

const person = linkedPerson(null, null, { sharedNote: 'Saved' })
let client: QueryClient
const read = vi.fn<() => Promise<LinkedProfile[]>>()
const change = vi.fn<(change: LinkChange) => Promise<LinkResult>>()
let boundaries: Set<(event: { platform: Platform }) => void>

beforeEach(() => {
  resetNoteEditsForTests()
  client = emptyClient()
  boundaries = new Set()
  read.mockReset().mockResolvedValue([person])
  change.mockReset().mockResolvedValue({ ok: false, reason: 'failed' })
  window.vrx = stubBridge({
    getLinkedProfiles: read,
    changeLinkedProfile: change,
    onIdentityBoundary: (listener: (event: { platform: Platform }) => void) => {
      boundaries.add(listener)
      return () => boundaries.delete(listener)
    }
  })
})
afterEach(cleanup)

function open(): { current: NoteField } {
  return renderHook(
    () => {
      useLinkedProfileEvents()
      return usePersonNote('pair')
    },
    { wrapper: clientWrapper(client) }
  ).result
}
/** Types a note and leaves the field. */
function write(note: { current: NoteField }, text: string): void {
  act(() => note.current.setValue(text))
  act(() => note.current.onBlur())
}

describe('usePersonNote', () => {
  it('saves an edit as a change to that person, and again on Retry when that failed', async () => {
    const note = open()
    await waitFor(() => expect(note.current.value).toBe('Saved'))
    write(note, 'Edited')
    await waitFor(() => expect(note.current.saveFailed).toBe(true))

    const people = [{ ...person, sharedNote: 'Edited' }]
    change.mockResolvedValue({ ok: true, people })
    act(() => note.current.retry())
    await waitFor(() => expect(note.current.isEditing).toBe(false))
    expect(note.current).toMatchObject({ value: 'Edited', saveFailed: false })
    const save = { kind: 'update', personId: 'pair', patch: { sharedNote: 'Edited' } }
    expect(change.mock.calls).toEqual([[save], [save]])
    expect(client.getQueryData(linkedProfilesKey)).toEqual(people)
  })

  it('keeps the text being typed when something else about them changes', async () => {
    const note = open()
    await waitFor(() => expect(note.current.value).toBe('Saved'))
    act(() => note.current.setValue('Being typed'))
    act(() => void client.setQueryData(linkedProfilesKey, [{ ...person, customName: 'Renamed' }]))
    expect(note.current.value).toBe('Being typed')
  })

  it.each(['Not loaded yet', 'Shown already'])(
    'takes no text while the note cannot be read, until Retry reads it: %s',
    async (when) => {
      if (when === 'Shown already') client.setQueryData(linkedProfilesKey, [person])
      read.mockRejectedValueOnce(new Error('refused'))
      const note = open()
      act(() => void client.invalidateQueries())
      await waitFor(() => expect(note.current.loadFailed).toBe(true))
      expect(note.current.isWritable).toBe(false)
      act(() => note.current.setValue('Over what is not known'))
      expect(note.current.value).toBe(when === 'Shown already' ? 'Saved' : '')

      act(() => note.current.retryLoad())
      await waitFor(() => expect(note.current.isWritable).toBe(true))
      expect(note.current).toMatchObject({ value: 'Saved', loadFailed: false })
    }
  )

  it.each(PLATFORMS)('drops unsaved text when the %s account changes', async (platform) => {
    const note = open()
    await waitFor(() => expect(note.current.value).toBe('Saved'))
    write(note, 'Refused')
    await waitFor(() => expect(note.current.saveFailed).toBe(true))
    act(() => boundaries.forEach((listener) => listener({ platform })))
    await waitFor(() => expect(note.current.value).toBe('Saved'))
    expect(note.current).toMatchObject({ saveFailed: false, isEditing: false })
  })
})
