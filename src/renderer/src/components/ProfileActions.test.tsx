// @vitest-environment jsdom
/**
 * Unfriend, Block and Unblock at the foot of a full profile (owner,
 * 2026-11-01): nothing is read before the press, every change needs a modal
 * confirmation that starts on Cancel, one press sends one change for one
 * person, and both platforms get the same buttons in the same order.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { QueryClient } from '@tanstack/react-query'
import type { BlockedResult } from '@shared/community'
import type { PersonActionResult } from '@shared/personActions'
import type { Friend, Platform } from '@shared/types'
import { cvrFriend, vrcFriend } from '@shared/__testutils__/friends'
import { translate as msg } from '../i18n/translate'
import { friendsQueryKey } from '../queries/friends'
import ProfileActions from './ProfileActions'
import { newClient, render } from '../test-utils/render'
import { stubBridge } from '../test-utils/stubBridge'

const IDS: Record<Platform, string> = {
  vrchat: 'usr_5a3c1e2d-0000-4000-8000-000000000001',
  chilloutvr: '5a3c1e2d-0000-4000-8000-000000000002'
}
const NAMES: Record<Platform, string> = { vrchat: 'VRChat', chilloutvr: 'ChilloutVR' }

let friends: Friend[]
let accountChanged: (change: { platform: Platform }) => void
const bridge = {
  getBlocked: vi.fn<() => Promise<BlockedResult>>(),
  personAction: vi.fn<() => Promise<PersonActionResult>>(),
  onIdentityBoundary: vi.fn((heard: typeof accountChanged) => {
    accountChanged = heard
    return () => undefined
  }),
  onFriendEvent: vi.fn(() => () => undefined)
}

function renderActions(platform: Platform = 'vrchat'): QueryClient {
  const client = newClient()
  client.setQueryData(friendsQueryKey(platform), friends)
  render(<ProfileActions platform={platform} userId={IDS[platform]} name="Lumen" />, client)
  return client
}

async function openOptions(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: msg('profile.actions.show') }))
  await screen.findByRole('button', { name: msg('personActions.block') })
}

/** Presses an action and says yes in its dialog. Returns the button that said it. */
function confirmAction(action: 'unfriend' | 'block' | 'unblock'): HTMLElement {
  const name = msg(`personActions.${action}`)
  fireEvent.click(screen.getByRole('button', { name }))
  const confirm = within(screen.getByRole('alertdialog')).getByRole('button', { name })
  fireEvent.click(confirm)
  return confirm
}

function actionButtons(): string[] {
  return Array.from(document.querySelectorAll('[data-person-action]')).map(
    (button) => button.getAttribute('data-person-action') ?? ''
  )
}

beforeEach(() => {
  friends = [
    vrcFriend({ platformUserId: IDS.vrchat }),
    cvrFriend({ platformUserId: IDS.chilloutvr })
  ]
  bridge.getBlocked.mockResolvedValue({ ok: true, blocked: false })
  bridge.personAction.mockResolvedValue({ ok: true })
  window.vrx = stubBridge(bridge)
})

afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

