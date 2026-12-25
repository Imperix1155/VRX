import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { AdapterEvent } from '@shared/types'
import { FakeSocket } from './__testutils__/fakeSocket'
import { ApiAdmissionController, MAX_ADMISSION_SLEEP_MS } from './ApiAdmissionController'
import {
  ReconnectingPipeline,
  type PipelineDeps,
  type PipelineSocket
} from './ReconnectingPipeline'

/** A platform that signs in with a word and whose frames are events already. */
class TestPipeline extends ReconnectingPipeline<string> {
  protected readonly platform = 'vrchat'

  constructor(
    private readonly wiring: PipelineDeps & {
      prepare: () => Promise<string>
      open: (word: string) => PipelineSocket
    }
  ) {
    super(wiring)
  }

  protected prepareConnection(): Promise<string> {
    return this.wiring.prepare()
  }

  protected openSocket(word: string): PipelineSocket {
    return this.wiring.open(word)
  }

  protected readFrame(frame: unknown): AdapterEvent | null {
    return frame as AdapterEvent | null
  }

  send(frame: unknown): boolean {
    return this.sendFrame(frame)
  }

  startOver(): void {
    this.requestReconnect()
  }
}

interface Rig {
  pipeline: TestPipeline
  sockets: FakeSocket[]
  words: string[]
  admission: ApiAdmissionController
  prepare: Mock<() => Promise<string>>
  open: Mock<(word: string) => PipelineSocket>
  heard: Mock<(event: AdapterEvent) => void>
  refused: Mock<(statusCode: 401 | 403) => void>
  log: Mock<NonNullable<PipelineDeps['log']>>
}

function rig(): Rig {
  const admission = new ApiAdmissionController()
  const sockets: FakeSocket[] = []
  const words: string[] = []
  const heard = vi.fn()
  const refused = vi.fn()
  const log = vi.fn()
  const prepare = vi.fn(() => Promise.resolve(`word-${words.length + 1}`))
  const open = vi.fn((word: string) => {
    const socket = new FakeSocket()
    sockets.push(socket)
    words.push(word)
    return socket
  })
  const pipeline = new TestPipeline({
    prepare,
    open,
    onEvent: heard,
    log,
    onUpgradeRateLimited: (retryAfter) => admission.rateLimited(retryAfter),
    onUpgradeRefused: refused,
    cooldownRemainingMs: () => admission.cooldownRemainingMs
  })
  running.push(pipeline)
  return { pipeline, sockets, words, admission, prepare, open, heard, refused, log }
}

const running: TestPipeline[] = []
const wait = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)
const event: AdapterEvent = { type: 'friend-offline', platform: 'vrchat', platformUserId: 'usr_1' }
const connection = (health: 'live' | 'reconnecting'): AdapterEvent => ({
  type: 'connection',
  platform: 'vrchat',
  health
})

