import { app } from 'electron'
import { arch, release } from 'node:os'
import { PerformanceSampler } from '@shared/performance'
import type { AppStatusService } from '../services/appStatus'
import type { LoginItem } from '../services/loginItem'
import { settingsStore } from '../services/settings'
import { startupTiming } from '../services/startupTiming'
import { handle } from './handle'
import { nothing } from './schemas'

/** What VRX and this computer say about VRX itself. Nothing here reaches a platform. */
export function registerStatusHandlers(
  appStatus: Pick<AppStatusService, 'snapshot'>,
  loginItem: Pick<LoginItem, 'status'>
): void {
  handle('get-app-status', nothing, () => appStatus.snapshot())

  // What the operating system has. The choice itself is a setting
  // (`startWithComputer`); main applies it when it is saved.
  handle('get-login-item', nothing, () => loginItem.status())

  const sampler = new PerformanceSampler(
    () =>
      app.getAppMetrics().map(({ pid, type, serviceName, name, memory, cpu }) => ({
        pid,
        type,
        serviceName,
        name,
        workingSetKiB: memory.workingSetSize,
        cumulativeCpuSeconds: cpu.cumulativeCPUUsage ?? null
      })),
    () => ({
      version: app.getVersion(),
      channel: settingsStore.current().updateChannel,
      platform: process.platform,
      arch: arch(),
      osRelease: release(),
      packaged: app.isPackaged,
      mainHeapUsedBytes: process.memoryUsage().heapUsed,
      ...startupTiming.snapshot(),
      sockets: appStatus.snapshot()
    }),
    () => Date.now()
  )
  handle('get-performance', nothing, () => sampler.sample())
}
