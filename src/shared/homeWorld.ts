/**
 * Set home world: one user-pressed write that makes a world the signed-in
 * account's home on its own platform. The renderer names the world by the
 * Explore reference main issued; main keeps the platform's world ID.
 *
 * ⚠️ Pure values and types — bundled into the sandboxed renderer.
 */
import type { Platform } from './types'

/** Spacing between two home-world changes on one platform (a human-paced action). */
export const HOME_WORLD_COOLDOWN_MS = 5_000

export type SetHomeWorldFailure =
  | 'not-authenticated'
  /** The world reference expired or never came from main. */
  | 'unknown-world'
  | 'cooldown'
  | 'rate-limited'
  | 'failed'

export type SetHomeWorldResult =
  { ok: true; platform: Platform; worldId: string } | { ok: false; reason: SetHomeWorldFailure }
