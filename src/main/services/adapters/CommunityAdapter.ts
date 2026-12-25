import type {
  CommunityGroup,
  CommunityWorld,
  PersonProfile,
  PersonSummary,
  WorldList
} from '@shared/community'
import type { ExploreWorldEvidence } from './ExploreAdapter'
import type { LeasedAdapter } from './IPlatformAdapter'
import type { ReadList } from './replyFields'

export interface CommunitySearchPage {
  people: PersonSummary[]
  worlds: ExploreWorldEvidence[]
}

/** What VRX looks up about people, worlds and groups when the user asks. It never writes. */
export interface CommunityAdapter extends LeasedAdapter {
  /** One person's profile, or null when the platform has no such person. */
  getProfile(userId: string, lease: AbortSignal): Promise<PersonProfile | null>
  /** Whether the signed-in user blocks them; null when the reply did not say. */
  getBlocked(userId: string, lease: AbortSignal): Promise<boolean | null>
  getProfileWorlds(userId: string, lease: AbortSignal): Promise<ReadList<CommunityWorld>>
  getProfileGroups(userId: string, lease: AbortSignal): Promise<ReadList<CommunityGroup>>
  /** People and worlds matching the text. VRChat asks twice, ChilloutVR once. */
  search(query: string, lease: AbortSignal): Promise<CommunitySearchPage>
  getWorldList(list: WorldList, lease: AbortSignal): Promise<ExploreWorldEvidence[]>
  /** Everyone playing the platform right now. */
  getPlayersOnline(lease: AbortSignal): Promise<number>
  getMyGroups(lease: AbortSignal): Promise<ReadList<CommunityGroup>>
}
