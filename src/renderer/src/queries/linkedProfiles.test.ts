// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LinkedProfile, LinkResult } from '@shared/linkedProfiles'
import { linkedPerson } from '../test-utils/friendFixture'
import { clientWrapper, emptyClient } from '../test-utils/render'
import { stubBridge } from '../test-utils/stubBridge'
import {
  changeLinkedProfile,
  linkedProfilesKey,
  useLinkedProfileEvents,
  useLinkedProfiles
} from './linkedProfiles'

const [first, second] = ['First', 'Second'].map((defaultName) => [
  linkedPerson(null, null, { defaultName })
]) as [LinkedProfile[], LinkedProfile[]]
const unlink = { kind: 'unlink', personId: 'pair' } as const
/** Main's reads, in order; each waits to be answered. */
let reads: PromiseWithResolvers<LinkedProfile[]>[]
let changed: () => void
let boundary: () => void
const answer = (index: number, people: LinkedProfile[]): Promise<void> =>
  act(async () => reads[index]!.resolve(people))

beforeEach(() => {
  reads = []
  window.vrx = stubBridge({
    getLinkedProfiles: () => {
      reads.push(Promise.withResolvers())
      return reads.at(-1)!.promise
    },
    onLinkedProfilesChanged: (listener: () => void) => {
      changed = listener
      return vi.fn()
    },
    onIdentityBoundary: (listener: () => void) => {
      boundary = listener
      return vi.fn()
    }
  })
})
afterEach(cleanup)

describe('changing a linked person', () => {
  it('takes everyone linked from the answer', async () => {
    const change = vi.fn(async (): Promise<LinkResult> => ({ ok: true, people: second }))
    window.vrx = stubBridge({ changeLinkedProfile: change })
    const client = emptyClient()
    client.setQueryData(linkedProfilesKey, first)
    expect(await changeLinkedProfile(client, unlink)).toEqual({ ok: true, people: second })
    expect(change).toHaveBeenCalledExactlyOnceWith(unlink)
    expect(client.getQueryData(linkedProfilesKey)).toEqual(second)
  })

  it('leaves them as they were when nothing changed, and does not try again', async () => {
    const change = vi.fn(async (): Promise<LinkResult> => ({ ok: false, reason: 'failed' }))
    window.vrx = stubBridge({ changeLinkedProfile: change })
    const client = emptyClient()
    client.setQueryData(linkedProfilesKey, first)
    expect(await changeLinkedProfile(client, unlink)).toEqual({ ok: false, reason: 'failed' })
    expect(change).toHaveBeenCalledOnce()
    expect(client.getQueryData(linkedProfilesKey)).toBe(first)
  })
})

describe('who is linked', () => {
  const open = (): { current: LinkedProfile[] | undefined } =>
    renderHook(
      () => {
        useLinkedProfileEvents()
        return useLinkedProfiles().data
      },
      { wrapper: clientWrapper(emptyClient()) }
    ).result

  it('starts over when main says it changed', async () => {
    const shown = open()
    act(() => changed())
    await waitFor(() => expect(reads).toHaveLength(2))
    // The answer from before the change comes too late.
    await answer(0, first)
    expect(shown.current).toBeUndefined()
    await answer(1, second)
    await waitFor(() => expect(shown.current).toEqual(second))
  })

  it('shows nobody after an account change until main answers for the new one', async () => {
    const shown = open()
    await answer(0, first)
    await waitFor(() => expect(shown.current).toEqual(first))
    act(() => boundary())
    await waitFor(() => expect(shown.current).toBeUndefined())
    await answer(1, second)
    await waitFor(() => expect(shown.current).toEqual(second))
  })
})
