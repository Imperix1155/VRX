import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RequestCancelledError } from './adapters/errors'
import type { RequestLease } from './adapters/RequestLease'
import { Turns, WriteGate, WriteLine, type PlannedWrite } from './writePacing'

let now: number
let signedIn: boolean
const lease: RequestLease = {
  generation: 1,
  signal: new AbortController().signal,
  isCurrent: () => signedIn
}
const slept: number[] = []
const clock = (): number => now
const sleep = (ms: number): Promise<void> => {
  slept.push(ms)
  now += ms
  return Promise.resolve()
}

beforeEach(() => {
  now = 1_000
  signedIn = true
  slept.length = 0
})

describe('Turns', () => {
  it('runs the tasks of one key in order, also after one that failed, and other keys beside them', async () => {
    const turns = new Turns<string>()
    const ran: string[] = []
    const first = Promise.withResolvers<void>()
    const failing = turns.next('a', async () => {
      await first.promise
      ran.push('a1')
      throw new Error('no')
    })
    const second = turns.next('a', () => Promise.resolve(ran.push('a2')))
    await turns.next('b', () => Promise.resolve(ran.push('b1')))
    expect(ran).toEqual(['b1'])
    first.resolve()
    await expect(failing).rejects.toThrow('no')
    await expect(second).resolves.toBe(3)
    expect(ran).toEqual(['b1', 'a1', 'a2'])
  })
})

describe('WriteLine', () => {
  it('spaces the writes of a platform, failed ones too, and never those of the other', async () => {
    const line = new WriteLine(2_000, clock, sleep)
    const send = vi.fn(() => Promise.resolve('sent'))
    const failing = (): Promise<string> => Promise.reject(new Error('no'))
    await expect(line.write('vrchat', lease, () => ({ send: failing }))).rejects.toThrow('no')
    now += 500
    await expect(line.write('vrchat', lease, () => ({ send }))).resolves.toBe('sent')
    expect(slept).toEqual([1_500])
    await line.write('chilloutvr', lease, () => ({ send }))
    expect(slept).toEqual([1_500])
  })

  it('asks again after the wait, and sends nothing when the answer changed', async () => {
    const line = new WriteLine(2_000, clock, sleep)
    const send = vi.fn(() => Promise.resolve('sent'))
    await line.write('vrchat', lease, () => ({ send }))
    const answers: Array<PlannedWrite<string>> = [{ send }, { send }, { answer: 'no friend' }]
    const plan = vi.fn(() => answers.shift()!)
    await expect(line.write('vrchat', lease, plan)).resolves.toBe('no friend')
    expect(slept).toEqual([2_000])
    expect(send).toHaveBeenCalledOnce()
  })

  it('sends nothing for a session that is over by the time its turn comes', async () => {
    const line = new WriteLine(2_000, clock, (ms) => {
      signedIn = false
      return sleep(ms)
    })
    const send = vi.fn(() => Promise.resolve('sent'))
    await line.write('vrchat', lease, () => ({ send }))
    for (const waits of [true, false]) {
      await expect(
        line.write('vrchat', lease, () => ({ send })),
        String(waits)
      ).rejects.toThrow(RequestCancelledError)
    }
    expect(send).toHaveBeenCalledOnce()
    expect(slept).toEqual([2_000])
  })

  it('spends no wait on a press with nothing to send', async () => {
    const line = new WriteLine(2_000, clock, sleep)
    const send = vi.fn(() => Promise.resolve('sent'))
    await line.write('vrchat', lease, () => ({ send }))
    const plan = vi.fn(() => ({ answer: 'already' }))
    await expect(line.write('vrchat', lease, plan)).resolves.toBe('already')
    expect(plan).toHaveBeenCalledOnce()
    expect(slept).toEqual([])
  })
})

describe('WriteGate', () => {
  it('is closed while a write is out and for a pause after its answer, a failure too', async () => {
    const gate = new WriteGate(5_000, clock)
    expect(gate.isClosed).toBe(false)
    const out = Promise.withResolvers<void>()
    const write = gate.run(() => out.promise)
    now += 60_000
    expect(gate.isClosed).toBe(true)
    out.reject(new Error('no'))
    await expect(write).rejects.toThrow('no')
    now += 4_999
    expect(gate.isClosed).toBe(true)
    now += 1
    expect(gate.isClosed).toBe(false)
  })
})
