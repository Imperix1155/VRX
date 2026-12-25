// @vitest-environment jsdom
import { StrictMode } from 'react'
import { act, cleanup, renderHook, waitFor, type RenderHookResult } from '@testing-library/react'
import { onlineManager, type QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcInvoke } from '@shared/ipc'
import type { AccountSaveResult, Platform } from '@shared/types'
import { newClient, setAuth, clientWrapper } from '../test-utils/render'
import { stubBridge } from '../test-utils/stubBridge'
import { useFriendNote, type FriendNote } from './useFriendNote'
import { useLiveFriendEvents } from './useLiveFriendEvents'
import { isOverNoteLimit, resetNoteEditsForTests } from './useNoteEditor'

type SaveRequest = IpcInvoke['set-friend-note']['req']
type Drawer = RenderHookResult<FriendNote, { friendId: string }>

const FAILED: AccountSaveResult = { ok: false, reason: 'invalid' }
const ME = { platform: 'vrchat', accountId: 'vrchat-me' } as const

let client: QueryClient
/** Main's copies, by friend. */
let notes: Record<string, string>
/** Every save sent, in order; `answer` settles one. */
let saves: (SaveRequest & { settle: (result: AccountSaveResult | Promise<never>) => void })[]
let boundaries: Set<(event: { platform: Platform }) => void>
const getFriendNote = vi.fn<(req: { friendId: string }) => Promise<string | null>>()

beforeEach(() => {
  client = newClient()
  notes = { usr_a: 'Saved A', usr_b: 'Saved B' }
  saves = []
  boundaries = new Set()
  getFriendNote.mockReset()
  getFriendNote.mockImplementation(({ friendId }) => Promise.resolve(notes[friendId] ?? ''))
  resetNoteEditsForTests()
  window.vrx = stubBridge({
    getFriendNote,
    setFriendNote: (request: SaveRequest) =>
      new Promise<AccountSaveResult>((settle) => saves.push({ ...request, settle })),
    onIdentityBoundary: (listener: (event: { platform: Platform }) => void) => {
      boundaries.add(listener)
      return () => boundaries.delete(listener)
    }
  })
})
afterEach(cleanup)

/** Opens a friend's details and waits for the note. */
async function open(friendId = 'usr_a'): Promise<Drawer> {
  const drawer = renderHook(({ friendId }) => useFriendNote('vrchat', friendId), {
    initialProps: { friendId },
    wrapper: clientWrapper(client)
  })
  await waitFor(() => expect(drawer.result.current.isWritable).toBe(true))
  return drawer
}
const type = (drawer: Drawer, text: string): void => act(() => drawer.result.current.setValue(text))
const blur = (drawer: Drawer): void => act(() => drawer.result.current.onBlur())
const retry = (drawer: Drawer): void => act(() => drawer.result.current.retry())
/** Types a note and leaves the field. */
function write(drawer: Drawer, text: string): void {
  type(drawer, text)
  blur(drawer)
}
const answer = (
  index: number,
  result: AccountSaveResult | Promise<never> = { ok: true }
): Promise<void> => act(async () => saves[index]!.settle(result))
const sent = (): string[] => saves.map(({ note }) => note)

