import { z } from 'zod'
import type { ExploreService } from '../services/exploreService'
import type { HomeWorldService } from '../services/homeWorldService'
import type { WorldRatingService } from '../services/worldRatingService'
import { handle } from './handle'
import { exploreRef, joinMode, platform } from './schemas'

const listRequest = z.strictObject({
  platform,
  reason: z.enum(['snapshot', 'automatic', 'manual'])
})
const world = { platform, worldRef: exploreRef }
const worldRequest = z.strictObject(world)
const readRequest = z.strictObject({ ...world, reason: z.enum(['snapshot', 'open', 'manual']) })
const joinRequest = z.strictObject({ platform, selectionRef: exploreRef, mode: joinMode })
const ratingRequest = z.strictObject({ ...world, value: z.enum(['like', 'dislike']).nullable() })

/** Renderer provides opaque selections. Main retains all upstream identifiers and authority. */
export function registerExploreHandlers(service: ExploreService): void {
  handle('set-explore-active', z.strictObject({ platforms: z.array(platform).max(2) }), (page) =>
    service.setActive([...new Set(page.platforms)])
  )
  handle('get-explore', listRequest, ({ platform, reason }) =>
    service.getSnapshot(platform, reason)
  )
  handle('get-explore-world', readRequest, ({ platform, worldRef, reason }) =>
    service.getWorld(platform, worldRef, reason)
  )
  handle('cancel-explore-world', worldRequest, ({ platform, worldRef }) =>
    service.cancelWorld(platform, worldRef)
  )
  handle('get-explore-image', worldRequest, ({ platform, worldRef }) =>
    service.getImage(platform, worldRef)
  )
  handle('join-explore-room', joinRequest, ({ platform, selectionRef, mode }) =>
    service.joinRoom(platform, selectionRef, mode)
  )
}

/** "Set as home world": the renderer names a world only by main's Explore reference. */
export function registerHomeWorldHandler(service: HomeWorldService): void {
  handle('set-home-world', worldRequest, ({ platform, worldRef }) =>
    service.setHomeWorld(platform, worldRef)
  )
}

/** The user's own rating of a world, named by the same reference. */
export function registerWorldRatingHandlers(service: WorldRatingService): void {
  handle('get-world-rating', worldRequest, ({ platform, worldRef }) =>
    service.getWorldRating(platform, worldRef)
  )
  handle('set-world-rating', ratingRequest, ({ platform, worldRef, value }) =>
    service.setWorldRating(platform, worldRef, value)
  )
}
