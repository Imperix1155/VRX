/**
 * What VRX looks up by id in the background to show beside something it has: a
 * world's name, a group's icon, who is in a room. An answer is kept for a while,
 * and one that says nothing for a minute, so that a deleted or private place is
 * not asked for at every live event.
 */
import { isAboutAsking } from './errors'

export const NO_ANSWER_MS = 60_000

/** Most answers one account keeps, and most ids that wait. */
export const LOOKUPS_MAX = 512

/** Lookups on their way at once. The rest wait here, so that the newest go first. */
const AT_ONCE = 4

/** An answer as it is saved for the next launch. */
export interface SavedLookup<T> {
  id: string
  meta: T
  expiresAt: number
}

export interface LookupsOptions<T> {
  /** Asks the platform for one, or null when the reply holds nothing to show. */
  fetch: (id: string) => Promise<T | null>
  freshMs: number
  /** Something new is known about `id`, or, with null, no longer. */
  onAnswer: (id: string, value: T | null) => void
  clock?: () => number
}

/** One account's answers. Whatever still runs when it is put away writes into the old one. */
interface Book<T> {
  answers: Map<string, { value: T | null; expiresAt: number }>
  waiting: string[]
  running: Set<string>
}

const emptyBook = <T>(): Book<T> => ({ answers: new Map(), waiting: [], running: new Set() })

export class Lookups<T> {
  private readonly clock: () => number
  private book = emptyBook<T>()

  constructor(private readonly options: LookupsOptions<T>) {
    this.clock = options.clock ?? Date.now
  }

  /**
   * What the last lookup found, to show: also when it is due to be looked up
   * again, so a name never blinks. Null when there is none, or it failed.
   */
  known(id: string | null): T | null {
    return (id === null ? undefined : this.book.answers.get(id))?.value ?? null
  }

  /** The answer while it is fresh, or undefined when it is to be looked up. */
  peek(id: string): T | null | undefined {
    const answer = this.book.answers.get(id)
    return answer !== undefined && answer.expiresAt > this.clock() ? answer.value : undefined
  }

  /** Looks up those of these ids that have no fresh answer, before any that wait already. */
  want(ids: Iterable<string | null>): void {
    const { book } = this
    const wanted = [...ids].filter((id) => id !== null)
    const due = [...wanted, ...book.waiting].filter(
      (id) => !book.running.has(id) && this.peek(id) === undefined
    )
    book.waiting = [...new Set(due)].slice(0, LOOKUPS_MAX)
    while (book.running.size < AT_ONCE && this.startNext(book));
  }

  /** Every answer there is, oldest first, for the next launch. */
  snapshot(): SavedLookup<T>[] {
    return [...this.book.answers].flatMap(([id, { value, expiresAt }]) =>
      value === null ? [] : [{ id, meta: value, expiresAt }]
    )
  }

  /** Starts over, for an account with what an earlier launch knew. */
  reset(saved: readonly SavedLookup<T>[] = []): void {
    this.book = emptyBook()
    // Saved while the clock was ahead, one would never be looked up again.
    const latest = this.clock() + this.options.freshMs
    for (const { id, meta, expiresAt } of saved) this.keep(id, meta, Math.min(expiresAt, latest))
  }

  private startNext(book: Book<T>): boolean {
    const id = book.waiting.shift()
    if (id === undefined) return false
    book.running.add(id)
    void this.lookUp(book, id)
    return true
  }

  private async lookUp(book: Book<T>, id: string): Promise<void> {
    let value: T | null = null
    let isAnswer = true
    try {
      value = await this.options.fetch(id)
    } catch (error) {
      isAnswer = !isAboutAsking(error)
    }
    book.running.delete(id)
    if (book !== this.book) return
    if (!isAnswer) {
      // VRX may not ask now. The rest waits until somebody wants something again.
      book.waiting.unshift(id)
      return
    }
    const before = this.known(id)
    this.keep(id, value, this.clock() + (value === null ? NO_ANSWER_MS : this.options.freshMs))
    this.startNext(book)
    if (value !== null || before !== null) this.options.onAnswer(id, value)
  }

  /** The oldest answer makes room for a new one. */
  private keep(id: string, value: T | null, expiresAt: number): void {
    const { answers } = this.book
    answers.delete(id)
    answers.set(id, { value, expiresAt })
    if (answers.size > LOOKUPS_MAX) answers.delete(answers.keys().next().value!)
  }
}
