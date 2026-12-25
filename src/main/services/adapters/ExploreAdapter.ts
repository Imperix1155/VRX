import type {
  ExploreJoinDenial,
  ExploreRoom,
  ExploreWorld,
  ExploreWorldAbout
} from '@shared/explore'
import type { RequestPriority } from './ApiAdmissionController'
import type { LeasedAdapter } from './IPlatformAdapter'

/** Discovery evidence has no renderer-visible action or selection reference. */
export type ExploreWorldEvidence = Omit<ExploreWorld, 'worldRef'>

/** Main attaches an action only after it has rechecked the retained evidence. */
export interface ExploreRoomEvidence extends Omit<ExploreRoom, 'action'> {
  joinEligibility: 'eligible' | ExploreJoinDenial
}

export interface ExploreWorldDetail {
  world: ExploreWorldEvidence
  roomIds: string[]
  roomsComplete: boolean
  /** Creator, description, tags and capacity from the same response. */
  about?: ExploreWorldAbout
}

export interface ExploreRequestContext {
  /** Fires when the session ends or nobody waits for the answer any more. */
  signal: AbortSignal
  priority: RequestPriority
  /** Called as each request goes out; it throws once Explore has asked enough. */
  begun: () => void
}

/** Public worlds and rooms to discover. It never writes. */
export interface ExploreAdapter extends LeasedAdapter {
  getExploreCandidates(context: ExploreRequestContext): Promise<ExploreWorldEvidence[]>
  getExploreWorld(worldId: string, context: ExploreRequestContext): Promise<ExploreWorldDetail>
  /** The room, or null when the public may not see it. */
  getExploreRoom(
    target: { worldId: string; instanceId: string },
    context: ExploreRequestContext
  ): Promise<ExploreRoomEvidence | null>
}
