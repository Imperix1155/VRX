// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { Friend } from '@shared/types'
import '../i18n'
import { friendsQueryKey } from '../queries/friends'
import { linkedProfilesKey } from '../queries/linkedProfiles'
import { useFriendsStore, type PlatformFilter } from '../stores/friends'
import { useUiStore } from '../stores/ui'
import { fullFriend, linkedPerson, withPresence } from '../test-utils/friendFixture'
import { newClient, render } from '../test-utils/render'
import TopBar from './TopBar'

const vrc = fullFriend('VRC', 'vrchat')
const cvr = fullFriend('CVR', 'chilloutvr')

beforeEach(() => {
  useUiStore.setState({ activeTab: 'friends' })
  // The search field of the Friends page does not change the count.
  useFriendsStore.setState({ platformFilter: 'all', search: 'nobody' })
})
afterEach(cleanup)

/** The count it shows while these two are one linked person. */
function count(vrchat: Friend = vrc, chilloutvr: Friend = cvr): string | null {
  const client = newClient()
  client.setQueryData(friendsQueryKey('vrchat'), [vrchat])
  client.setQueryData(friendsQueryKey('chilloutvr'), [chilloutvr])
  client.setQueryData(linkedProfilesKey, [linkedPerson(vrc, cvr)])
  render(<TopBar />, client)
  return screen.getByTestId('topbar-status').lastChild!.textContent
}

it.each<PlatformFilter>(['all', 'vrchat', 'chilloutvr'])(
  'counts a linked person once on Friends (%s)',
  (platformFilter) => {
    useFriendsStore.setState({ platformFilter })
    expect(count()).toBe('1 friend')
  }
)

it('counts them only while one of their accounts is online', () => {
  expect(count(withPresence(vrc, 'offline'))).toBe('1 friend')
  cleanup()
  expect(count(withPresence(vrc, 'offline'), withPresence(cvr, 'offline'))).toBe('0 friends')
})

it('counts accounts on the Dashboard, as its cards do', () => {
  useUiStore.setState({ activeTab: 'dashboard' })
  expect(count()).toBe('2 friends')
})
