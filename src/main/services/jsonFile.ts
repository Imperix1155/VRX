import type { z } from 'zod'
import { errorCode } from './errorCode'

export type JsonFileLog = (message: string, detail?: string) => void

/** The bytes behind a `JsonFile`: `StoredJson` in the app, memory in tests. */
export interface JsonFileStorage {
  /** The file's name without `.json`, for the log. */
  readonly name: string
  /** The parsed file, `undefined` when there is none, or its text when it is not JSON. */
  read(): unknown
  /** Replaces the whole file. When it throws, the old one is still there. */
  write(value: object): void
  /** Renames a damaged file, never deletes it. Throws when it could not be moved. */
  setAside(): void
  /** Whether a damaged file was set aside, now or in an earlier run. */
  wasSetAside(): boolean
}

/** The format version a file claims, also when its JSON is cut short. */
function claimedVersion(raw: unknown): number {
  const text = typeof raw === 'string' ? raw : JSON.stringify(raw)
  return Number(/"storeFormatVersion"\s*:\s*(\d+)/.exec(text)?.[1] ?? 0)
}

/**
 * One checked JSON file, read once and kept in memory.
 *
 * A file this build can't read (damaged JSON or the wrong shape) is renamed to
 * `<name>.corrupt-<time>.json` and a fresh one starts; otherwise every later
 * write would fail with no way back. A file from a newer build, or one that
 * could not be read at all (I/O, permissions), stays as it is: `read` and
 * `write` throw until it can be read.
 */
export class JsonFile<T extends { storeFormatVersion: number }> {
  private value: T | null = null
  private failed = false

  constructor(
    private readonly storage: JsonFileStorage,
    private readonly schema: z.ZodType<T>,
    /** What a missing file holds, in the newest format this build knows. */
    private readonly empty: T,
    private readonly log: JsonFileLog = () => undefined
  ) {}

  read(): T {
    if (this.value === null) {
      try {
        this.value = this.load()
      } catch (error) {
        // Callers ask again and again; one line says it all.
        if (!this.failed) {
          this.log(`${this.storage.name}: could not read the file; keeping it`, errorCode(error))
        }
        this.failed = true
        throw error
      }
    }
    return this.value
  }

  /** Checks and saves the whole file. What was there stays when this throws. */
  write(next: T): void {
    this.read()
    const value = this.schema.parse(next)
    try {
      this.storage.write(value)
    } catch (error) {
      this.log(`${this.storage.name}: could not save the file`, errorCode(error))
      throw error
    }
    this.value = value
  }

  private load(): T {
    const raw = this.storage.read()
    if (raw === undefined) return this.empty
    const parsed = this.schema.safeParse(raw)
    if (parsed.success) return parsed.data
    if (claimedVersion(raw) > this.empty.storeFormatVersion) {
      throw new Error(`${this.storage.name}: written by a newer version`)
    }
    this.storage.setAside()
    this.log(
      `${this.storage.name}: damaged file kept as ${this.storage.name}.corrupt-*.json; starting fresh`
    )
    return this.empty
  }
}
