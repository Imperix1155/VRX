import type { OwnProfile, OwnProfileChanges } from '@shared/ownProfile'
import type { LeasedAdapter } from './IPlatformAdapter'

/** The signed-in user's own profile: read when its editor opens, written on Save. */
export interface OwnProfileAdapter extends LeasedAdapter {
  getOwnProfile(lease: AbortSignal): Promise<OwnProfile>
  /** Sends only `changes`, which the service has checked. */
  saveOwnProfile(changes: OwnProfileChanges, lease: AbortSignal): Promise<void>
}
