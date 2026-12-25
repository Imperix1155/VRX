interface SharedRead<Answer> {
  /** When the answer arrived; null while the read is still out. */
  at: number | null
  reply: Promise<Answer>
}

/**
 * One read for everyone who asks for the same thing: whoever comes later joins
 * the read that is still out, or takes its answer for `freshMs`. A failed read
 * is never kept.
 */
export class SharedReads<Answer = unknown> {
  private readonly reads = new Map<string, SharedRead<Answer>>()

  constructor(
    private readonly freshMs: number,
    private readonly clock = (): number => performance.now()
  ) {}

  /** Whether `shared` would send nothing for `key`. */
  has(key: string, maxAgeMs = this.freshMs): boolean {
    const read = this.reads.get(key)
    return read !== undefined && (read.at === null || this.clock() - read.at < maxAgeMs)
  }

  /** A running or recent answer for `key`, otherwise a new read. */
  shared(key: string, load: () => Promise<Answer>, maxAgeMs?: number): Promise<Answer> {
    return this.has(key, maxAgeMs) ? this.reads.get(key)!.reply : this.fresh(key, load)
  }

  /** Always a new read (one that comes before a write); later readers may share it. */
  fresh(key: string, load: () => Promise<Answer>): Promise<Answer> {
    for (const old of this.reads.keys()) if (!this.has(old)) this.reads.delete(old)
    const read: SharedRead<Answer> = { at: null, reply: load() }
    this.reads.set(key, read)
    read.reply.then(
      () => {
        read.at = this.clock()
      },
      () => {
        if (this.reads.get(key) === read) this.reads.delete(key)
      }
    )
    return read.reply
  }

  /** Forgets all of it, also what a read that is still out will say. */
  clear(): void {
    this.reads.clear()
  }
}
