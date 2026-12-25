import { BRIDGE_CALLS, BRIDGE_EVENTS, type VrxBridge } from '@shared/bridge'

/** `window.vrx` with a main that never answers and never pushes, but for the
 *  parts a test gives. */
export function stubBridge(parts: Partial<Record<keyof VrxBridge, unknown>> = {}): VrxBridge {
  const unanswered = (): Promise<never> => new Promise(() => undefined)
  const silent = () => (): void => undefined
  const each = (names: object, method: unknown): object =>
    Object.fromEntries(Object.keys(names).map((name) => [name, method]))
  return {
    ...each(BRIDGE_CALLS, unanswered),
    ...each(BRIDGE_EVENTS, silent),
    getAvatar: unanswered,
    getKeptAvatar: unanswered,
    notifyRendererHydrated: () => undefined,
    onNavigateToDashboard: silent,
    ...parts
  } as VrxBridge
}

/** One of main's push channels: `on` is what the window listens with, `push` is main. */
export function pushChannel<T>(): {
  on: (listener: (payload: T) => void) => () => void
  push: (payload: T) => void
  /** How many places in the window listen right now. */
  listeners: () => number
} {
  const listeners = new Set<(payload: T) => void>()
  return {
    on: (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    push: (payload) => [...listeners].forEach((listener) => listener(payload)),
    listeners: () => listeners.size
  }
}
