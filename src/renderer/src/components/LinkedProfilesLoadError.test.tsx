// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import type { LinkedProfile } from '@shared/linkedProfiles'
import '../i18n'
import { useLinkedProfiles } from '../queries/linkedProfiles'
import { emptyClient, render } from '../test-utils/render'
import { stubBridge } from '../test-utils/stubBridge'
import LinkedProfilesLoadError from './LinkedProfilesLoadError'

function Line(): React.JSX.Element | null {
  return <LinkedProfilesLoadError query={useLinkedProfiles()} />
}
afterEach(cleanup)

it('keeps keyboard focus on Retry while it reads, and when that fails again', async () => {
  const reads: PromiseWithResolvers<LinkedProfile[]>[] = []
  window.vrx = stubBridge({
    getLinkedProfiles: () => {
      reads.push(Promise.withResolvers())
      return reads.at(-1)!.promise
    }
  })
  render(<Line />, emptyClient())
  expect(screen.queryByRole('alert')).toBeNull()
  const fail = (index: number): Promise<void> =>
    act(async () => reads[index]!.reject(new Error('refused')))
  await fail(0)
  const retry = await screen.findByRole('button', { name: 'Retry linked profiles' })
  retry.focus()
  fireEvent.click(retry)
  await waitFor(() => expect(retry.getAttribute('aria-disabled')).toBe('true'))
  // A disabled button would drop focus to the page.
  expect(retry.hasAttribute('disabled')).toBe(false)
  fireEvent.click(retry)
  expect(reads).toHaveLength(2)
  await fail(1)
  await waitFor(() => expect(retry.getAttribute('aria-disabled')).toBeNull())
  expect(document.activeElement).toBe(retry)

  fireEvent.click(retry)
  await act(async () => reads[2]!.resolve([]))
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
})
