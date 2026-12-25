/**
 * A real adapter with everything around it faked: the internet, the live
 * connection, the encrypted file, and the rest of the app.
 */
import { afterEach, vi, type Mock } from 'vitest'
import { CVR_API_BASE, VRC_API_BASE } from '@shared/constants'
import type { AdapterEvent } from '@shared/types'
import type { AccountWiring } from '../AccountAdapter'
import type { ApiAdmissionController } from '../ApiAdmissionController'
import { CvrAdapter, type CvrKey, type CvrWiring } from '../CvrAdapter'
import type { IPlatformAdapter } from '../IPlatformAdapter'
import type { PipelineSocket } from '../ReconnectingPipeline'
import { VrcAdapter, type VrcWiring } from '../VrcAdapter'
import { fakeCredentialStore, instantAdmission, type FakeStore } from './adapterTestKit'
import { FakeSocket } from './fakeSocket'
import { FakeWeb } from './fakeWeb'

export interface Kit<Adapter, Key> {
  adapter: Adapter
  web: FakeWeb
  store: FakeStore<Key>
  admission: ApiAdmissionController
  /** Every account the adapter told main about, null for nobody. */
  accounts: (string | null)[]
  /** Every live connection it opened. */
  sockets: { url: string; headers?: Record<string, string>; socket: FakeSocket }[]
  log: Mock<AccountWiring['log']>
  /** Starts listening; what it hears lands in the list. */
  listen: () => AdapterEvent[]
}

export interface KitOptions<Key, Wiring> {
  /** What an earlier run left in the encrypted file. */
  saved?: Key
  admission?: ApiAdmissionController
  wiring?: Partial<Wiring>
}

type Shared<Key> = Omit<Kit<unknown, Key>, 'adapter' | 'listen'>

/** What both adapters are wired to. */
function wiringOf(kit: Shared<unknown>): AccountWiring & {
  socketFactory: (url: string, headers?: Record<string, string>) => PipelineSocket
} {
  return {
    log: kit.log,
    onIdentity: (accountId) => kit.accounts.push(accountId),
    socketFactory: (url, headers) => {
      const socket = new FakeSocket()
      kit.sockets.push({ url, headers, socket })
      return socket
    }
  }
}

const listening: (() => void)[] = []

function finished<Adapter extends Pick<IPlatformAdapter, 'subscribe'>, Key>(
  adapter: Adapter,
  shared: Shared<Key>
): Kit<Adapter, Key> {
  const listen = (): AdapterEvent[] => {
    const events: AdapterEvent[] = []
    listening.push(adapter.subscribe((event) => events.push(event)))
    return events
  }
  return { adapter, listen, ...shared }
}

// A live connection still open would go on in the next test.
afterEach(() => {
  for (const stop of listening.splice(0)) stop()
})

// ── VRChat ────────────────────────────────────────────────────────────────────

export const VRC_ME = 'usr_00000000-0000-4000-8000-000000000001'
export const VRC_COOKIE = 'auth=one'

/** `GET /auth/user` for someone without friends. */
export function vrcMe(facts: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: VRC_ME,
    displayName: 'Neo',
    status: 'active',
    onlineFriends: [],
    activeFriends: [],
    offlineFriends: [],
    ...facts
  }
}

export interface VrcKit extends Kit<VrcAdapter, string> {
  names: { load: Mock<VrcWiring['names']['load']>; save: Mock<VrcWiring['names']['save']> }
  ownStatus: Mock<VrcWiring['onOwnStatus']>
}

/** VRChat, which accepts `VRC_COOKIE` and gives out live tokens. */
export function vrcKit({ saved, admission, wiring }: KitOptions<string, VrcWiring> = {}): VrcKit {
  const web = new FakeWeb(VRC_API_BASE)
  web.on('GET /auth/user', vrcMe())
  web.on('GET /auth', { token: 'live-token' })
  const names = { load: vi.fn(() => null), save: vi.fn() }
  const ownStatus = vi.fn()
  let ticket = 0
  const shared: Shared<string> = {
    web,
    store: fakeCredentialStore(
      saved,
      (cookie) => cookie,
      (cookie) => cookie
    ),
    admission: admission ?? instantAdmission(),
    accounts: [],
    sockets: [],
    log: vi.fn()
  }
  const adapter = new VrcAdapter(shared.store, shared.admission, {
    ...wiringOf(shared),
    onOwnStatus: ownStatus,
    ownStatusTicket: () => ++ticket,
    names,
    ...wiring
  })
  return { ...finished(adapter, shared), names, ownStatus }
}

/** The same with the saved cookie already accepted. */
export async function signedInVrc(options: KitOptions<string, VrcWiring> = {}): Promise<VrcKit> {
  const kit = vrcKit({ saved: VRC_COOKIE, ...options })
  await kit.adapter.getAuthStatus()
  kit.web.sent.length = 0
  return kit
}

// ── ChilloutVR ────────────────────────────────────────────────────────────────

export const CVR_ME = 'a1b2c3d4-0000-4000-8000-000000000001'
export const CVR_KEY: CvrKey = { username: 'trinity', accessKey: 'key-1' }
export type CvrKit = Kit<CvrAdapter, CvrKey>

/** `POST /users/auth`, with the fields VRX does not read as well. */
export function cvrMe(facts: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...CVR_KEY,
    userId: CVR_ME,
    currentAvatar: '',
    currentHomeWorld: '',
    videoUrlResolverExecutable: '',
    videoUrlResolverHashes: '',
    blockedUsers: [],
    ...facts
  }
}

/** ChilloutVR, which accepts `CVR_KEY`. */
export function cvrKit({ saved, admission, wiring }: KitOptions<CvrKey, CvrWiring> = {}): CvrKit {
  const web = new FakeWeb(CVR_API_BASE, (data) => ({ message: 'ok', data }))
  web.on('POST /users/auth', cvrMe())
  const shared: Shared<CvrKey> = {
    web,
    store: fakeCredentialStore(
      saved,
      (key) => JSON.stringify(key),
      (text) => JSON.parse(text) as CvrKey
    ),
    admission: admission ?? instantAdmission(),
    accounts: [],
    sockets: [],
    log: vi.fn()
  }
  const adapter = new CvrAdapter(shared.store, shared.admission, { ...wiringOf(shared), ...wiring })
  return finished(adapter, shared)
}

/** The same with the saved key already accepted. */
export async function signedInCvr(options: KitOptions<CvrKey, CvrWiring> = {}): Promise<CvrKit> {
  const kit = cvrKit({ saved: CVR_KEY, ...options })
  await kit.adapter.getAuthStatus()
  kit.web.sent.length = 0
  return kit
}
