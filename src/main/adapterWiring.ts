import type { BroadcastAdapterEvent } from '@shared/ipc'
import type { AdapterEvent } from '@shared/types'

import log from './logger'
import type { FriendLists } from './services/friendLists'
import { NO_NEWS, type FriendMoves, type FriendNews } from './services/friendMoves'

export interface AdapterEventSource {
  subscribe: (listener: (event: AdapterEvent) => void) => () => void
}

interface AdapterWiringOptions {
  sources: readonly AdapterEventSource[]
  /** Hears every event: inbox changes, plus friend adds that settle a request. */
  inbox: { consume: (event: AdapterEvent) => void }
  /** The friends lists, and what friends did on them, for everyone below. */
  friendLists: Pick<FriendLists, 'consume'>
  friendMoves: Pick<FriendMoves, 'between'>
  /**
   * Everyone else, by the name a failure is logged under, in the order they
   * hear each event. Inbox changes carry no presence or roster data, so none
   * of these gets them.
   */
  consumers: Readonly<
    Record<string, { consume: (event: BroadcastAdapterEvent, news: FriendNews) => void }>
  >
}

function formatConsumerError(err: unknown): string {
  // Total by construction: String() itself can throw for hostile values
  // (null-prototype objects, throwing toString/Symbol.toPrimitive) — and a
  // throw HERE would escape the guard and reinstate the exact defect this
  // module exists to prevent.
  try {
    return err instanceof Error ? err.message : String(err)
  } catch {
    return '[unformattable error]'
  }
}

function runConsumerSafely(name: string, eventType: string, run: () => void): void {
  try {
    run()
  } catch (err) {
    // The failure report must never become a failure itself: a throwing log
    // transport would escape this catch and block the remaining consumers —
    // the exact defect this guard exists to prevent. Nothing left to log with,
    // so the inner catch swallows.
    try {
      log.warn('adapter event consumer failed', {
        consumer: name,
        eventType,
        error: formatConsumerError(err)
      })
    } catch {
      /* intentionally empty */
    }
  }
}

export function wireAdapterEvents({
  sources,
  inbox,
  friendLists,
  friendMoves,
  consumers
}: AdapterWiringOptions): () => void {
  const handleAdapterEvent = (event: AdapterEvent): void => {
    runConsumerSafely('inbox', event.type, () => inbox.consume(event))
    if (event.type === 'inbox') return
    let news = NO_NEWS
    runConsumerSafely('friendLists', event.type, () => {
      news = friendMoves.between(event.platform, friendLists.consume(event))
    })
    for (const [name, consumer] of Object.entries(consumers)) {
      runConsumerSafely(name, event.type, () => consumer.consume(event, news))
    }
  }

  const unsubscribes = sources.map((source) => source.subscribe(handleAdapterEvent))
  return (): void => {
    for (const unsubscribe of unsubscribes) unsubscribe()
  }
}
