import { useEffect, useState } from 'react'
import type { UpdaterSnapshot } from '@shared/ipc'

const DEFAULT_STATE: UpdaterSnapshot = {
  state: 'idle',
  currentVersion: __APP_VERSION__,
  availableVersion: null,
  progressPercent: 0,
  failure: null
}

/**
 * Live updater state + actions (VRX-113): the current snapshot on mount, then
 * main's pushes, and the check, download and install actions. A rejected action
 * (rate limit, missing service) never throws; it sets `actionFailed` until the
 * next action or state push, because main sends no state change for a refused
 * call.
 */
export function useUpdater(): {
  state: UpdaterSnapshot
  check: () => Promise<void>
  download: () => Promise<void>
  install: () => Promise<void>
  actionFailed: boolean
} {
  const [state, setState] = useState<UpdaterSnapshot>(DEFAULT_STATE)
  const [actionFailed, setActionFailed] = useState(false)

  useEffect(() => {
    // A push is newer than the first answer.
    let pushed = false
    void window.vrx.getUpdaterState().then(
      (snapshot) => {
        if (!pushed) setState(snapshot)
      },
      () => undefined
    )
    return window.vrx.onUpdaterStateChanged((snapshot) => {
      pushed = true
      setState(snapshot)
      setActionFailed(false)
    })
  }, [])

  const run = async (action: () => Promise<unknown>): Promise<void> => {
    setActionFailed(false)
    try {
      await action()
    } catch {
      setActionFailed(true)
    }
  }

  return {
    state,
    check: () => run(() => window.vrx.checkForUpdates()),
    download: () => run(() => window.vrx.downloadUpdate()),
    install: () => run(() => window.vrx.installUpdate()),
    actionFailed
  }
}
