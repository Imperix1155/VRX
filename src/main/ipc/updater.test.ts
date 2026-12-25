import { beforeEach, expect, it, vi } from 'vitest'
import { ask } from './__testutils__/ipcTestKit'
import { registerUpdaterHandlers } from './updater'

const service = vi.hoisted(() => ({ check: vi.fn(), download: vi.fn(), install: vi.fn() }))
vi.mock('../updater', () => ({
  getUpdaterService: () => service,
  getUpdaterSnapshot: () => ({ state: 'idle' }),
  initAutoUpdater: () => Promise.resolve(service)
}))

beforeEach(() => {
  vi.clearAllMocks()
  registerUpdaterHandlers()
})

it('answers with the updater’s state', async () => {
  expect(await ask('updater:get-state')).toEqual({ state: 'idle' })
})

it.each([
  ['updater:check', service.check],
  ['updater:download', service.download],
  ['updater:install', service.install]
] as const)('%s does only that', async (channel, step) => {
  await ask(channel)
  expect(step).toHaveBeenCalledOnce()
  const calls = Object.values(service).reduce((sum, method) => sum + method.mock.calls.length, 0)
  expect(calls).toBe(1)
})
