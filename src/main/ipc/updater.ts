import { getUpdaterService, getUpdaterSnapshot, initAutoUpdater } from '../updater'
import { handle } from './handle'
import { nothing } from './schemas'

/** Thin wiring over `updater.ts`, which owns the states, the pushes and the consent. */
export function registerUpdaterHandlers(): void {
  handle('updater:get-state', nothing, () => getUpdaterSnapshot())
  // A manual check can arrive before the deferred launch check has loaded the
  // updater; it starts that same shared load. Download and install need state
  // only a loaded service can reach, so they keep the loaded-service guard.
  handle('updater:check', nothing, async () => (await initAutoUpdater()).check())
  handle('updater:download', nothing, () => getUpdaterService().download())
  handle('updater:install', nothing, () => getUpdaterService().install())
}
