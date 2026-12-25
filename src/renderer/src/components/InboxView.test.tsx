// @vitest-environment jsdom
/**
 * Inbox page (owner, 2026-10-27): rows for both platforms, scoped by the
 * platform filter, with Hide acting in VRX only. Friend requests can be
 * accepted or declined (owner, 2026-11-01).
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { act, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import type { QueryClient } from '@tanstack/react-query'
import type { InboxItem, InboxSnapshot } from '@shared/inbox'
import type { IpcInvoke } from '@shared/ipc'
import type { PersonActionResult } from '@shared/personActions'
import { PLATFORMS, type Friend, type Platform } from '@shared/types'
import { vrcFriend } from '@shared/__testutils__/friends'
import { translate as msg } from '../i18n/translate'
import { useFriendsStore } from '../stores/friends'
import { useUiStore } from '../stores/ui'
import { friendsQueryKey } from '../queries/friends'
import { inboxKey } from '../queries/inbox'
import InboxView from './InboxView'
import { newClient, render } from '../test-utils/render'
import { stubBridge } from '../test-utils/stubBridge'

vi.mock('../hooks/useAvatar', () => ({ useAvatar: () => null }))

const NOW = Date.UTC(2026, 9, 27, 8, 0, 0)

const item = (overrides: Partial<InboxItem>): InboxItem => ({
  id: 'invite:not_1',
  platform: 'vrchat',
  kind: 'invite',
  senderId: 'usr_a',
  senderName: 'Alice',
  worldName: 'Pug Lounge',
  receivedAt: NOW - 5 * 60_000,
  ...overrides
})

let snapshot: InboxSnapshot
let bridge: {
  getInbox: ReturnType<typeof vi.fn>
  dismissInboxItem: ReturnType<typeof vi.fn>
  clearInbox: ReturnType<typeof vi.fn>
  personAction: ReturnType<
    typeof vi.fn<(request: IpcInvoke['person-action']['req']) => Promise<PersonActionResult>>
  >
}

function renderInbox(
  friends: Partial<Record<Platform, Friend[]>> = {},
  client = newClient()
): QueryClient {
  for (const platform of PLATFORMS) {
    client.setQueryData(friendsQueryKey(platform), friends[platform] ?? [])
  }
  render(<InboxView />, client)
  return client
}

const button = (key: string, name: string): HTMLElement =>
  screen.getByRole('button', { name: msg(key, { name }) })

/** The line under a row's words. */
const feedbackOf = (name: string): string | null | undefined =>
  screen.getByText(name).closest('li')!.querySelector('[data-inbox-feedback]')?.textContent

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  snapshot = {
    items: [
      item({}),
      item({
        id: 'friend-request:g-1',
        platform: 'chilloutvr',
        kind: 'friend-request',
        senderId: 'g-1',
        senderName: 'Bob',
        worldName: null,
        receivedAt: NOW - 30_000
      }),
      item({
        id: 'invite-request:r-1',
        platform: 'chilloutvr',
        kind: 'invite-request',
        senderId: 'g-2',
        senderName: null,
        worldName: null,
        receivedAt: NOW - 3 * 60 * 60_000
      })
    ]
  }
  bridge = {
    getInbox: vi.fn(async () => snapshot),
    dismissInboxItem: vi.fn(async () => undefined),
    clearInbox: vi.fn(async () => undefined),
    personAction: vi.fn(async ({ platform, userId }) => {
      snapshot = {
        items: snapshot.items.filter(
          (row) =>
            row.platform !== platform || row.kind !== 'friend-request' || row.senderId !== userId
        )
      }
      return { ok: true }
    })
  }
  window.vrx = stubBridge(bridge)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  useFriendsStore.setState({ platformFilter: 'all' })
  useUiStore.setState({ inboxSeenAt: { vrchat: 0, chilloutvr: 0 } })
})

