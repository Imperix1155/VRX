import {
  doNotDisturbAfterGames,
  isDoNotDisturbActive,
  type DoNotDisturbChoice
} from '@shared/doNotDisturb'
import type { Platform } from '@shared/types'

/** How often a mute that ends when a game starts looks at the process list. */
export const DO_NOT_DISTURB_GAME_POLL_MS = 5_000

/** One mute being watched: the games seen open so far, null before the first look. */
interface Watch {
  seen: Set<Platform> | null
}

/**
 * While Do not disturb is on and "end when a game starts" is on, watch the
 * local process list. The first look records games that are already open.
 */
export class DoNotDisturbGameWatch {
  private timer: ReturnType<typeof setTimeout> | null = null
  /** Null while nothing is watched. Each mute gets its own, so a process list
   *  still on its way when a mute ended says nothing about the next one. */
  private watch: Watch | null = null

  constructor(
    private readonly options: {
      choice: () => DoNotDisturbChoice
      until: () => number | null
      endOnGameStart: () => boolean
      now: () => number
      /** `fresh` is true for the baseline, which must not reuse a cached list. */
      runningPlatforms: (fresh: boolean) => Promise<ReadonlySet<Platform> | null>
      end: () => void
      intervalMs?: number
    }
  ) {}

  /** Start or stop to match the current settings. Safe to call on every save. */
  sync(): void {
    if (!this.wanted()) {
      this.stop()
      return
    }
    if (this.watch !== null) return
    this.watch = { seen: null }
    void this.tick(this.watch)
  }

  stop(): void {
    this.watch = null
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
  }

  private wanted(): boolean {
    return (
      this.options.endOnGameStart() &&
      isDoNotDisturbActive(this.options.choice(), this.options.until(), this.options.now())
    )
  }

  private async tick(watch: Watch): Promise<void> {
    if (!this.wanted()) {
      this.stop()
      return
    }
    let running: ReadonlySet<Platform> | null
    try {
      running = await this.options.runningPlatforms(watch.seen === null)
    } catch {
      running = null
    }
    if (this.watch !== watch) return
    if (!this.wanted()) {
      this.stop()
      return
    }
    const step = doNotDisturbAfterGames({
      active: true,
      endOnGameStart: true,
      seen: watch.seen,
      running
    })
    if (step.action === 'end') {
      this.stop()
      this.options.end()
      return
    }
    if (step.action === 'baseline' || step.action === 'keep') watch.seen = step.seen
    this.timer = setTimeout(
      () => void this.tick(watch),
      this.options.intervalMs ?? DO_NOT_DISTURB_GAME_POLL_MS
    )
    this.timer.unref?.()
  }
}
