import type { JsonFileStorage } from '../jsonFile'

/** A `JsonFile`'s bytes in memory. */
export class MemoryJson implements JsonFileStorage {
  readonly name = 'fixture'
  writes = 0
  aside: unknown[] = []
  readError: Error | null = null
  writeError: Error | null = null

  constructor(public value?: unknown) {}

  read(): unknown {
    if (this.readError) throw this.readError
    return structuredClone(this.value)
  }

  write(value: object): void {
    if (this.writeError) throw this.writeError
    this.value = structuredClone(value)
    this.writes += 1
  }

  setAside(): void {
    this.aside.push(this.value)
    this.value = undefined
  }

  wasSetAside(): boolean {
    return this.aside.length > 0
  }
}
