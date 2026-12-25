import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcMainInvokeEvent } from 'electron'
import type { Friend, Platform } from '@shared/types'
import type { IpcInvoke } from '@shared/ipc'
import type { IPlatformAdapter } from '../services/adapters/IPlatformAdapter'
import { stubPlatformAdapter } from '../services/adapters/__testutils__/adapterTestKit'
import { FriendLists } from '../services/friendLists'
import { JoinCoordinator } from '../services/joinCoordinator'
import { GameHandoff, type GameHandoffSettings } from '../services/gameHandoff'
import { AccountSession } from '../services/accountSession'
import { hotInstanceKey } from '@shared/hotInstanceKey'
import { InboxService } from '../services/inbox'
import { buildJoinUrl as buildVrcJoinUrl } from '../services/adapters/vrchat/buildJoinUrl'
import { buildCvrJoinUrl } from '../services/adapters/cvr/buildCvrJoinUrl'

const handlers = new Map<string, (event: unknown, req: unknown) => unknown>()
const openExternal = vi.hoisted(() => vi.fn())

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn((channel: string, fn: (event: unknown, req: unknown) => unknown) => {
      handlers.set(channel, fn)
    })
  },
  shell: { openExternal }
}))

const trusted = vi.hoisted(() => ({ value: true }))
vi.mock('./security', () => ({ isTrustedIpcSender: vi.fn(() => trusted.value) }))

import { registerInstanceHandlers } from './instance'

const event = { senderFrame: {} } as unknown as IpcMainInvokeEvent
const launchUrl = 'vrchat://launch?ref=vrchat.com&id=wrld_example:instance-1'

function friend(overrides: Partial<Friend> = {}): Friend {
  return {
    platform: 'vrchat',
    platformUserId: 'usr_friend',
    displayName: 'Friend',
    avatarUrl: null,
    presence: { state: 'in-game' },
    instance: {
      worldId: 'wrld_example',
      instanceId: 'instance-1',
      worldName: null,
      thumbnailUrl: null,
      type: 'friends',
      openness: 'friends',
      isGroup: false,
      groupName: null,
      groupId: null,
      groupImageUrl: null,
      region: null,
      userCount: null
    },
    status: 'online',
    statusDescription: null,
    trustRank: null,
    ...overrides
  } as Friend
}

let adapter: IPlatformAdapter
let friendLists: FriendLists
let now: number
let allowJoinInstances: boolean
const log =
  vi.fn<(level: 'warn', message: string, meta: { platform: Platform; reason: string }) => void>()

const call = (channel: string, req: unknown): unknown => handlers.get(channel)!(event, req)

beforeEach(() => {
  handlers.clear()
  trusted.value = true
  openExternal.mockReset().mockResolvedValue(undefined)
  adapter = stubPlatformAdapter()
  vi.mocked(adapter.buildJoinUrl).mockReturnValue(launchUrl)
  now = 10_000
  allowJoinInstances = true
  log.mockReset()
  const adapters = new Map<Platform, IPlatformAdapter>([['vrchat', adapter]])
  friendLists = new FriendLists(adapters, () => undefined)
  registerInstanceHandlers(adapters, friendLists, {
    clock: () => now,
    log,
    isJoinAllowed: () => allowJoinInstances
  })
})

/** The open connection told of these friends. */
function hear(...friends: [Friend, ...Friend[]]): void {
  const { platform } = friends[0]
  friendLists.consume({ type: 'connection', platform, health: 'live' })
  for (const each of friends) {
    friendLists.consume({ type: 'friend-added', platform, friend: each })
  }
}

function joinReq(
  target: Friend,
  overrides: Partial<IpcInvoke['join-instance']['req']> = {}
): IpcInvoke['join-instance']['req'] {
  if (!target.instance && overrides.expectedTarget === undefined) {
    throw new Error('joinReq: pass an explicit expectedTarget for an instance-less friend')
  }
  return {
    platform: target.platform,
    friendId: target.platformUserId,
    mode: 'vr',
    expectedTarget: {
      worldId: target.instance?.worldId ?? '',
      instanceId: target.instance?.instanceId ?? ''
    },
    ...overrides
  }
}