describe('useFriendNote', () => {
  it('loads the note of the signed-in account and saves an edit once, on blur', async () => {
    const drawer = await open()
    expect(getFriendNote).toHaveBeenCalledExactlyOnceWith({ ...ME, friendId: 'usr_a' })
    expect(drawer.result.current).toMatchObject({
      value: 'Saved A',
      saved: 'Saved A',
      target: { ...ME, friendId: 'usr_a' }
    })
    blur(drawer)
    write(drawer, 'Saved A ')
    expect(saves).toEqual([])

    write(drawer, 'Edited')
    blur(drawer)
    expect(saves).toEqual([
      { ...ME, friendId: 'usr_a', note: 'Edited', settle: expect.any(Function) }
    ])
    expect(drawer.result.current).toMatchObject({ value: 'Edited', isEditing: true })
    await answer(0)
    expect(drawer.result.current).toMatchObject({ value: 'Edited', isEditing: false })
    expect(drawer.result.current.saved).toBe('Edited')
  })

  it('sends one save under StrictMode, also while the browser reports offline', async () => {
    onlineManager.setOnline(false)
    try {
      const Provided = clientWrapper(client)
      const drawer = renderHook(() => useFriendNote('vrchat', 'usr_a'), {
        wrapper: ({ children }) => (
          <StrictMode>
            <Provided>{children}</Provided>
          </StrictMode>
        )
      })
      await waitFor(() => expect(drawer.result.current.value).toBe('Saved A'))
      write(drawer, 'Edited')
      expect(sent()).toEqual(['Edited'])
    } finally {
      onlineManager.setOnline(true)
    }
  })

  it.each([
    ['no friend', '', 'authenticated'],
    ['no account', 'usr_a', 'unauthenticated']
  ] as const)('reads nothing and takes no text with %s', async (_case, friendId, state) => {
    setAuth(client, 'vrchat', state)
    const drawer = renderHook(() => useFriendNote('vrchat', friendId), {
      wrapper: clientWrapper(client)
    })
    write(drawer, 'Nowhere to go')
    await act(async () => undefined)
    expect(drawer.result.current).toMatchObject({
      value: '',
      isWritable: false,
      loadFailed: false,
      target: null
    })
    expect(getFriendNote).not.toHaveBeenCalled()
    expect(saves).toEqual([])
  })

  it.each([
    ['cannot be read', () => Promise.reject(new Error('locked'))],
    ['is of an account main no longer has', () => Promise.resolve(null)]
  ])('takes no text while the note %s, and offers Retry', async (_case, fail) => {
    getFriendNote.mockImplementationOnce(fail)
    const drawer = renderHook(() => useFriendNote('vrchat', 'usr_a'), {
      wrapper: clientWrapper(client)
    })
    write(drawer, 'Before it loaded')
    await waitFor(() => expect(drawer.result.current.loadFailed).toBe(true))
    write(drawer, 'After it failed')
    expect(drawer.result.current).toMatchObject({ value: '', isWritable: false, target: null })
    expect(saves).toEqual([])

    act(() => drawer.result.current.retryLoad())
    await waitFor(() => expect(drawer.result.current.value).toBe('Saved A'))
    expect(drawer.result.current).toMatchObject({ isWritable: true, loadFailed: false })
  })
})

describe('the note editor', () => {
  it('caps new text, but never cuts a longer note from an older build', async () => {
    const drawer = await open()
    type(drawer, 'a'.repeat(501))
    expect(drawer.result.current.value).toHaveLength(500)

    const long = `${'a'.repeat(660)} tail that matters`
    notes.usr_long = long
    const longer = await open('usr_long')
    write(longer, long.slice(1))
    expect(longer.result.current.value).toBe(long.slice(1))
    expect(isOverNoteLimit(longer.result.current.value)).toBe(true)
    // Main would refuse it, so it waits, also for the next time the drawer opens.
    expect(saves).toEqual([])
    expect(longer.result.current.saveFailed).toBe(false)
    longer.unmount()

    const again = await open('usr_long')
    expect(again.result.current.value).toBe(long.slice(1))
    write(again, long.slice(-500))
    expect(sent()).toEqual([long.slice(-500)])
  })

  it.each([
    ['refuses it', (): AccountSaveResult => FAILED],
    ['cannot be reached', () => Promise.reject(new Error('closed'))]
  ])('keeps the text when main %s, until Retry sends it', async (_case, result) => {
    const drawer = await open()
    write(drawer, 'First try')
    await answer(0, result())
    expect(drawer.result.current).toMatchObject({ value: 'First try', saveFailed: true })

    write(drawer, 'Newest text')
    expect(sent()).toEqual(['First try'])
    retry(drawer)
    expect(sent()).toEqual(['First try', 'Newest text'])
    await answer(1)
    expect(drawer.result.current).toMatchObject({
      value: 'Newest text',
      saved: 'Newest text',
      saveFailed: false,
      isEditing: false
    })
  })

  it('has nothing left to retry once the text is typed back', async () => {
    const drawer = await open()
    write(drawer, 'Refused')
    await answer(0, FAILED)
    type(drawer, 'Saved A')
    expect(drawer.result.current.saveFailed).toBe(false)
    retry(drawer)
    expect(sent()).toEqual(['Refused'])
  })

  it('sends only the newest text submitted during a save, even the one before it', async () => {
    const drawer = await open()
    write(drawer, 'First')
    write(drawer, 'Second')
    write(drawer, 'Saved A')
    expect(sent()).toEqual(['First'])
    await answer(0)
    expect(sent()).toEqual(['First', 'Saved A'])
    await answer(1)
    blur(drawer)
    expect(sent()).toEqual(['First', 'Saved A'])
    expect(drawer.result.current).toMatchObject({ value: 'Saved A', isEditing: false })
  })

  it('leaves text still being typed when a save lands', async () => {
    const drawer = await open()
    write(drawer, 'First')
    type(drawer, 'First and more')
    await answer(0)
    expect(drawer.result.current).toMatchObject({ value: 'First and more', isEditing: true })
    expect(sent()).toEqual(['First'])
    blur(drawer)
    expect(sent()).toEqual(['First', 'First and more'])

    // A space alone is no edit, but it stays while the field has the focus.
    type(drawer, 'First and more ')
    await answer(1)
    expect(drawer.result.current).toMatchObject({ value: 'First and more ', isEditing: false })
    blur(drawer)
    expect(drawer.result.current.value).toBe('First and more')
    expect(sent()).toHaveLength(2)
  })

  it('sends nothing on its own after a failure', async () => {
    const drawer = await open()
    write(drawer, 'First')
    write(drawer, 'Second')
    await answer(0, FAILED)
    expect(drawer.result.current).toMatchObject({ value: 'Second', saveFailed: true })
    expect(sent()).toEqual(['First'])

    // Only Retry may send, so leaving the field while one runs adds nothing.
    retry(drawer)
    write(drawer, 'Third')
    await answer(1)
    expect(sent()).toEqual(['First', 'Second'])
    expect(drawer.result.current).toMatchObject({ value: 'Third', saveFailed: true })

    // A Retry pressed while another runs waits for it.
    retry(drawer)
    type(drawer, 'Fourth')
    retry(drawer)
    expect(sent()).toEqual(['First', 'Second', 'Third'])
    await answer(2)
    expect(sent()).toEqual(['First', 'Second', 'Third', 'Fourth'])
    await answer(3)
    expect(drawer.result.current).toMatchObject({ value: 'Fourth', saveFailed: false })
  })

  it('keeps every friend’s text and failure apart', async () => {
    const drawer = await open()
    write(drawer, 'Refused A')
    drawer.rerender({ friendId: 'usr_b' })
    await waitFor(() => expect(drawer.result.current.value).toBe('Saved B'))
    type(drawer, 'Typing B')
    await answer(0, FAILED)
    expect(drawer.result.current).toMatchObject({ value: 'Typing B', saveFailed: false })

    drawer.rerender({ friendId: 'usr_a' })
    expect(drawer.result.current).toMatchObject({ value: 'Refused A', saveFailed: true })
    retry(drawer)
    write(drawer, 'Newer A')
    retry(drawer)
    drawer.rerender({ friendId: 'usr_b' })
    await answer(1)
    expect(saves[2]).toMatchObject({ friendId: 'usr_a', note: 'Newer A' })
    await answer(2)
    expect(drawer.result.current).toMatchObject({ value: 'Typing B', saved: 'Saved B' })
    drawer.rerender({ friendId: 'usr_a' })
    expect(drawer.result.current).toMatchObject({ value: 'Newer A', saved: 'Newer A' })
  })

  it('keeps a running and a failed save when the drawer closes and opens again', async () => {
    const first = await open()
    write(first, 'Closed at once')
    first.unmount()

    const second = await open()
    expect(second.result.current).toMatchObject({ value: 'Closed at once', isEditing: true })
    blur(second)
    expect(sent()).toEqual(['Closed at once'])
    second.unmount()
    await answer(0, FAILED)

    const third = await open()
    expect(third.result.current).toMatchObject({ value: 'Closed at once', saveFailed: true })
    retry(third)
    third.unmount()
    await answer(1)
    expect((await open()).result.current).toMatchObject({
      value: 'Closed at once',
      saved: 'Closed at once',
      isEditing: false
    })
  })
})

