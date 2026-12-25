import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { PerformanceSnapshot } from '@shared/performance'
import type { LoginItemStatus } from '@shared/ipc'
import { ask, getAppMetrics } from './__testutils__/ipcTestKit'
import { registerStatusHandlers } from './status'

vi.mock('node:os', () => ({ arch: () => 'x64', release: () => '6.12.113' }))
vi.mock('../services/settings', () => ({
  settingsStore: { current: () => ({ updateChannel: 'beta' }) }
}))
vi.mock('../services/startupTiming', () => ({
  startupTiming: { snapshot: () => ({ windowReadyMs: 800, firstRenderMs: 900 }) }
}))

const sockets = { vrchat: 'live', chilloutvr: 'reconnecting' } as const
const loginItem = vi.fn<() => LoginItemStatus>()
/** What Electron says of one renderer. */
const renderer = (cumulativeCPUUsage: number | undefined, workingSetSize: number): object => ({
  pid: 10,
  type: 'Tab',
  serviceName: 'Network Service',
  cpu: { cumulativeCPUUsage },
  memory: { workingSetSize }
})
const measure = async (): Promise<PerformanceSnapshot> =>
  (await ask('get-performance')) as PerformanceSnapshot

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  registerStatusHandlers({ snapshot: () => sockets }, { status: loginItem })
})
afterEach(() => {
  vi.useRealTimers()
})

it('says how the two connections are', async () => {
  expect(await ask('get-app-status')).toBe(sockets)
})

it.each(['on', 'off', 'unavailable'] as const)(
  'says in one word whether the computer starts VRX: %s',
  async (word) => {
    loginItem.mockReturnValue(word)
    expect(await ask('get-login-item')).toBe(word)
  }
)

it('reports memory in KiB, and processor time from the second reading on', async () => {
  getAppMetrics.mockReturnValue([renderer(4, 1536)])
  const first = await measure()
  expect(first).toMatchObject({
    version: '1.2.3',
    channel: 'beta',
    arch: 'x64',
    osRelease: '6.12.113',
    packaged: true,
    windowReadyMs: 800,
    firstRenderMs: 900,
    totalWorkingSetKiB: 1536,
    cpuIntervalMs: null,
    sockets
  })
  expect(first.processes).toEqual([
    { pid: 10, kind: 'renderer', name: 'Network Service', workingSetKiB: 1536, cpuPercent: null }
  ])

  vi.advanceTimersByTime(2_000)
  getAppMetrics.mockReturnValue([renderer(4.5, 2048)])
  const second = await measure()
  expect(second).toMatchObject({ totalWorkingSetKiB: 2048, cpuIntervalMs: 2_000 })
  expect(second.processes[0]!.cpuPercent).toBe(25)
})

it('has no processor time while Electron gives none', async () => {
  getAppMetrics.mockReturnValue([renderer(undefined, 1)])
  await measure()
  vi.advanceTimersByTime(2_000)
  expect((await measure()).processes[0]!.cpuPercent).toBeNull()
})