describe('join-instance handler', () => {
  it('shares the injected Explore launch lock and exact destination cooldown', async () => {
    const coordinator = new JoinCoordinator(() => now)
    registerInstanceHandlers(new Map([['vrchat', adapter]]), friendLists, {
      clock: () => now,
      isJoinAllowed: () => true,
      joinCoordinator: coordinator
    })
    const target = friend()
    hear(target)
    const key = hotInstanceKey('vrchat', target.instance!)
    const explore = coordinator.acquire('vrchat', key)!
    await expect(call('join-instance', joinReq(target))).resolves.toEqual({
      ok: false,
      reason: 'cooldown'
    })
    explore.complete()
    explore.release()
    await expect(call('join-instance', joinReq(target))).resolves.toEqual({
      ok: false,
      reason: 'cooldown'
    })
    expect(openExternal).not.toHaveBeenCalled()
    now += 3_000
    await expect(call('join-instance', joinReq(target))).resolves.toEqual({
      ok: true,
      handoff: 'launch'
    })
    expect(openExternal).toHaveBeenCalledTimes(1)
    expect(coordinator.acquire('vrchat', key)).toBeNull()
  })

  it('guards the sender before validating', async () => {
    trusted.value = false
    await expect(call('join-instance', null)).rejects.toThrow('Untrusted IPC sender')
  })

  it.each([
    null,
    {},
    {
      platform: 'steam',
      friendId: 'usr_friend',
      mode: 'vr',
      expectedTarget: { worldId: 'w', instanceId: 'i' }
    },
    {
      platform: 'vrchat',
      friendId: '',
      mode: 'vr',
      expectedTarget: { worldId: 'w', instanceId: 'i' }
    },
    {
      platform: 'vrchat',
      friendId: 'usr_friend',
      mode: 'roomscale',
      expectedTarget: { worldId: 'w', instanceId: 'i' }
    },
    { platform: 'vrchat', friendId: 'usr_friend', mode: 'vr' },
    { platform: 'vrchat', friendId: 'usr_friend', mode: 'vr', expectedTarget: null },
    {
      platform: 'vrchat',
      friendId: 'usr_friend',
      mode: 'vr',
      expectedTarget: { worldId: '', instanceId: 'i' }
    },
    {
      platform: 'vrchat',
      friendId: 'usr_friend',
      mode: 'vr',
      expectedTarget: { worldId: 'w', instanceId: '' }
    }
  ])('schema-rejects malformed request %j', async (req) => {
    await expect(call('join-instance', req)).rejects.toThrow('Invalid join-instance request')
  })

  it('blocks a valid join before looking the friend up or building a launch URL when disabled', async () => {
    allowJoinInstances = false
    const locate = vi.spyOn(friendLists, 'locate')

    await expect(call('join-instance', joinReq(friend()))).resolves.toEqual({
      ok: false,
      reason: 'joining-disabled'
    })
    expect(locate).not.toHaveBeenCalled()
    expect(adapter.buildJoinUrl).not.toHaveBeenCalled()
    expect(openExternal).not.toHaveBeenCalled()
  })

  it.each([
    { field: 'worldId', expectedTarget: { worldId: 'w'.repeat(2_049), instanceId: 'i' } },
    { field: 'instanceId', expectedTarget: { worldId: 'w', instanceId: 'i'.repeat(2_049) } }
  ])('schema-rejects $field longer than 2,048 characters', async ({ expectedTarget }) => {
    await expect(
      call('join-instance', {
        platform: 'vrchat',
        friendId: 'usr_friend',
        mode: 'vr',
        expectedTarget
      })
    ).rejects.toThrow('Invalid join-instance request')
  })

  it('schema-rejects a friendId longer than 128 characters', async () => {
    await expect(
      call('join-instance', {
        platform: 'vrchat',
        friendId: 'u'.repeat(129),
        mode: 'vr',
        expectedTarget: { worldId: 'w', instanceId: 'i' }
      })
    ).rejects.toThrow('Invalid join-instance request')
  })

  it('accepts expectedTarget fields of exactly 2,048 characters', async () => {
    await expect(
      call('join-instance', {
        platform: 'vrchat',
        friendId: 'usr_friend',
        mode: 'vr',
        expectedTarget: { worldId: 'w'.repeat(2_048), instanceId: 'i'.repeat(2_048) }
      })
    ).resolves.toEqual({ ok: false, reason: 'stale' })
  })

  it('returns stale and unknown-friend without launching', async () => {
    await expect(call('join-instance', joinReq(friend()))).resolves.toEqual({
      ok: false,
      reason: 'stale'
    })
    vi.mocked(adapter.getFriends).mockResolvedValue({ friends: [], completeness: 'complete' })
    await friendLists.read('vrchat')
    await expect(
      call('join-instance', joinReq(friend(), { friendId: 'usr_other' }))
    ).resolves.toEqual({ ok: false, reason: 'unknown-friend' })
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('rejects a non-joinable friend and an invalid adapter URL', async () => {
    hear(friend({ instance: null }))
    await expect(
      call(
        'join-instance',
        joinReq(friend({ instance: null }), {
          expectedTarget: { worldId: 'wrld_example', instanceId: 'instance-1' }
        })
      )
    ).resolves.toEqual({ ok: false, reason: 'not-joinable' })

    hear(friend())
    vi.mocked(adapter.buildJoinUrl).mockReturnValue('https://evil.example')
    await expect(call('join-instance', joinReq(friend()))).resolves.toEqual({
      ok: false,
      reason: 'invalid-url'
    })
  })

  it('follows the status a friend changes to', async () => {
    hear(friend())
    const update = (status: 'ask-me' | 'online'): unknown =>
      friendLists.consume({
        type: 'friend-updated',
        platform: 'vrchat',
        friend: friend({ status, presence: { state: 'offline' }, instance: null })
      })

    update('ask-me')
    await expect(call('join-instance', joinReq(friend()))).resolves.toEqual({
      ok: false,
      reason: 'not-joinable'
    })
    expect(openExternal).not.toHaveBeenCalled()

    update('online')
    await expect(call('join-instance', joinReq(friend()))).resolves.toEqual({
      ok: true,
      handoff: 'launch'
    })
  })

  it('builds, validates, launches, and returns a typed success', async () => {
    hear(friend())
    await expect(call('join-instance', joinReq(friend(), { mode: 'desktop' }))).resolves.toEqual({
      ok: true,
      handoff: 'launch'
    })
    expect(adapter.buildJoinUrl).toHaveBeenCalledWith(friend().instance, 'desktop')
    expect(openExternal).toHaveBeenCalledWith(launchUrl)
  })

  it('keeps the per-platform join lock global while a launch is in flight', async () => {
    hear(friend())
    let release!: () => void
    openExternal.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve
        })
    )
    const first = call('join-instance', joinReq(friend()))
    await expect(call('join-instance', joinReq(friend()))).resolves.toEqual({
      ok: false,
      reason: 'cooldown'
    })
    release()
    await expect(first).resolves.toEqual({ ok: true, handoff: 'launch' })
  })

  it('allows a different destination immediately but retains the existing per-friend cooldown', async () => {
    const friendB = friend({
      platformUserId: 'usr_bea',
      displayName: 'Bea',
      instance: { ...friend().instance!, instanceId: 'instance-2' }
    })
    hear(friend(), friendB)

    await expect(call('join-instance', joinReq(friend()))).resolves.toEqual({
      ok: true,
      handoff: 'launch'
    })
    await expect(call('join-instance', joinReq(friendB))).resolves.toEqual({
      ok: true,
      handoff: 'launch'
    })
    await expect(call('join-instance', joinReq(friend()))).resolves.toEqual({
      ok: false,
      reason: 'cooldown'
    })

    now += 2_999
    await expect(call('join-instance', joinReq(friend()))).resolves.toEqual({
      ok: false,
      reason: 'cooldown'
    })
    now += 1
    await expect(call('join-instance', joinReq(friend()))).resolves.toEqual({
      ok: true,
      handoff: 'launch'
    })
  })

  it('returns launch-failed without leaking the rejection and releases the lock', async () => {
    hear(friend())
    let rejectLaunch!: (error: Error) => void
    openExternal.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectLaunch = reject
        })
    )

    const first = call('join-instance', joinReq(friend()))
    await expect(call('join-instance', joinReq(friend()))).resolves.toEqual({
      ok: false,
      reason: 'cooldown'
    })
    rejectLaunch(new Error(`could not launch ${launchUrl}`))
    await expect(first).resolves.toEqual({ ok: false, reason: 'launch-failed' })

    openExternal.mockResolvedValueOnce(undefined)
    await expect(call('join-instance', joinReq(friend()))).resolves.toEqual({
      ok: true,
      handoff: 'launch'
    })
    expect(log).toHaveBeenCalledWith('warn', 'instance action denied', {
      platform: 'vrchat',
      reason: 'launch-failed'
    })
    expect(JSON.stringify(log.mock.calls)).not.toContain(launchUrl)
  })

  it('logs only platform and denial reason', async () => {
    await call('join-instance', joinReq(friend()))
    expect(log).toHaveBeenCalledWith('warn', 'instance action denied', {
      platform: 'vrchat',
      reason: 'stale'
    })
    expect(JSON.stringify(log.mock.calls)).not.toContain('instance-1')
  })

  it('VRX-239 CAS: expected A while the friend is at B returns target-changed without building a URL; expected B succeeds from the main-owned B record', async () => {
    const atA = friend()
    const atB = friend({
      instance: {
        ...atA.instance!,
        worldId: 'wrld_moved',
        instanceId: 'instance-moved'
      }
    })
    hear(atA)
    friendLists.consume({ type: 'friend-presence', platform: 'vrchat', friend: atB })

    await expect(call('join-instance', joinReq(atA))).resolves.toEqual({
      ok: false,
      reason: 'target-changed'
    })
    expect(adapter.buildJoinUrl).not.toHaveBeenCalled()
    expect(openExternal).not.toHaveBeenCalled()

    await expect(call('join-instance', joinReq(atB, { mode: 'desktop' }))).resolves.toEqual({
      ok: true,
      handoff: 'launch'
    })
    expect(adapter.buildJoinUrl).toHaveBeenCalledWith(atB.instance, 'desktop')
    expect(openExternal).toHaveBeenCalledWith(launchUrl)
  })
})

