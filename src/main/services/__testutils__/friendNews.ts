import type { BroadcastAdapterEvent } from '@shared/ipc'
import { FriendLists } from '../friendLists'
import { FriendMoves, type FriendNews } from '../friendMoves'
import { stubPlatformAdapters } from '../adapters/__testutils__/adapterTestKit'

/** What each event means, worked out as the app does it (`adapterWiring.ts`). */
export function friendNews(
  hotThreshold = (): number => 2
): (event: BroadcastAdapterEvent) => FriendNews {
  const lists = new FriendLists(stubPlatformAdapters(), () => undefined)
  const moves = new FriendMoves(hotThreshold)
  return (event) => moves.between(event.platform, lists.consume(event))
}