/** A new connection starts after `ms`, not sooner. */
async function dialsAgainAfter({ sockets }: Rig, ms: number): Promise<void> {
  const count = sockets.length
  await wait(ms - 1)
  expect(sockets).toHaveLength(count)
  await wait(1)
  expect(sockets).toHaveLength(count + 1)
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(Date.UTC(2026, 8, 9))
  vi.spyOn(Math, 'random').mockReturnValue(0)
})
afterEach(async () => {
  for (const pipeline of running.splice(0)) pipeline.stop()
  await wait(0)
  // Stopped, it leaves nothing behind.
  expect(vi.getTimerCount()).toBe(0)
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('a live connection', () => {
  it('says that it is connecting at once, and when it is open', async () => {
    const r = rig()
    r.pipeline.start()
    // It has not even got what it signs in with yet.
    expect(r.heard.mock.calls).toEqual([[connection('reconnecting')]])
    await wait(0)
    r.sockets[0]!.fire('open')
    expect(r.heard.mock.calls.slice(1)).toEqual([[connection('live')]])
  })

  it('is one, however often it is started', async () => {
    const r = rig()
    r.pipeline.start()
    r.pipeline.start()
    await wait(0)
    expect(r.sockets).toHaveLength(1)
  })

  it('signs in anew each time, after a wait that grows until it held for a minute', async () => {
    const r = rig()
    r.pipeline.start()
    await wait(0)
    for (const delay of [1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000]) {
      r.sockets.at(-1)!.fire('open')
      r.sockets.at(-1)!.fire('close')
      expect(r.heard).toHaveBeenLastCalledWith(connection('live'))
      await dialsAgainAfter(r, delay)
    }
    expect(r.words.slice(0, 3)).toEqual(['word-1', 'word-2', 'word-3'])
    r.sockets.at(-1)!.fire('open')
    await wait(60_000)
    r.sockets.at(-1)!.fire('close')
    await dialsAgainAfter(r, 1_000)
  })

  it('tries again when it cannot even be opened', async () => {
    const r = rig()
    r.open.mockImplementationOnce((word) => {
      throw new Error(`invalid address …?authToken=${word}`)
    })
    r.pipeline.start()
    await dialsAgainAfter(r, 1_000)
    expect(JSON.stringify(r.log.mock.calls)).not.toContain('word-1')
  })

  it('keeps what an error says to itself: it may name the sign-in', async () => {
    const r = rig()
    r.pipeline.start()
    await wait(0)
    r.sockets[0]!.fire('error', new Error('failed at wss://…?authToken=word-1'))
    expect(r.log).toHaveBeenLastCalledWith('warn', 'pipeline: socket error', { errorName: 'Error' })
  })

  it('passes on what it is told, whatever became of the message before', async () => {
    const r = rig()
    r.pipeline.start()
    await wait(0)
    const [socket] = r.sockets
    const say = (frame: unknown): void => socket!.fire('message', JSON.stringify(frame))
    // Nothing counts before it is open.
    say(event)
    socket!.fire('open')
    r.heard.mockClear()
    socket!.fire('message', 'not JSON')
    say(null)
    r.heard.mockImplementationOnce(() => {
      throw new Error('broken')
    })
    say(event)
    socket!.fire('message', Buffer.from(JSON.stringify(event)))
    expect(r.heard.mock.calls).toEqual([[event], [event]])
    socket!.readyState = 2
    say(event)
    expect(r.heard).toHaveBeenCalledTimes(2)
  })

  it('takes a message only while it is open', async () => {
    const r = rig()
    expect(r.pipeline.send(event)).toBe(false)
    r.pipeline.start()
    await wait(0)
    const [socket] = r.sockets
    expect(r.pipeline.send(event)).toBe(false)
    socket!.fire('open')
    expect(r.pipeline.send(event)).toBe(true)
    // `ws` would take this one and drop it without a word.
    socket!.readyState = 2
    expect(r.pipeline.send(event)).toBe(false)
    expect(socket!.sent).toEqual([event])
  })

  it('can be asked to start over by whoever reads its messages', async () => {
    const r = rig()
    r.pipeline.startOver()
    r.pipeline.start()
    await wait(0)
    r.sockets[0]!.fire('open')
    r.pipeline.startOver()
    expect(r.sockets[0]!.close).toHaveBeenCalledOnce()
    await dialsAgainAfter(r, 1_000)
  })
})

describe('a stopped connection', () => {
  it('closes without a word and stays closed', async () => {
    const r = rig()
    r.pipeline.start()
    await wait(0)
    r.sockets[0]!.fire('open')
    const heard = r.heard.mock.calls.length
    r.pipeline.stop()
    expect(r.sockets[0]!.close).toHaveBeenCalledOnce()
    r.sockets[0]!.fire('message', JSON.stringify(event))
    await wait(120_000)
    expect(r.sockets).toHaveLength(1)
    expect(r.heard).toHaveBeenCalledTimes(heard)
  })

  it('does not come back with what it was still waiting for', async () => {
    const r = rig()
    const late = Promise.withResolvers<string>()
    r.prepare.mockReturnValueOnce(late.promise)
    r.pipeline.start()
    await wait(0)
    r.pipeline.stop()
    r.pipeline.start()
    await wait(0)
    late.resolve('late')
    await wait(0)
    expect(r.words).toEqual(['word-1'])
    expect(r.heard.mock.calls).toEqual([[connection('reconnecting')], [connection('reconnecting')]])
  })
})

describe('a connection the platform turned down', () => {
  it.each([
    ['60', 60_000],
    ['Wed, 09 Sep 2026 00:01:30 GMT', 90_000],
    [null, 1_000],
    ['invalid', 1_000]
  ])('with a 429 waits as long as it says (%s), like any request', async (retryAfter, delay) => {
    const r = rig()
    r.pipeline.start()
    await wait(0)
    const [socket] = r.sockets
    socket!.fire('upgrade-rejected', { statusCode: 429, retryAfter })
    socket!.fire('error', new Error('refused'))
    socket!.fire('close')
    await expect(r.admission.acquire({ rejectOnCooldown: true })).rejects.toThrow('slow down')
    await dialsAgainAfter(r, delay)
    // It signs in only once it may.
    expect(r.prepare).toHaveBeenCalledTimes(2)
  })

  it('waits longer when asked to meanwhile, also while it gets what it signs in with', async () => {
    const r = rig()
    const word = Promise.withResolvers<string>()
    r.prepare.mockReturnValueOnce(word.promise)
    r.pipeline.start()
    await wait(0)
    r.admission.rateLimited('60')
    word.resolve('word')
    await wait(30_000)
    r.admission.rateLimited('60')
    await dialsAgainAfter(r, 60_000)
  })

  it('may be told to wait for longer than one timer lasts', async () => {
    const r = rig()
    r.pipeline.start()
    await wait(0)
    const seconds = Math.ceil((MAX_ADMISSION_SLEEP_MS * 2) / 1_000)
    r.sockets[0]!.fire('upgrade-rejected', { statusCode: 429, retryAfter: String(seconds) })
    await dialsAgainAfter(r, seconds * 1_000)
  })

  it('as not signed in tells the owner, and tries again', async () => {
    const r = rig()
    r.pipeline.start()
    await wait(0)
    r.refused.mockImplementationOnce(() => {
      throw new Error('broken')
    })
    for (const [statusCode, delay] of [
      [401, 1_000],
      [403, 2_000],
      [500, 4_000]
    ] as const) {
      r.sockets.at(-1)!.fire('upgrade-rejected', { statusCode, retryAfter: null })
      await dialsAgainAfter(r, delay)
    }
    expect(r.refused.mock.calls).toEqual([[401], [403]])
    expect(r.admission.cooldownRemainingMs).toBe(0)
  })
})

describe('a connection dropped on request', () => {
  it('goes at once and comes back after the usual wait', async () => {
    const r = rig()
    r.pipeline.start()
    await wait(0)
    const [socket] = r.sockets
    socket!.fire('open')
    // The computer slept for an hour, and the connection still looks open.
    await wait(3_600_000)
    r.pipeline.reconnectNow()
    // A dead one would never answer a goodbye.
    expect(socket!.terminate).toHaveBeenCalledOnce()
    expect(socket!.close).not.toHaveBeenCalled()
    await wait(0)
    expect(r.heard).toHaveBeenLastCalledWith(connection('reconnecting'))
    await dialsAgainAfter(r, 1_000)
  })

  it('still waits out a “slow down”', async () => {
    const r = rig()
    r.pipeline.start()
    await wait(0)
    r.sockets[0]!.fire('open')
    await wait(60_000)
    r.admission.rateLimited('30')
    r.pipeline.reconnectNow()
    await dialsAgainAfter(r, 30_000)
  })

  it('is left alone while it connects, waits or is stopped', async () => {
    const r = rig()
    r.pipeline.reconnectNow()
    r.pipeline.start()
    await wait(0)
    r.pipeline.reconnectNow()
    expect(r.sockets[0]!.terminate).not.toHaveBeenCalled()
    r.sockets[0]!.fire('close')
    await wait(500)
    r.pipeline.reconnectNow()
    await dialsAgainAfter(r, 500)
    r.pipeline.stop()
    r.pipeline.reconnectNow()
    await wait(120_000)
    expect(r.sockets).toHaveLength(2)
  })
})
