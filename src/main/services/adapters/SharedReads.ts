/**
 * How long one person's `/users/{id}` answer serves the next reader: the same
 * 30 s under which a Refresh press treats a community answer as new.
 */
export const USER_READ_SHARE_MS = 30_000

/** Answers one session keeps. */
const MAX_KEPT = 50

interface SharedRead<Answer> {
  generation: number
  /** When the answer arrived; null while the read is still out. */
  at: number | null
  reply: Promise<Answer>
}

/**
 * One read for everyone who asks for the same thing within `freshMs`: whoever
 * comes later joins the read that is still out, or takes its answer. Answers
 * belong to one session generation, and a failed read is never kept.
 */
export class SharedReads<Answer = unknown> {
  private readonly reads = new Map<string, SharedRead<Answer>>()

  constructor(
    private readonly freshMs: number,
    private readonly clock = (): number => performance.now()
  ) {}

  /** A running or recent answer for `key`, otherwise a new read. */
  shared(generation: number, key: string, load: () => Promise<Answer>): Promise<Answer> {
    const read = this.reads.get(key)
    if (
      read?.generation === generation &&
      (read.at === null || this.clock() - read.at < this.freshMs)
    ) {
      return read.reply
    }
    return this.fresh(generation, key, load)
  }

  /** Always a new read (one that comes before a write); later readers may share it. */
  fresh(generation: number, key: string, load: () => Promise<Answer>): Promise<Answer> {
    const read: SharedRead<Answer> = { generation, at: null, reply: load() }
    this.reads.delete(key)
    this.reads.set(key, read)
    while (this.reads.size > MAX_KEPT) this.reads.delete(this.reads.keys().next().value!)
    read.reply.then(
      () => {
        if (this.reads.get(key) === read) read.at = this.clock()
      },
      () => {
        if (this.reads.get(key) === read) this.reads.delete(key)
      }
    )
    return read.reply
  }

  /** Forgets all of it, and what a read that is still out will say. */
  clear(): void {
    this.reads.clear()
  }
}
