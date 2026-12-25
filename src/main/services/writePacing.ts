/**
 * How fast VRX writes to the user's own accounts. Every write follows a press
 * and is sent once. A press that comes while another write is on its way, or
 * right after it, either waits in line (`WriteLine`) or is refused
 * (`WriteGate`). A write that failed counts like one that went through, so
 * pressing again is never faster.
 */
import type { Platform } from '@shared/types'
import { assertRequestLease, type RequestLease } from './adapters/RequestLease'

/** Runs the tasks of one key in the order they were asked for, one at a time. */
export class Turns<Key> {
  private readonly last = new Map<Key, Promise<unknown>>()

  next<Result>(key: Key, task: () => Promise<Result>): Promise<Result> {
    const turn = (this.last.get(key) ?? Promise.resolve()).then(task)
    const over = turn.catch(() => undefined)
    this.last.set(key, over)
    void over.then(() => {
      if (this.last.get(key) === over) this.last.delete(key)
    })
    return turn
  }
}

/** What a press comes to: an answer with nothing to send, or the one request. */
export type PlannedWrite<Answer> = { answer: Answer } | { send: () => Promise<Answer> }

/** A platform's writes go out one at a time, `spacingMs` apart. */
export class WriteLine extends Turns<Platform> {
  private readonly lastWriteAt = new Map<Platform, number>()

  constructor(
    private readonly spacingMs: number,
    private readonly clock = (): number => performance.now(),
    private readonly sleep = (ms: number): Promise<void> =>
      new Promise((resolve) => setTimeout(resolve, ms))
  ) {
    super()
  }

  /**
   * `plan` decides from what is true at that moment. It is asked at once, so
   * a press with nothing to send has its answer without waiting, and again
   * when the press's turn comes, with nothing awaited before the write goes
   * out: the setting, the friend or what an earlier press changed may be
   * different by then. Rejects, with nothing sent, once the session of `lease`
   * is over.
   */
  async write<Answer>(
    platform: Platform,
    lease: RequestLease,
    plan: () => PlannedWrite<Answer>
  ): Promise<Answer> {
    const decide = (): PlannedWrite<Answer> => {
      assertRequestLease(lease)
      return plan()
    }
    const now = decide()
    if ('answer' in now) return now.answer
    return this.next(platform, async () => {
      const last = this.lastWriteAt.get(platform)
      const wait = last === undefined ? 0 : last + this.spacingMs - this.clock()
      if (wait > 0 && 'send' in decide()) await this.sleep(wait)
      const planned = decide()
      if ('answer' in planned) return planned.answer
      try {
        return await planned.send()
      } finally {
        this.lastWriteAt.set(platform, this.clock())
      }
    })
  }
}

/** One write at a time, then a pause of `pauseMs`. */
export class WriteGate {
  private busy = false
  private endedAt = -Infinity

  constructor(
    private readonly pauseMs: number,
    private readonly clock: () => number
  ) {}

  /** Whether a press comes too early right now. */
  get isClosed(): boolean {
    return this.busy || this.clock() - this.endedAt < this.pauseMs
  }

  async run<Answer>(write: () => Promise<Answer>): Promise<Answer> {
    this.busy = true
    try {
      return await write()
    } finally {
      this.endedAt = this.clock()
      this.busy = false
    }
  }
}
