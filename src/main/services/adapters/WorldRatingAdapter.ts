import type { WorldRating, WorldRatingValue } from '@shared/worldRating'
import type { LeasedAdapter } from './IPlatformAdapter'

/**
 * The signed-in user's own rating of a world, on VRChat only. A read follows
 * an opened world, a write a press on Like or Dislike.
 */
export interface WorldRatingAdapter extends LeasedAdapter {
  getWorldRating(worldId: string, lease: AbortSignal): Promise<WorldRating>
  setWorldRating(worldId: string, value: WorldRatingValue, lease: AbortSignal): Promise<WorldRating>
  deleteWorldRating(worldId: string, lease: AbortSignal): Promise<WorldRating>
}
