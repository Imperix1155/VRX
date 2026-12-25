import { describe, expect, it, vi } from 'vitest'
import type { Platform } from '@shared/types'
import { DO_NOT_DISTURB_MS } from '@shared/doNotDisturb'
import { RunningGames } from './services/gameHandoff'
import { DoNotDisturbGameWatch } from './doNotDisturbWatch'

const NOW = 1_700_000_000_000

describe('DoNotDisturbGameWatch', () => {
  it('does not end a mute for a game that was already running, and ends when one starts', async () => {
    const end = vi.fn()
    let releaseSecond: () => void = () => undefined
    const second = new Promise<void>((resolve) => {
      releaseSecond = resolve
    })
    let calls = 0
    const watch = new DoNotDisturbGameWatch({
      choice: () => '1h',
      until: () => NOW + DO_NOT_DISTURB_MS['1h'],
      endOnGameStart: () => true,
      now: () => NOW,
      runningPlatforms: async () => {
        calls += 1
        if (calls === 1) return new Set<Platform>(['vrchat'])
        await second
        return new Set<Platform>(['vrchat', 'chilloutvr'])
      },
      end,
      intervalMs: 1
    })

    watch.sync()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(calls).toBeGreaterThanOrEqual(2)
    expect(end).not.toHaveBeenCalled()

    releaseSecond()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(end).toHaveBeenCalledTimes(1)
    watch.stop()
  })

  it('treats a failed process check as unknown, so the same game does not look newly started', async () => {
    const end = vi.fn()
    const reads: Array<ReadonlySet<Platform> | null> = [
      new Set(['vrchat']),
      null,
      new Set(['vrchat'])
    ]
    let calls = 0
    const watch = new DoNotDisturbGameWatch({
      choice: () => 'until-off',
      until: () => null,
      endOnGameStart: () => true,
      now: () => NOW,
      runningPlatforms: () => {
        const read = reads[Math.min(calls, reads.length - 1)] ?? null
        calls += 1
        return Promise.resolve(read)
      },
      end,
      intervalMs: 1
    })
    watch.sync()
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(calls).toBeGreaterThanOrEqual(3)
    expect(end).not.toHaveBeenCalled()
    watch.stop()
  })

  it('ends when a game that was open at first has stopped and starts again', async () => {
    const end = vi.fn()
    const reads = [
      new Set<Platform>(['vrchat']),
      new Set<Platform>(),
      new Set<Platform>(['vrchat'])
    ]
    const runningPlatforms = vi.fn(() => Promise.resolve(reads.shift() ?? null))
    const watch = new DoNotDisturbGameWatch({
      choice: () => 'until-off',
      until: () => null,
      endOnGameStart: () => true,
      now: () => NOW,
      runningPlatforms,
      end,
      intervalMs: 1
    })
    watch.sync()
    await vi.waitFor(() => expect(end).toHaveBeenCalledTimes(1))
    expect(runningPlatforms).toHaveBeenCalledTimes(3)
    watch.stop()
  })

  it('does not treat the first successful list after a failure as a game start', async () => {
    const end = vi.fn()
    const reads: Array<ReadonlySet<Platform> | null> = [null, new Set(['vrchat'])]
    let calls = 0
    const watch = new DoNotDisturbGameWatch({
      choice: () => 'until-off',
      until: () => null,
      endOnGameStart: () => true,
      now: () => NOW,
      runningPlatforms: () => {
        const read = reads[Math.min(calls, reads.length - 1)] ?? null
        calls += 1
        return Promise.resolve(read)
      },
      end,
      intervalMs: 1
    })
    watch.sync()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(calls).toBeGreaterThanOrEqual(2)
    expect(end).not.toHaveBeenCalled()
    watch.stop()
  })

  it('baselines from a fresh process list, not a cache taken before the game started', async () => {
    let now = 0
    const list = vi
      .fn<() => Promise<string[] | null>>()
      .mockResolvedValueOnce([])
      .mockResolvedValue(['vrchat.exe'])
    const games = new RunningGames(list, () => now)
    await games.runningPlatforms()
    now = 500
    const end = vi.fn()
    const watch = new DoNotDisturbGameWatch({
      choice: () => 'until-off',
      until: () => null,
      endOnGameStart: () => true,
      now: () => NOW,
      runningPlatforms: (fresh) => {
        if (!fresh) now += 5_000
        return games.runningPlatforms({ fresh })
      },
      end,
      intervalMs: 1
    })
    watch.sync()
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(list.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(end).not.toHaveBeenCalled()
    watch.stop()
  })

  it('leaves a new mute alone when a list from the mute before it answers', async () => {
    let choice: 'until-off' | 'off' = 'until-off'
    const answers: Array<(running: ReadonlySet<Platform>) => void> = []
    const end = vi.fn()
    const watch = new DoNotDisturbGameWatch({
      choice: () => choice,
      until: () => null,
      endOnGameStart: () => true,
      now: () => NOW,
      runningPlatforms: () => new Promise((resolve) => answers.push(resolve)),
      end,
      intervalMs: 1
    })
    watch.sync()
    choice = 'off'
    watch.sync()
    choice = 'until-off'
    watch.sync()
    expect(answers).toHaveLength(2)

    // VRChat opened in between: only the second look can know.
    answers[0]!(new Set())
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(answers).toHaveLength(2)
    answers[1]!(new Set(['vrchat']))
    await vi.waitFor(() => expect(answers).toHaveLength(3))
    answers[2]!(new Set(['vrchat']))
    await vi.waitFor(() => expect(answers).toHaveLength(4))
    expect(end).not.toHaveBeenCalled()

    answers[3]!(new Set(['vrchat', 'chilloutvr']))
    await vi.waitFor(() => expect(end).toHaveBeenCalledTimes(1))
    watch.stop()
  })

  it('starts over for a new timed mute when the last one ran out between two looks', async () => {
    let now = NOW
    let until = NOW + 1_000
    const running = new Set<Platform>()
    const end = vi.fn()
    const runningPlatforms = vi.fn(() => Promise.resolve(new Set(running)))
    const watch = new DoNotDisturbGameWatch({
      choice: () => '1h',
      until: () => until,
      endOnGameStart: () => true,
      now: () => now,
      runningPlatforms,
      end,
      intervalMs: 5
    })
    watch.sync()
    await vi.waitFor(() => expect(runningPlatforms).toHaveBeenCalledTimes(1))
    // A save that leaves the mute alone does not start it over.
    watch.sync()
    expect(runningPlatforms).toHaveBeenCalledTimes(1)

    now = until + 1
    running.add('vrchat')
    until = now + 1_000
    watch.sync()
    expect(runningPlatforms).toHaveBeenLastCalledWith(true)
    await vi.waitFor(() => expect(runningPlatforms.mock.calls.length).toBeGreaterThan(3))
    expect(end).not.toHaveBeenCalled()
    running.add('chilloutvr')
    await vi.waitFor(() => expect(end).toHaveBeenCalledTimes(1))
    watch.stop()
  })

  it('stays quiet when ending on game start is off', async () => {
    const end = vi.fn()
    const running = vi.fn(() => Promise.resolve(new Set<Platform>(['vrchat'])))
    const watch = new DoNotDisturbGameWatch({
      choice: () => 'until-off',
      until: () => null,
      endOnGameStart: () => false,
      now: () => NOW,
      runningPlatforms: running,
      end
    })
    watch.sync()
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(running).not.toHaveBeenCalled()
    expect(end).not.toHaveBeenCalled()
  })
})
