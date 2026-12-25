import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CVRCredentials } from './CvrApiClient'
import { CvrAdapter } from './CvrAdapter'
import { CommunityDataError } from './CommunityAdapter'
import { SocialDataError } from './SocialActionAdapter'
import { CVRRateLimitError, RequestCancelledError, SocketClosedError } from './errors'
import { instantAdmission, jsonResponse } from './__testutils__/adapterTestKit'
import type { CredentialStore } from './BaseAdapter'
import { FakeSocket } from './__testutils__/fakeSocket'

const ME = '3a1661f1-3eeb-426e-92ec-1b2f08e609b5'
const FRIEND = 'b81d5892-5119-4f44-b473-7bf4ffda0458'

function store(): CredentialStore {
  const credentials: CVRCredentials = { username: 'cvr-user', accessKey: 'cvr-access-key' }
  return { load: () => JSON.stringify(credentials), save: () => {}, delete: () => {} }
}

function signedIn(socket = new FakeSocket()): CvrAdapter {
  const adapter = new CvrAdapter(store(), instantAdmission(), { socketFactory: () => socket })
  Object.assign(
    adapter as unknown as { validated: boolean; accountId: string; displayName: string },
    { validated: true, accountId: ME, displayName: 'Guide visitor' }
  )
  return adapter
}

async function connected(): Promise<{
  adapter: CvrAdapter
  socket: FakeSocket
  stop: () => void
}> {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(jsonResponse({ message: 'ok', data: [] })))
  )
  const socket = new FakeSocket()
  const adapter = signedIn(socket)
  const stop = adapter.subscribe(() => {})
  await new Promise((resolve) => setImmediate(resolve))
  socket.fire('open')
  return { adapter, socket, stop }
}

describe('CvrAdapter unfriend and block', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('reads isBlocked from the person record', async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        jsonResponse({ message: 'ok', data: { id: FRIEND.toUpperCase(), isBlocked: true } })
      )
    )
    vi.stubGlobal('fetch', fetchMock)
    const adapter = signedIn()

    await expect(adapter.getBlocked(FRIEND, adapter.captureLease()!)).resolves.toBe(true)
    expect(new URL(String((fetchMock.mock.calls[0] as unknown[])[0])).pathname).toBe(
      `/1/users/${FRIEND}`
    )
  })

  it('answers null when the record does not say, and refuses another person', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(jsonResponse({ message: 'ok', data: { id: FRIEND } }))
        .mockResolvedValueOnce(jsonResponse({ message: 'ok', data: { id: ME, isBlocked: true } }))
    )
    const adapter = signedIn()
    await expect(adapter.getBlocked(FRIEND, adapter.captureLease()!)).resolves.toBeNull()
    // A fresh session: the first answer would otherwise serve this read too.
    const next = signedIn()
    await expect(next.getBlocked(FRIEND, next.captureLease()!)).rejects.toBeInstanceOf(
      SocialDataError
    )
  })

  it('sends one socket message per action with the lower-case ID', async () => {
    const { adapter, socket, stop } = await connected()
    const upper = FRIEND.toUpperCase()

    await adapter.unfriend(upper, adapter.captureLease()!)
    await adapter.block(upper, adapter.captureLease()!)
    await adapter.unblock(upper, adapter.captureLease()!)

    expect(socket.sent).toEqual([
      { RequestType: 8, Data: { id: FRIEND } },
      { RequestType: 30, Data: { id: FRIEND } },
      { RequestType: 31, Data: { id: FRIEND } }
    ])
    stop()
  })

  it('sends nothing and says so while the socket is closed', async () => {
    const adapter = signedIn()
    await expect(adapter.block(FRIEND, adapter.captureLease()!)).rejects.toBeInstanceOf(
      SocketClosedError
    )
    const { adapter: live, socket, stop } = await connected()
    socket.fire('close', 1006, Buffer.from(''))
    await expect(live.unfriend(FRIEND, live.captureLease()!)).rejects.toBeInstanceOf(
      SocketClosedError
    )
    expect(socket.sent).toEqual([])
    stop()

    // Closing already, though its close event is still to come: `ws` would take
    // the frame and drop it.
    const closing = await connected()
    closing.socket.readyState = 2
    expect(closing.adapter.canSendFriendAction()).toBe(false)
    await expect(
      closing.adapter.block(FRIEND, closing.adapter.captureLease()!)
    ).rejects.toBeInstanceOf(SocketClosedError)
    expect(closing.socket.sent).toEqual([])
    closing.stop()
  })

  it('waits out a 429 cooldown and never names the signed-in user', async () => {
    const { adapter, socket, stop } = await connected()
    await expect(adapter.block(ME.toUpperCase(), adapter.captureLease()!)).rejects.toBeInstanceOf(
      CommunityDataError
    )
    await expect(adapter.unfriend(ME, adapter.captureLease()!)).rejects.toBeInstanceOf(
      CommunityDataError
    )
    Object.defineProperty(
      (adapter as unknown as { admission: object }).admission,
      'cooldownRemainingMs',
      { get: () => 5_000 }
    )
    for (const action of ['unfriend', 'block', 'unblock'] as const) {
      await expect(adapter[action](FRIEND, adapter.captureLease()!)).rejects.toBeInstanceOf(
        CVRRateLimitError
      )
    }
    expect(socket.sent).toEqual([])
    stop()
  })

  it('refuses an old account lease and a malformed ID without sending', async () => {
    const { adapter, socket, stop } = await connected()
    const lease = adapter.captureLease()!
    adapter.clearSession()
    await expect(adapter.block(FRIEND, lease)).rejects.toBeInstanceOf(RequestCancelledError)
    stop()

    const second = await connected()
    await expect(
      second.adapter.block('../users/auth', second.adapter.captureLease()!)
    ).rejects.toBeInstanceOf(CommunityDataError)
    expect(socket.sent).toEqual([])
    expect(second.socket.sent).toEqual([])
    second.stop()
  })
})