describe('ProfileActions', () => {
  it.each(['vrchat', 'chilloutvr'] as const)(
    'reads nothing until pressed, then offers the same actions on %s',
    async (platform) => {
      renderActions(platform)
      expect(bridge.getBlocked).not.toHaveBeenCalled()
      await openOptions()
      expect(bridge.getBlocked).toHaveBeenCalledExactlyOnceWith({ platform, userId: IDS[platform] })
      expect(actionButtons()).toEqual(['unfriend', 'block'])
      expect(
        screen.getByText(msg('profile.actions.hint', { platform: NAMES[platform] }))
      ).toBeTruthy()
    }
  )

  it('names and offers only blocking for someone who is not a friend', async () => {
    friends = []
    bridge.getBlocked.mockResolvedValue({ ok: true, blocked: true })
    renderActions()
    expect(screen.queryByRole('button', { name: msg('profile.actions.show') })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: msg('profile.actions.showBlock') }))
    await screen.findByRole('button', { name: msg('personActions.unblock') })
    expect(actionButtons()).toEqual(['unblock'])
    expect(screen.getByRole('button', { name: msg('profile.actions.hideBlock') })).toBeTruthy()
  })

  it('offers both Block and Unblock when the platform does not say', async () => {
    bridge.getBlocked.mockResolvedValue({ ok: true, blocked: null })
    renderActions('chilloutvr')
    await openOptions()
    expect(actionButtons()).toEqual(['unfriend', 'block', 'unblock'])
    expect(screen.getByText(msg('profile.actions.unknownBlock'))).toBeTruthy()
  })

  it('follows the friends list while it is open', async () => {
    friends = []
    const client = renderActions()
    fireEvent.click(screen.getByRole('button', { name: msg('profile.actions.showBlock') }))
    await waitFor(() => expect(actionButtons()).toEqual(['block']))
    act(
      () =>
        void client.setQueryData(friendsQueryKey('vrchat'), [
          vrcFriend({ platformUserId: IDS.vrchat })
        ])
    )
    await waitFor(() => expect(actionButtons()).toEqual(['unfriend', 'block']))
    expect(screen.getByRole('button', { name: msg('profile.actions.hide') })).toBeTruthy()
  })

  it('brings the options into view when they open and when the buttons arrive', async () => {
    const scroll = vi.fn()
    const original = HTMLElement.prototype.scrollIntoView
    HTMLElement.prototype.scrollIntoView = scroll
    try {
      renderActions()
      expect(scroll).not.toHaveBeenCalled()
      await openOptions()
      expect(scroll).toHaveBeenCalledTimes(2)
      expect(scroll).toHaveBeenLastCalledWith(expect.objectContaining({ block: 'nearest' }))
    } finally {
      HTMLElement.prototype.scrollIntoView = original
    }
  })

  it('confirms in a modal that starts on Cancel and sends nothing when cancelled', async () => {
    renderActions()
    await openOptions()
    fireEvent.click(screen.getByRole('button', { name: msg('personActions.unfriend') }))

    const dialog = screen.getByRole('alertdialog', {
      name: msg('personActions.confirm.title.unfriend', { name: 'Lumen' })
    })
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(document.activeElement).toBe(
      within(dialog).getByRole('button', { name: msg('common.cancel') })
    )
    expect(within(dialog).getByText('VRChat')).toBeTruthy()

    fireEvent.click(within(dialog).getByRole('button', { name: msg('common.cancel') }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(bridge.personAction).not.toHaveBeenCalled()
  })

  it('sends one change for one person and then shows the new state', async () => {
    renderActions('chilloutvr')
    await openOptions()
    confirmAction('block')

    await screen.findByText(msg('personActions.done.block', { platform: 'ChilloutVR' }))
    expect(bridge.personAction).toHaveBeenCalledExactlyOnceWith({
      platform: 'chilloutvr',
      userId: IDS.chilloutvr,
      action: 'block'
    })
    expect(screen.queryByRole('alertdialog')).toBeNull()
    await waitFor(() => expect(actionButtons()).toEqual(['unfriend', 'unblock']))
    // The answer replaced the saved one; no second read.
    expect(bridge.getBlocked).toHaveBeenCalledTimes(1)
  })

  it('takes Unfriend away at once, before the list has followed', async () => {
    const client = renderActions('chilloutvr')
    await openOptions()
    confirmAction('unfriend')
    await screen.findByText(msg('personActions.done.unfriend', { platform: 'ChilloutVR' }))
    expect(actionButtons()).toEqual(['block'])

    // Then the button that opens the options has nobody left to unfriend.
    act(() => void client.setQueryData(friendsQueryKey('chilloutvr'), []))
    await screen.findByRole('button', { name: msg('profile.actions.hideBlock') })
    expect(actionButtons()).toEqual(['block'])
    expect(
      screen.getByText(msg('personActions.done.unfriend', { platform: 'ChilloutVR' }))
    ).toBeTruthy()
  })

  it('offers Unfriend again when the list still has them after the options were closed', async () => {
    renderActions('chilloutvr')
    await openOptions()
    confirmAction('unfriend')
    await screen.findByText(msg('personActions.done.unfriend', { platform: 'ChilloutVR' }))
    fireEvent.click(screen.getByRole('button', { name: msg('profile.actions.hide') }))
    await openOptions()
    expect(actionButtons()).toEqual(['unfriend', 'block'])
  })

  it('keeps the dialog open with the reason when the platform refuses', async () => {
    bridge.personAction.mockResolvedValueOnce({ ok: false, reason: 'not-connected' })
    renderActions('chilloutvr')
    await openOptions()
    confirmAction('unfriend')
    expect(
      await screen.findByText(msg('personActions.error.not-connected', { platform: 'ChilloutVR' }))
    ).toBeTruthy()
    expect(screen.getByRole('alertdialog')).toBeTruthy()
    expect(actionButtons()).toEqual(['unfriend', 'block'])
  })

  it('keeps focus on the pressed button while it sends and after a refusal', async () => {
    const { promise, resolve: answer } = Promise.withResolvers<PersonActionResult>()
    bridge.personAction.mockReturnValueOnce(promise)
    renderActions()
    await openOptions()
    fireEvent.click(screen.getByRole('button', { name: msg('personActions.block') }))
    const dialog = screen.getByRole('alertdialog')
    const confirm = within(dialog).getByRole('button', { name: msg('personActions.block') })
    const cancel = within(dialog).getByRole('button', { name: msg('common.cancel') })
    confirm.focus()
    fireEvent.click(confirm)

    // aria-disabled, not disabled: Chromium drops focus from a disabled
    // button to the page behind the dialog; jsdom doesn't.
    await screen.findByRole('button', { name: msg('common.sending') })
    expect(confirm.hasAttribute('disabled')).toBe(false)
    expect(confirm.getAttribute('aria-disabled')).toBe('true')
    expect(cancel.hasAttribute('disabled')).toBe(false)
    expect(cancel.getAttribute('aria-disabled')).toBe('true')
    expect(document.activeElement).toBe(confirm)
    // Another press, such as a double-click's second, lands on the button and
    // not on the panel under it, which would take focus. jsdom doesn't
    // hit-test, so check that the dimmed buttons keep pointer events.
    for (const button of [confirm, cancel]) {
      expect(button.className).not.toContain('pointer-events-none')
    }
    // Presses while it sends do nothing.
    fireEvent.click(cancel)
    fireEvent.click(confirm)
    expect(screen.getByRole('alertdialog')).toBe(dialog)
    expect(bridge.personAction).toHaveBeenCalledTimes(1)

    answer({ ok: false, reason: 'unavailable' })
    await screen.findByRole('alert')
    expect(document.activeElement).toBe(confirm)
    expect(confirm.hasAttribute('aria-disabled')).toBe(false)
    expect(cancel.hasAttribute('aria-disabled')).toBe(false)
  })

  it('sends a change once when pressed again as its answer arrives, before the dialog closes', async () => {
    const { promise, resolve: answer } = Promise.withResolvers<PersonActionResult>()
    bridge.personAction.mockReturnValueOnce(promise)
    renderActions()
    await openOptions()
    const confirm = confirmAction('block')
    await screen.findByRole('button', { name: msg('common.sending') })

    await act(async () => {
      answer({ ok: true })
      // The answer is handled, but the dialog's closing render hasn't run.
      for (let tick = 0; tick < 50; tick++) await Promise.resolve()
      expect(confirm.isConnected).toBe(true)
      fireEvent.click(confirm)
    })

    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(bridge.personAction).toHaveBeenCalledTimes(1)
  })

  it('leaves a newer question open when the answer to one lands that an account change closed', async () => {
    const { promise, resolve: answer } = Promise.withResolvers<PersonActionResult>()
    bridge.personAction.mockReturnValueOnce(promise)
    renderActions()
    await openOptions()
    confirmAction('block')
    await screen.findByRole('button', { name: msg('common.sending') })

    act(() => accountChanged({ platform: 'vrchat' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: msg('personActions.unfriend') }))
    const dialog = screen.getByRole('alertdialog', {
      name: msg('personActions.confirm.title.unfriend', { name: 'Lumen' })
    })

    act(() => answer({ ok: true }))
    // The answer has landed: the buttons behind the dialog follow it.
    await waitFor(() => expect(actionButtons()).toEqual(['unfriend', 'unblock']))
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))

    expect(screen.getByRole('alertdialog')).toBe(dialog)
    expect(screen.queryByText(msg('personActions.done.block', { platform: 'VRChat' }))).toBeNull()
    expect(bridge.personAction).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['unavailable', msg('personActions.error.unavailable', { platform: 'VRChat' })],
    ['rate-limited', msg('common.slowDown', { platform: 'VRChat' })]
  ] as const)('says why the check failed (%s) and offers Retry', async (reason, text) => {
    bridge.getBlocked.mockResolvedValueOnce({ ok: false, reason })
    renderActions()
    fireEvent.click(screen.getByRole('button', { name: msg('profile.actions.show') }))
    expect(await screen.findByText(text)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: msg('common.retry') }))
    await screen.findByRole('button', { name: msg('personActions.block') })
    expect(bridge.getBlocked).toHaveBeenCalledTimes(2)
  })

  it('offers Accounts, not Retry, when the check asks to sign in again', async () => {
    bridge.getBlocked.mockResolvedValueOnce({ ok: false, reason: 'not-authenticated' })
    renderActions()
    fireEvent.click(screen.getByRole('button', { name: msg('profile.actions.show') }))
    expect(
      await screen.findByText(msg('personActions.error.not-authenticated', { platform: 'VRChat' }))
    ).toBeTruthy()
    expect(screen.queryByRole('button', { name: msg('common.retry') })).toBeNull()
    expect(screen.getByRole('button', { name: msg('common.goToAccounts') })).toBeTruthy()
    expect(bridge.getBlocked).toHaveBeenCalledTimes(1)
  })

  it('asks again the next time the options open after a failed check', async () => {
    bridge.getBlocked.mockResolvedValueOnce({ ok: false, reason: 'not-authenticated' })
    renderActions()
    fireEvent.click(screen.getByRole('button', { name: msg('profile.actions.show') }))
    await screen.findByRole('button', { name: msg('common.goToAccounts') })
    fireEvent.click(screen.getByRole('button', { name: msg('profile.actions.hide') }))
    await openOptions()
    expect(bridge.getBlocked).toHaveBeenCalledTimes(2)
    expect(actionButtons()).toEqual(['unfriend', 'block'])
  })

  it('reuses a clear answer when the options open again', async () => {
    renderActions()
    await openOptions()
    fireEvent.click(screen.getByRole('button', { name: msg('profile.actions.hide') }))
    await openOptions()
    expect(bridge.getBlocked).toHaveBeenCalledTimes(1)
  })

  it('keeps the new state when an older check answers after the change', async () => {
    const client = renderActions('chilloutvr')
    await openOptions()
    const { promise, resolve: answer } = Promise.withResolvers<BlockedResult>()
    bridge.getBlocked.mockReturnValueOnce(promise)
    void client.refetchQueries({ queryKey: ['blocked', 'chilloutvr'] })
    await waitFor(() => expect(bridge.getBlocked).toHaveBeenCalledTimes(2))

    confirmAction('block')
    await screen.findByText(msg('personActions.done.block', { platform: 'ChilloutVR' }))
    answer({ ok: true, blocked: false })
    await waitFor(() => expect(client.isFetching()).toBe(0))
    expect(actionButtons()).toEqual(['unfriend', 'unblock'])
  })
})