describe('a note at an account change', () => {
  /** What the app does when the account goes: main says so, then auth is read again. */
  function changeAccount(accountId: string): void {
    act(() => {
      boundaries.forEach((listener) => listener({ platform: 'vrchat' }))
      setAuth(client, 'vrchat', 'authenticated', accountId)
    })
  }

  it('drops unsaved text, and what waits behind a running save', async () => {
    renderHook(() => useLiveFriendEvents(), { wrapper: clientWrapper(client) })
    const drawer = await open()
    write(drawer, 'Sent for the first account')
    write(drawer, 'Waiting for the first account')
    notes = { usr_a: 'The second account’s own' }
    changeAccount('someone-else')

    await waitFor(() => expect(drawer.result.current.value).toBe('The second account’s own'))
    await answer(0)
    expect(sent()).toEqual(['Sent for the first account'])
    expect(drawer.result.current).toMatchObject({ isEditing: false, saveFailed: false })
    expect(client.getQueryCache().findAll({ queryKey: ['friend-note'] })).toHaveLength(1)

    write(drawer, 'Typed on the second account')
    expect(saves[1]).toMatchObject({ accountId: 'someone-else', friendId: 'usr_a' })
  })

  it('drops them while no drawer is open, and only for that platform', async () => {
    const drawer = await open()
    write(drawer, 'Refused')
    await answer(0, FAILED)
    drawer.unmount()

    act(() => boundaries.forEach((listener) => listener({ platform: 'chilloutvr' })))
    const again = await open()
    expect(again.result.current).toMatchObject({ value: 'Refused', saveFailed: true })
    again.unmount()

    act(() => boundaries.forEach((listener) => listener({ platform: 'vrchat' })))
    expect((await open()).result.current).toMatchObject({ value: 'Saved A', saveFailed: false })
  })
})
