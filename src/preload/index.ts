import { contextBridge, ipcRenderer } from 'electron'
import { BRIDGE_CALLS, BRIDGE_EVENTS, type VrxBridge } from '@shared/bridge'
import type { IpcEvents, IpcInvoke, IpcNotifications } from '@shared/ipc'

async function invoke<K extends keyof IpcInvoke>(
  channel: K,
  req: IpcInvoke[K]['req']
): Promise<IpcInvoke[K]['res']> {
  try {
    return (await ipcRenderer.invoke(channel, req)) as IpcInvoke[K]['res']
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message === 'rate_limited' ||
        error.message === `Error invoking remote method '${channel}': Error: rate_limited`)
    ) {
      throw new Error('rate_limited', { cause: error })
    }
    throw error
  }
}

function notify<K extends keyof IpcNotifications>(channel: K, payload: IpcNotifications[K]): void {
  ipcRenderer.send(channel, payload)
}

/** Hands main's payload to the callback as it came: it is main's own, so trusted. */
function subscribe(channel: keyof IpcEvents, callback: (event: never) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: unknown): void =>
    callback(payload as never)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

function mapValues<V, R>(table: Record<string, V>, project: (value: V) => R): Record<string, R> {
  return Object.fromEntries(Object.entries(table).map(([name, value]) => [name, project(value)]))
}

const vrx = {
  ...mapValues(BRIDGE_CALLS, (channel) => (req: never) => invoke(channel, req)),
  ...mapValues(
    BRIDGE_EVENTS,
    (channel) => (callback: (event: never) => void) => subscribe(channel, callback)
  ),
  getAvatar: (url, rendition) =>
    invoke('get-avatar', rendition === undefined ? { url } : { url, rendition }),
  getKeptAvatar: (url, rendition) =>
    invoke(
      'get-avatar',
      rendition === undefined ? { url, keptOnly: true } : { url, rendition, keptOnly: true }
    ),
  notifyRendererHydrated: () => notify('renderer-hydrated', undefined),
  onNavigateToDashboard: (callback) => {
    // Stop buffering: from here the renderer's own listener receives pushes
    // directly (leaving the buffer attached would re-arm the flag on every
    // live push and replay a phantom navigation to a later re-subscriber).
    ipcRenderer.removeListener('navigate-to-dashboard', bufferDashboardNavigation)
    // Deliver a push that arrived before the renderer mounted its listener
    // (React installs it in a passive effect AFTER did-finish-load; a click on
    // a toast for a cold/recreated window would otherwise be lost).
    if (pendingDashboardNavigation !== null) {
      const pending = pendingDashboardNavigation
      pendingDashboardNavigation = null
      callback(pending)
    }
    return subscribe('navigate-to-dashboard', callback)
  }
} as VrxBridge

// Preload runs before the page, so this buffer catches the main-process replay
// fired on did-finish-load; the renderer collects it on first subscription.
let pendingDashboardNavigation: IpcEvents['navigate-to-dashboard'] | null = null
const bufferDashboardNavigation = (
  _event: Electron.IpcRendererEvent,
  payload: IpcEvents['navigate-to-dashboard']
): void => {
  pendingDashboardNavigation = payload
}
ipcRenderer.on('navigate-to-dashboard', bufferDashboardNavigation)

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('vrx', vrx)
  } catch (error) {
    // console (not electron-log) is a deliberate exception here: the sandboxed
    // preload can't load electron-log's node transport, and if the contextBridge
    // itself failed there is no working bridge to route a log over — the devtools
    // console is the only surface that still works in this bootstrap-failure case.
    // eslint-disable-next-line no-console -- the one allowed use; see above
    console.error('[preload] contextBridge failed:', error)
  }
} else {
  // @ts-ignore (non-isolated fallback — development only)
  window.vrx = vrx
}
