// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { JoinableFriend } from '@shared/joinability'
import { DEFAULT_SETTINGS } from '@shared/settings'
import type { Friend, InstanceInfo } from '@shared/types'
import '../i18n'
import { invalidatePending } from '../hooks/useJoinInstance'
import { useSettingsStore } from '../stores/settings'
import { render } from '../test-utils/render'
import { stubBridge } from '../test-utils/stubBridge'
import LinkedDestinationChooser from './LinkedDestinationChooser'

const instance: InstanceInfo = {
  worldId: 'world',
  instanceId: 'one',
  worldName: 'World One',
  thumbnailUrl: null,
  type: 'public',
  openness: 'public',
  isGroup: false,
  groupName: null,
  groupId: null,
  groupImageUrl: null,
  region: null,
  userCount: null
}
const vrc: JoinableFriend = {
  platform: 'vrchat',
  platformUserId: 'usr_amy',
  displayName: 'Amy',
  avatarUrl: null,
  presence: { state: 'in-game' },
  status: 'online',
  statusDescription: null,
  trustRank: null,
  instance
}
const cvr: JoinableFriend = {
  ...vrc,
  platform: 'chilloutvr',
  platformUserId: 'cvr_amy',
  presence: { state: 'in-game' },
  status: null,
  statusDescription: null,
  trustRank: null,
  instance: { ...instance, instanceId: 'two', worldName: 'World Two' }
}

const joinInstance = vi.fn(() => new Promise<never>(() => undefined))
const joins = (): HTMLButtonElement[] => screen.queryAllByRole('button', { name: /^Join on/ })
const chooser = (accounts: Friend[], onClose = vi.fn()): React.JSX.Element => (
  <LinkedDestinationChooser accounts={accounts} onClose={onClose} />
)

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (): void {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (): void {
    this.removeAttribute('open')
  }
  joinInstance.mockClear()
  window.vrx = stubBridge({ joinInstance })
  useSettingsStore.setState({
    settings: { ...DEFAULT_SETTINGS, confirmJoin: false },
    unsaved: null
  })
})
afterEach(() => {
  cleanup()
  invalidatePending()
})

it('offers each place that can be joined, and closes before it joins the chosen one', () => {
  const onClose = vi.fn(() => expect(joinInstance).not.toHaveBeenCalled())
  render(chooser([cvr, vrc], onClose))
  expect(joins().map((button) => button.textContent)).toEqual([
    'Join on VRChat',
    'Join on ChilloutVR'
  ])
  expect(screen.getByText('World One')).toBeTruthy()
  fireEvent.click(joins()[1]!)
  expect(onClose).toHaveBeenCalledOnce()
  expect(joinInstance).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      platform: 'chilloutvr',
      friendId: 'cvr_amy',
      expectedTarget: { worldId: 'world', instanceId: 'two' }
    })
  )
  // A Join is running: no other can start.
  expect(joins().every((button) => button.disabled)).toBe(true)
})

it('says so when there is nowhere to go', () => {
  render(chooser([{ ...vrc, presence: { state: 'offline' }, instance: null }]))
  expect(joins()).toEqual([])
  expect(screen.getByRole('dialog').textContent).toContain('No joinable locations')
})

it('says why the buttons are off when joining is turned off in Settings', () => {
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, allowJoinInstances: false } })
  render(chooser([vrc]))
  expect(screen.getByText('Joining is disabled in Settings')).toBeTruthy()
  expect(joins()[0]!.disabled).toBe(true)
})

it.each([
  ['hides', { ...vrc, status: 'dnd' }],
  ['moves', { ...vrc, instance: { ...instance, instanceId: 'three' } }],
  ['is no friend any more', null]
] as [string, Friend | null][])(
  'a place whose friend %s stays in view, turned off; the other still works',
  (_, now) => {
    const view = render(chooser([vrc, cvr]))
    view.rerender(chooser(now === null ? [cvr] : [now, cvr]))
    expect(joins().map((button) => button.disabled)).toEqual([true, false])
    expect(screen.getAllByText('Activity changed. Review the current location.')).toHaveLength(1)
    expect(screen.getByText('World One')).toBeTruthy()
  }
)

it('closes once the person has no accounts left, or an account changes', () => {
  let accountChanges!: () => void
  window.vrx = stubBridge({
    onIdentityBoundary: (run: () => void) => {
      accountChanges = run
      return () => undefined
    }
  })
  const onClose = vi.fn()
  const view = render(chooser([vrc], onClose))
  act(() => accountChanges())
  expect(onClose).toHaveBeenCalledOnce()
  view.rerender(chooser([], onClose))
  expect(onClose).toHaveBeenCalledTimes(2)
})
