/**
 * Main's side of the history lists, for tests and the design guide: the newest
 * of some rows that a request matches. Main's own search
 * (`historyDatabase.ts`) also knows the other names it saved for a friend.
 */
import {
  activityKindsOf,
  type ActivityEntry,
  type ActivityListRequest,
  type HistoryList,
  type HistoryListRequest
} from '@shared/activity'
import type { InstanceVisit } from '@shared/instanceLog'
import type { Platform } from '@shared/types'

function newest<Row extends { platform: Platform }>(
  rows: readonly Row[],
  { platforms, query, count }: HistoryListRequest,
  at: (row: Row) => number,
  textsOf: (row: Row) => ReadonlyArray<string | null | undefined>
): HistoryList<Row> {
  const { text = '', from = -Infinity, to = Infinity } = query ?? {}
  const wanted = text.trim().toLowerCase()
  const matching = rows
    .filter(
      (row) =>
        platforms.includes(row.platform) &&
        at(row) >= from &&
        at(row) <= to &&
        [row.platform, ...textsOf(row)].some((value) => value?.toLowerCase().includes(wanted))
    )
    .sort((a, b) => at(b) - at(a))
  return { rows: matching.slice(0, count), hasMore: matching.length > count }
}

export function activityListOf(
  entries: readonly ActivityEntry[],
  request: ActivityListRequest
): HistoryList<ActivityEntry> {
  const kinds = activityKindsOf(request.filter)
  return newest(
    entries.filter(
      (entry) =>
        (kinds === null || kinds.includes(entry.kind)) &&
        (request.friends === undefined ||
          request.friends.some(
            (friend) =>
              friend.platform === entry.platform && friend.friendId === entry.platformUserId
          ))
    ),
    request,
    (entry) => entry.at,
    (entry) => [entry.displayName, entry.previousName, entry.worldName]
  )
}

export function visitListOf(
  visits: readonly InstanceVisit[],
  request: HistoryListRequest,
  /** The names a search finds a visit by, besides its world's. */
  peopleIn: (visit: InstanceVisit) => readonly string[] = () => []
): HistoryList<InstanceVisit> {
  return newest(
    visits,
    request,
    (visit) => visit.enteredAt,
    (visit) => [visit.worldName, ...peopleIn(visit)]
  )
}
