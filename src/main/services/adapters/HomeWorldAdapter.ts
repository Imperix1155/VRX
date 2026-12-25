import type { LeasedAdapter } from './IPlatformAdapter'

export interface HomeWorldAdapter extends LeasedAdapter {
  /** Makes a world the signed-in account's home: one write for one press. */
  setHomeWorld(worldId: string, lease: AbortSignal): Promise<void>
}
