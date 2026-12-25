import type { BroadcastAdapterEvent } from '@shared/ipc'
import log from './logger'
import type { FriendLists } from './services/friendLists'

/**
 * Reads a friends list again once its platform is connected again, while no
 * window is open to ask for it (macOS keeps VRX running after its window
 * closes). Until then the next thing a friend does is no news, because nobody
 * knows what they did before it (docs/api-policy.md).
 */
export const rosterCatchUp = (
  friendLists: Pick<FriendLists, 'read'>,
  hasWindow: () => boolean
): { consume: (event: BroadcastAdapterEvent) => void } => ({
  consume: (event) => {
    if (event.type !== 'connection' || event.health !== 'live' || hasWindow()) return
    const { platform } = event
    friendLists.read(platform).catch(() => log.warn('roster catch-up failed', { platform }))
  }
})
