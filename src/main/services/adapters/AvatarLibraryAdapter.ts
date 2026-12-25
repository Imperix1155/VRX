import type { AvatarItem } from '@shared/avatarLibrary'
import type { LeasedAdapter } from './IPlatformAdapter'
import type { ReadList } from './replyFields'

/** The user's own avatars. Each call follows something they did. */
export interface AvatarLibraryAdapter extends LeasedAdapter {
  getOwnAvatars(lease: AbortSignal): Promise<ReadList<AvatarItem>>
  /** The worn avatar, or null when the platform names none. */
  getCurrentAvatar(lease: AbortSignal): Promise<AvatarItem | null>
  getAvatarDetails(avatarId: string, lease: AbortSignal): Promise<AvatarItem>
  /** Puts the avatar on. */
  switchAvatar(avatarId: string, lease: AbortSignal): Promise<void>
}
