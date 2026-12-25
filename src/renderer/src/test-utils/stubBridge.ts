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