describe('join in a game that is already open', () => {
  let running: Set<Platform>
  let handoffSettings: GameHandoffSettings
  let hostPlatform: NodeJS.Platform
  let sendToVrchat: ReturnType<
    typeof vi.fn<(url: string, stillCurrent: () => boolean) => Promise<boolean>>
  >
  let cvrAdapter: IPlatformAdapter
  let accountSession: AccountSession
  const cvrInstance = 'i+0123456789abcdef-012345-6789ab-01234567'
  const cvrUrl = `chilloutvr://instance/join?instanceId=${encodeURIComponent(cvrInstance)}&startInVR=true`

  function cvrFriend(): Friend {
    return friend({
      platform: 'chilloutvr',
      platformUserId: 'cvr_friend',
      instance: { ...friend().instance!, worldId: 'cvr-world', instanceId: cvrInstance }
    })
  }

  beforeEach(() => {
    handlers.clear()
    running = new Set()
    handoffSettings = { joinOpenGame: true, vrchatOpenGameJoin: 'go' }
    hostPlatform = 'win32'
    sendToVrchat = vi
      .fn<(url: string, stillCurrent: () => boolean) => Promise<boolean>>()
      .mockResolvedValue(true)
    cvrAdapter = stubPlatformAdapter({ platform: 'chilloutvr' })
    vi.mocked(cvrAdapter.buildJoinUrl).mockReturnValue(cvrUrl)
    accountSession = new AccountSession()
    accountSession.setAccount('vrchat', 'usr_me')
    accountSession.setAccount('chilloutvr', 'cvr_me')
    registerInstanceHandlers(
      new Map<Platform, IPlatformAdapter>([
        ['vrchat', adapter],
        ['chilloutvr', cvrAdapter]
      ]),
      friendLists,
      {
        clock: () => now,
        log,
        isJoinAllowed: () => true,
        accountSession,
        gameHandoff: new GameHandoff({
          get hostPlatform() {
            return hostPlatform
          },
          isRunning: async (platform) => running.has(platform),
          settings: () => handoffSettings,
          openExternal,
          sendToVrchat
        })
      }
    )
  })

  function hearCvr(): void {
    const { platformUserId, presence, instance } = cvrFriend()
    hear(cvrFriend())
    friendLists.consume({
      type: 'presence-snapshot',
      platform: 'chilloutvr',
      entries: [{ platformUserId, presence, instance }]
    })
  }

  it('launches as before when the game is not open', async () => {
    hear(friend())
    await expect(call('join-instance', joinReq(friend()))).resolves.toEqual({
      ok: true,
      handoff: 'launch'
    })
    expect(openExternal).toHaveBeenCalledWith(launchUrl)
    expect(sendToVrchat).not.toHaveBeenCalled()
    expect(adapter.selfInvite).not.toHaveBeenCalled()
  })

  it('hands the VRChat join to the open game on Windows, with no second launch', async () => {
    hear(friend())
    running.add('vrchat')
    await expect(call('join-instance', joinReq(friend()))).resolves.toEqual({
      ok: true,
      handoff: 'in-game'
    })
    expect(sendToVrchat).toHaveBeenCalledWith(launchUrl, expect.any(Function))
    expect(openExternal).not.toHaveBeenCalled()
    expect(adapter.selfInvite).not.toHaveBeenCalled()
  })

  it('sends one self-invite to the main-owned location when the game refuses the URL', async () => {
    hear(friend())
    running.add('vrchat')
    sendToVrchat.mockResolvedValue(false)
    await expect(call('join-instance', joinReq(friend()))).resolves.toEqual({
      ok: true,
      handoff: 'invite'
    })
    expect(adapter.selfInvite).toHaveBeenCalledExactlyOnceWith('wrld_example:instance-1')
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('uses a self-invite on Linux and when the user picked invites', async () => {
    hear(friend())
    running.add('vrchat')
    hostPlatform = 'linux'
    await expect(call('join-instance', joinReq(friend()))).resolves.toEqual({
      ok: true,
      handoff: 'invite'
    })
    now += 3_000
    hostPlatform = 'win32'
    handoffSettings = { joinOpenGame: true, vrchatOpenGameJoin: 'invite' }
    await expect(call('join-instance', joinReq(friend()))).resolves.toEqual({
      ok: true,
      handoff: 'invite'
    })
    expect(sendToVrchat).not.toHaveBeenCalled()
    expect(adapter.selfInvite).toHaveBeenCalledTimes(2)
  })

  it('reports invite-failed and keeps the destination retryable after the cooldown', async () => {
    hear(friend())
    running.add('vrchat')
    hostPlatform = 'linux'
    vi.mocked(adapter.selfInvite).mockRejectedValueOnce(new Error('403 for wrld_example'))
    await expect(call('join-instance', joinReq(friend()))).resolves.toEqual({
      ok: false,
      reason: 'invite-failed'
    })
    await expect(call('join-instance', joinReq(friend()))).resolves.toEqual({
      ok: false,
      reason: 'cooldown'
    })
    expect(adapter.selfInvite).toHaveBeenCalledTimes(1)
    now += 3_000
    await expect(call('join-instance', joinReq(friend()))).resolves.toEqual({
      ok: true,
      handoff: 'invite'
    })
    expect(JSON.stringify(log.mock.calls)).not.toContain('wrld_example')
  })

  it('opens the ChilloutVR link, which the open game picks up', async () => {
    hearCvr()
    running.add('chilloutvr')
    await expect(call('join-instance', joinReq(cvrFriend()))).resolves.toEqual({
      ok: true,
      handoff: 'in-game'
    })
    expect(openExternal).toHaveBeenCalledExactlyOnceWith(cvrUrl)
    expect(cvrAdapter.selfInvite).not.toHaveBeenCalled()
  })

  it('always launches when the setting is off', async () => {
    hear(friend())
    running.add('vrchat')
    handoffSettings = { joinOpenGame: false, vrchatOpenGameJoin: 'go' }
    await expect(call('join-instance', joinReq(friend()))).resolves.toEqual({
      ok: true,
      handoff: 'launch'
    })
    expect(sendToVrchat).not.toHaveBeenCalled()
  })

  it('sends no invite for the old account when the sign-in changes during the pipe wait', async () => {
    hear(friend())
    running.add('vrchat')
    sendToVrchat.mockImplementation(async () => {
      accountSession.setAccount('vrchat', 'usr_other')
      return false
    })
    await expect(call('join-instance', joinReq(friend()))).resolves.toEqual({
      ok: false,
      reason: 'stale'
    })
    expect(adapter.selfInvite).not.toHaveBeenCalled()
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('opens no link for the old account when the sign-in changes during the process check', async () => {
    hearCvr()
    running.add('chilloutvr')
    const check = running.has.bind(running)
    running.has = (platform) => {
      accountSession.setAccount('chilloutvr', null)
      return check(platform)
    }
    await expect(call('join-instance', joinReq(cvrFriend()))).resolves.toEqual({
      ok: false,
      reason: 'stale'
    })
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('refuses a Join with no signed-in account', async () => {
    hear(friend())
    accountSession.setAccount('vrchat', null)
    await expect(call('join-instance', joinReq(friend()))).resolves.toEqual({
      ok: false,
      reason: 'stale'
    })
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('previews the handoff for each platform and validates the request', async () => {
    running.add('vrchat')
    running.add('chilloutvr')
    await expect(call('get-join-handoff', { platform: 'vrchat' })).resolves.toBe('in-game')
    await expect(call('get-join-handoff', { platform: 'chilloutvr' })).resolves.toBe('in-game')
    hostPlatform = 'linux'
    await expect(call('get-join-handoff', { platform: 'vrchat' })).resolves.toBe('invite')
    running.clear()
    await expect(call('get-join-handoff', { platform: 'vrchat' })).resolves.toBe('launch')
    await expect(call('get-join-handoff', { platform: 'steam' })).rejects.toThrow(
      'Invalid get-join-handoff request'
    )
    trusted.value = false
    await expect(call('get-join-handoff', { platform: 'vrchat' })).rejects.toThrow(
      'Untrusted IPC sender'
    )
  })
})

describe('join-invite handler', () => {
  let inbox: InboxService
  let cvrAdapter: IPlatformAdapter
  let accountSession: AccountSession
  let running: Set<Platform>
  let sendToVrchat: ReturnType<
    typeof vi.fn<(url: string, stillCurrent: () => boolean) => Promise<boolean>>
  >
  let allowed: boolean
  const vrcLocation = {
    worldId: 'wrld_example',
    instanceId: '12345~private(usr_0f8fad5b-d9cb-469f-a165-70867728950e)~region(eu)'
  }
  const vrcUrl = `vrchat://launch?ref=vrchat.com&id=${vrcLocation.worldId}:${vrcLocation.instanceId}`
  const cvrLocation = { worldId: '', instanceId: 'i+0123456789abcdef-012345-6789ab-01234567' }
  const cvrUrl = (vr: boolean): string =>
    `chilloutvr://instance/join?instanceId=${encodeURIComponent(cvrLocation.instanceId)}&startInVR=${vr}`

  function invite(
    platform: Platform,
    location: typeof vrcLocation | null,
    sourceId = 'not_1'
  ): void {
    inbox.consume({
      type: 'inbox',
      platform,
      change: {
        op: 'add',
        entries: [
          { sourceId, kind: 'invite', senderId: 'usr_a', senderName: 'A', worldName: 'W', location }
        ]
      }
    })
  }
  const req = (
    overrides: Partial<IpcInvoke['join-invite']['req']> = {}
  ): IpcInvoke['join-invite']['req'] => ({
    platform: 'vrchat',
    id: 'invite:not_1',
    mode: 'vr',
    ...overrides
  })

  beforeEach(() => {
    handlers.clear()
    allowed = true
    running = new Set()
    sendToVrchat = vi
      .fn<(url: string, stillCurrent: () => boolean) => Promise<boolean>>()
      .mockResolvedValue(true)
    inbox = new InboxService({
      now: () => 1,
      clock: () => now,
      onChanged: () => undefined,
      notify: () => false
    })
    // The real link builders: the test follows the invite's own location.
    vi.mocked(adapter.buildJoinUrl).mockImplementation((instance) =>
      buildVrcJoinUrl(instance.worldId, instance.instanceId, instance.region ?? undefined)
    )
    cvrAdapter = stubPlatformAdapter({ platform: 'chilloutvr' })
    vi.mocked(cvrAdapter.buildJoinUrl).mockImplementation((instance, mode) =>
      buildCvrJoinUrl(instance.instanceId, mode)
    )
    accountSession = new AccountSession()
    accountSession.setAccount('vrchat', 'usr_me')
    accountSession.setAccount('chilloutvr', 'cvr_me')
    registerInstanceHandlers(
      new Map<Platform, IPlatformAdapter>([
        ['vrchat', adapter],
        ['chilloutvr', cvrAdapter]
      ]),
      friendLists,
      {
        clock: () => now,
        log,
        isJoinAllowed: () => allowed,
        accountSession,
        inbox,
        gameHandoff: new GameHandoff({
          hostPlatform: 'win32',
          isRunning: async (platform) => running.has(platform),
          settings: () => ({ joinOpenGame: true, vrchatOpenGameJoin: 'go' }),
          openExternal,
          sendToVrchat
        })
      }
    )
  })

  it('guards the sender before validating', async () => {
    trusted.value = false
    await expect(call('join-invite', null)).rejects.toThrow('Untrusted IPC sender')
  })

  it.each([
    null,
    {},
    { platform: 'steam', id: 'invite:not_1', mode: 'vr' },
    { platform: 'vrchat', id: 'invite:not_1', mode: 'flat' },
    { platform: 'vrchat', id: 'not_1', mode: 'vr' },
    { platform: 'vrchat', id: 'friend-request:not_1', mode: 'vr' },
    { platform: 'vrchat', id: 'invite:', mode: 'vr' },
    { platform: 'vrchat', id: 'invite:not 1', mode: 'vr' },
    { platform: 'vrchat', id: 'invite:wrld_x/../y', mode: 'vr' },
    { platform: 'vrchat', id: `invite:${'a'.repeat(200)}`, mode: 'vr' },
    { platform: 'vrchat', id: 42, mode: 'vr' }
  ])('rejects a malformed request: %o', async (bad) => {
    invite('vrchat', vrcLocation)
    await expect(call('join-invite', bad)).rejects.toThrow('Invalid join-invite request')
    expect(openExternal).not.toHaveBeenCalled()
  })

  it("opens the game at the invite's own instance", async () => {
    invite('vrchat', vrcLocation)
    await expect(call('join-invite', req())).resolves.toEqual({ ok: true, handoff: 'launch' })
    expect(openExternal).toHaveBeenCalledExactlyOnceWith(vrcUrl)
    expect(adapter.selfInvite).not.toHaveBeenCalled()
  })

  it('opens ChilloutVR in the picked mode', async () => {
    invite('chilloutvr', cvrLocation)
    await expect(
      call('join-invite', req({ platform: 'chilloutvr', mode: 'desktop' }))
    ).resolves.toEqual({ ok: true, handoff: 'launch' })
    expect(openExternal).toHaveBeenCalledExactlyOnceWith(cvrUrl(false))
  })

  it('never takes a place from the request', async () => {
    invite('vrchat', vrcLocation)
    await call('join-invite', {
      ...req(),
      worldId: 'wrld_other',
      instanceId: '999',
      url: 'vrchat://launch?id=wrld_other:999',
      location: { worldId: 'wrld_other', instanceId: '999' }
    })
    expect(openExternal).toHaveBeenCalledExactlyOnceWith(vrcUrl)
  })

  it('is off with the join setting, before the row is even looked up', async () => {
    invite('vrchat', vrcLocation)
    allowed = false
    const lookup = vi.spyOn(inbox, 'inviteTarget')
    await expect(call('join-invite', req())).resolves.toEqual({
      ok: false,
      reason: 'joining-disabled'
    })
    expect(lookup).not.toHaveBeenCalled()
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('reports stale for a row that is gone, hidden, on the other platform, or names no instance', async () => {
    await expect(call('join-invite', req())).resolves.toEqual({ ok: false, reason: 'stale' })
    invite('vrchat', vrcLocation)
    await expect(call('join-invite', req({ platform: 'chilloutvr' }))).resolves.toEqual({
      ok: false,
      reason: 'stale'
    })
    inbox.dismiss('vrchat', 'invite:not_1')
    await expect(call('join-invite', req())).resolves.toEqual({ ok: false, reason: 'stale' })
    invite('vrchat', null, 'not_2')
    await expect(call('join-invite', req({ id: 'invite:not_2' }))).resolves.toEqual({
      ok: false,
      reason: 'stale'
    })
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('reports stale once the account changed, and for the invite of an account that left', async () => {
    invite('vrchat', vrcLocation)
    accountSession.setAccount('vrchat', null)
    await expect(call('join-invite', req())).resolves.toEqual({ ok: false, reason: 'stale' })
    accountSession.setAccount('vrchat', 'usr_other')
    inbox.clearPlatform('vrchat')
    await expect(call('join-invite', req())).resolves.toEqual({ ok: false, reason: 'stale' })
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('refuses a location the launch allowlist would not take', async () => {
    invite('vrchat', { worldId: 'wrld_example', instanceId: '123&x=1' })
    await expect(call('join-invite', req())).resolves.toEqual({ ok: false, reason: 'invalid-url' })
    invite('chilloutvr', { worldId: '', instanceId: 'i+nope' }, 'inv-2')
    await expect(
      call('join-invite', req({ platform: 'chilloutvr', id: 'invite:inv-2' }))
    ).resolves.toEqual({ ok: false, reason: 'invalid-url' })
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('launches once per press and waits out the shared cooldown', async () => {
    invite('vrchat', vrcLocation)
    await expect(call('join-invite', req())).resolves.toEqual({ ok: true, handoff: 'launch' })
    await expect(call('join-invite', req())).resolves.toEqual({ ok: false, reason: 'cooldown' })
    expect(openExternal).toHaveBeenCalledTimes(1)
    now += 3_000
    await expect(call('join-invite', req())).resolves.toEqual({ ok: true, handoff: 'launch' })
    expect(openExternal).toHaveBeenCalledTimes(2)
  })

  it('holds the one-launch-per-platform lock while a launch is in flight', async () => {
    invite('vrchat', vrcLocation)
    let finish: () => void = () => undefined
    openExternal.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)))
    const first = call('join-invite', req())
    await vi.waitFor(() => expect(openExternal).toHaveBeenCalledTimes(1))
    await expect(call('join-invite', req())).resolves.toEqual({ ok: false, reason: 'cooldown' })
    finish()
    await expect(first).resolves.toEqual({ ok: true, handoff: 'launch' })
  })

  it('returns launch-failed without leaking the rejection, and can be tried again', async () => {
    invite('vrchat', vrcLocation)
    openExternal.mockRejectedValueOnce(new Error('no handler for vrchat://secret'))
    await expect(call('join-invite', req())).resolves.toEqual({
      ok: false,
      reason: 'launch-failed'
    })
    await expect(call('join-invite', req())).resolves.toEqual({ ok: true, handoff: 'launch' })
  })

  it('hands the join to a VRChat that is already open', async () => {
    invite('vrchat', vrcLocation)
    running.add('vrchat')
    await expect(call('join-invite', req())).resolves.toEqual({ ok: true, handoff: 'in-game' })
    expect(sendToVrchat).toHaveBeenCalledWith(vrcUrl, expect.any(Function))
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('keeps the row after a Join, and logs only platform and reason', async () => {
    invite('vrchat', vrcLocation)
    await call('join-invite', req())
    expect(inbox.snapshot().items).toHaveLength(1)
    await call('join-invite', req())
    expect(log).toHaveBeenCalledWith('warn', 'instance action denied', {
      platform: 'vrchat',
      reason: 'cooldown'
    })
    expect(JSON.stringify(log.mock.calls)).not.toContain('wrld_example')
    expect(JSON.stringify(log.mock.calls)).not.toContain('not_1')
  })
})
