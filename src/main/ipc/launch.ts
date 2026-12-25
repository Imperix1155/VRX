import { app, shell } from 'electron'
import { arch, release } from 'node:os'
import { dirname } from 'node:path'
import { z } from 'zod'
import log, { getLogFilePath } from '../logger'
import { buildBugReportUrl } from '../services/bugReport'
import type { GameLauncher } from '../services/gameLauncher'
import type { VrOverlayAlerts } from '../vrOverlayAlerts'
import { handle } from './handle'
import { nothing, platformRequest } from './schemas'
import { isAllowedUrl } from './url-allowlist'

/** A second press this soon after the first opens nothing more (a double click). */
export const OPEN_REPEAT_MS = 2_000

const linkRequest = z.strictObject({ url: z.string().refine(isAllowedUrl) })

function oncePerDoubleClick(open: () => Promise<void>): () => Promise<void> {
  let openedAt = -Infinity
  return async () => {
    const now = performance.now()
    if (now - openedAt < OPEN_REPEAT_MS) return
    openedAt = now
    try {
      await open()
    } catch (error) {
      openedAt = -Infinity
      throw error
    }
  }
}

/** Presses that reach another program: the browser, the file manager, a game, a VR overlay. */
export function registerLaunchHandlers(
  games: Pick<GameLauncher, 'start'>,
  vrAlerts: Pick<VrOverlayAlerts, 'test'>
): void {
  handle('open-url', linkRequest, ({ url }) => shell.openExternal(url))

  handle(
    'open-logs-folder',
    nothing,
    oncePerDoubleClick(async () => {
      const logFile = getLogFilePath()
      if (logFile === '') throw new Error('Log file unavailable')
      const failure = await shell.openPath(dirname(logFile))
      if (failure !== '') throw new Error('Could not open logs folder')
    })
  )

  // Main builds the whole link from its own facts.
  handle(
    'open-bug-report',
    nothing,
    oncePerDoubleClick(async () => {
      const url = buildBugReportUrl({
        version: app.getVersion(),
        platform: process.platform,
        release: release(),
        arch: arch(),
        packaged: app.isPackaged,
        portable: !!process.env.PORTABLE_EXECUTABLE_DIR,
        appImage: !!process.env.APPIMAGE
      })
      if (!isAllowedUrl(url)) throw new Error('URL not allowed')
      await shell.openExternal(url)
    })
  )

  // Quick launch: start a game without joining anyone. Main owns the link and
  // whether to open it.
  handle('launch-game', platformRequest, async ({ platform }) => {
    const result = await games.start(platform)
    if (!result.ok) log.warn('game launch denied', { platform, reason: result.reason })
    return result
  })

  // Main writes the test alert and owns where it goes.
  handle('test-vr-alert', nothing, async () => {
    try {
      await vrAlerts.test()
      return { ok: true }
    } catch {
      return { ok: false, reason: 'failed' }
    }
  })
}