describe('InboxView', () => {
  it('lists invites and friend requests from both platforms with words for each', async () => {
    renderInbox()
    const invites = await screen.findByRole('region', { name: msg('inbox.invitesHeading') })
    const requests = screen.getByRole('region', { name: msg('inbox.requestsHeading') })

    const inviteRows = within(invites).getAllByRole('listitem')
    expect(inviteRows).toHaveLength(2)
    expect(inviteRows[0]!.textContent).toContain('Alice')
    expect(inviteRows[0]!.textContent).toContain(msg('inbox.invite', { world: 'Pug Lounge' }))
    expect(inviteRows[0]!.textContent).toContain('5 minutes ago')
    expect(inviteRows[0]!.textContent).toContain('VRChat')
    // A missing name reads as "Someone", never a blank.
    expect(inviteRows[1]!.textContent).toContain(msg('inbox.someone'))
    expect(inviteRows[1]!.textContent).toContain(msg('inbox.inviteRequest'))
    expect(inviteRows[1]!.textContent).toContain('ChilloutVR')

    const requestRow = within(requests).getByRole('listitem')
    expect(requestRow.textContent).toContain('Bob')
    expect(requestRow.textContent).toContain(msg('inbox.friendRequest'))
    expect(requestRow.textContent).toContain(msg('inbox.justNow'))
    expect(screen.getByText(msg('inbox.count', { count: 3 }))).toBeTruthy()
  })

  it('follows the platform filter', async () => {
    useFriendsStore.setState({ platformFilter: 'vrchat' })
    renderInbox()
    await screen.findByText('Alice')
    expect(screen.queryByText('Bob')).toBeNull()
    expect(screen.queryByRole('region', { name: msg('inbox.requestsHeading') })).toBeNull()
  })

  it("shows a known friend's current name", async () => {
    renderInbox({ vrchat: [vrcFriend({ platformUserId: 'usr_a', displayName: 'Alice Now' })] })
    expect(await screen.findByText('Alice Now')).toBeTruthy()
    expect(screen.queryByText('Alice')).toBeNull()
  })

  it('hides a row in VRX only and keeps focus in the list', async () => {
    const client = renderInbox()
    const hide = await screen.findByRole('button', {
      name: msg('inbox.hideInviteAria', { name: 'Alice' })
    })
    hide.focus()
    fireEvent.click(hide)
    await waitFor(() =>
      expect(bridge.dismissInboxItem).toHaveBeenCalledWith({
        platform: 'vrchat',
        id: 'invite:not_1'
      })
    )
    // Main pushes the change; the next read no longer has the row.
    snapshot = { items: snapshot.items.slice(1) }
    await client.invalidateQueries({ queryKey: inboxKey })
    await waitFor(() => expect(screen.queryByText('Alice')).toBeNull())
    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      msg('inbox.hideInviteRequestAria', { name: msg('inbox.someone') })
    )
  })

  it('leaves focus where the user moved it while a row was on its way out', async () => {
    const { promise, resolve: hidden } = Promise.withResolvers<void>()
    bridge.dismissInboxItem.mockReturnValueOnce(promise)
    const client = renderInbox()
    const hide = await screen.findByRole('button', {
      name: msg('inbox.hideInviteAria', { name: 'Alice' })
    })
    hide.focus()
    fireEvent.click(hide)
    const help = screen.getByRole('button', { name: msg('inbox.help.label') })
    help.focus()
    await act(async () => hidden())
    snapshot = { items: snapshot.items.slice(1) }
    await client.invalidateQueries({ queryKey: inboxKey })
    await waitFor(() => expect(screen.queryByText('Alice')).toBeNull())
    expect(document.activeElement).toBe(help)
  })

  it('moves focus up from the last row, and to the help button from the only one', async () => {
    const client = renderInbox()
    await screen.findByText('Bob')
    const accept = button('personActions.aria.accept', 'Bob')
    accept.focus()
    fireEvent.click(accept)
    await waitFor(() =>
      expect(document.activeElement).toBe(
        button('inbox.hideInviteRequestAria', msg('inbox.someone'))
      )
    )

    snapshot = { items: snapshot.items.slice(0, 1) }
    await client.invalidateQueries({ queryKey: inboxKey })
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1))
    const hide = button('inbox.hideInviteAria', 'Alice')
    hide.focus()
    fireEvent.click(hide)
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: msg('inbox.help.label') })
      )
    )
  })

  it('keeps keyboard focus when a newer invite from the same person replaces a row', async () => {
    const client = renderInbox()
    const hide = await screen.findByRole('button', {
      name: msg('inbox.hideInviteAria', { name: 'Alice' })
    })
    hide.focus()
    // Main keeps one row per sender and kind: Alice's newer invite takes the
    // older one's place under a new id.
    snapshot = {
      items: [
        item({ id: 'invite:not_3', worldName: 'Moon Base', receivedAt: NOW - 60_000 }),
        ...snapshot.items.slice(1)
      ]
    }
    await client.invalidateQueries({ queryKey: inboxKey })
    await screen.findByText(/Moon Base/)
    expect(document.activeElement).toBe(hide)
    expect(hide.isConnected).toBe(true)
  })

  it('Hide all clears only the platforms on screen', async () => {
    useFriendsStore.setState({ platformFilter: 'chilloutvr' })
    renderInbox()
    fireEvent.click(await screen.findByRole('button', { name: msg('inbox.hideAll') }))
    await waitFor(() =>
      expect(bridge.clearInbox).toHaveBeenCalledWith({ platforms: ['chilloutvr'] })
    )
  })

  it('says so when hiding fails, and keeps the row', async () => {
    bridge.dismissInboxItem.mockRejectedValue(new Error('rate_limited'))
    renderInbox()
    fireEvent.click(
      await screen.findByRole('button', { name: msg('inbox.hideInviteAria', { name: 'Alice' }) })
    )
    expect((await screen.findByText(msg('inbox.hideFailed'))).getAttribute('role')).toBe('status')
    expect(screen.getByText('Alice')).toBeTruthy()

    // The next Hide that works takes the line away.
    bridge.dismissInboxItem.mockResolvedValue(undefined)
    fireEvent.click(button('inbox.hideInviteAria', 'Alice'))
    await waitFor(() => expect(screen.queryByText(msg('inbox.hideFailed'))).toBeNull())
  })

  it('marks what is on screen as seen, per platform', async () => {
    useFriendsStore.setState({ platformFilter: 'vrchat' })
    renderInbox()
    await screen.findByText('Alice')
    expect(useUiStore.getState().inboxSeenAt).toEqual({ vrchat: NOW - 5 * 60_000, chilloutvr: 0 })
  })

  it('shows the empty state and the help text on demand', async () => {
    snapshot = { items: [] }
    renderInbox()
    expect(await screen.findByText(msg('inbox.emptyHeading'))).toBeTruthy()
    // The hint wraps into even lines, never leaving one word alone.
    expect(screen.getByText(msg('inbox.emptyHint')).className).toContain('text-balance')
    expect(screen.queryByRole('button', { name: msg('inbox.hideAll') })).toBeNull()
    const help = screen.getByRole('button', { name: msg('inbox.help.label') })
    expect(help.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(help)
    expect(help.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText(msg('inbox.help.answer'))).toBeTruthy()
  })

  it('offers Accept and Decline on friend requests only, and sends one answer', async () => {
    const client = renderInbox()
    const requests = await screen.findByRole('region', { name: msg('inbox.requestsHeading') })
    const invites = screen.getByRole('region', { name: msg('inbox.invitesHeading') })
    expect(within(invites).queryByRole('button', { name: /accept/i })).toBeNull()

    fireEvent.click(
      within(requests).getByRole('button', {
        name: msg('personActions.aria.accept', { name: 'Bob' })
      })
    )
    expect(
      (await screen.findByText(msg('personActions.done.accept', { name: 'Bob' }))).getAttribute(
        'role'
      )
    ).toBe('status')
    // Main pushes inbox-changed; the row leaves on the re-read.
    await client.invalidateQueries({ queryKey: inboxKey })
    await waitFor(() => expect(screen.queryByText('Bob')).toBeNull())
    expect(bridge.personAction).toHaveBeenCalledExactlyOnceWith({
      platform: 'chilloutvr',
      userId: 'g-1',
      action: 'accept'
    })
  })

  it('keeps the row and says under it why an answer failed', async () => {
    const { promise, resolve: answer } = Promise.withResolvers<PersonActionResult>()
    bridge.personAction.mockReturnValueOnce(promise)
    renderInbox()
    await screen.findByText('Bob')
    const decline = button('personActions.aria.decline', 'Bob')
    decline.focus()
    fireEvent.click(decline)
    // Keyboard focus stays on the pressed button while it sends and after it
    // fails: `disabled` would drop it to the page. More presses do nothing.
    await waitFor(() => expect(decline.textContent).toBe(msg('common.sending')))
    const others = [
      button('personActions.aria.accept', 'Bob'),
      button('inbox.hideFriendRequestAria', 'Bob')
    ]
    for (const waiting of [decline, ...others]) {
      expect(waiting.getAttribute('aria-disabled')).toBe('true')
      expect(waiting.hasAttribute('disabled')).toBe(false)
      fireEvent.click(waiting)
    }
    expect(bridge.dismissInboxItem).not.toHaveBeenCalled()
    expect(bridge.personAction).toHaveBeenCalledExactlyOnceWith({
      platform: 'chilloutvr',
      userId: 'g-1',
      action: 'decline'
    })
    // Nothing else on the page waits.
    expect(button('inbox.hideInviteAria', 'Alice').hasAttribute('aria-disabled')).toBe(false)

    act(() => answer({ ok: false, reason: 'unavailable' }))
    await waitFor(() =>
      expect(feedbackOf('Bob')).toBe(
        msg('personActions.error.unavailable', { platform: 'ChilloutVR' })
      )
    )
    expect(feedbackOf('Alice')).toBe('')
    expect(document.activeElement).toBe(decline)
    expect(decline.textContent).toBe(msg('personActions.decline'))
    for (const waiting of [decline, ...others]) {
      expect(waiting.hasAttribute('aria-disabled')).toBe(false)
    }
  })

  it('offers Accounts when the filtered platform is not connected', async () => {
    useFriendsStore.setState({ platformFilter: 'chilloutvr' })
    renderInbox({}, newClient({ chilloutvr: 'unauthenticated' }))
    expect(await screen.findByText(msg('inbox.notConnected.chilloutvr'))).toBeTruthy()
  })
})
