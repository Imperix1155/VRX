import { readFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import Store from 'electron-store'
import type { JsonFileStorage } from './jsonFile'

/** `<name>.json` in VRX's own folder, written through electron-store (whole file, atomic). */
export class StoredJson implements JsonFileStorage {
  private store: Store<Record<string, unknown>> | null = null

  constructor(readonly name: string) {}

  read(): unknown {
    try {
      return this.open().store
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
      return readFileSync(this.path(), 'utf8')
    }
  }

  write(value: object): void {
    this.open().store = { ...value }
  }

  setAside(): void {
    renameSync(
      this.path(),
      join(app.getPath('userData'), `${this.name}.corrupt-${Date.now()}.json`)
    )
    this.store = null
  }

  private path(): string {
    return join(app.getPath('userData'), `${this.name}.json`)
  }

  private open(): Store<Record<string, unknown>> {
    this.store ??= new Store<Record<string, unknown>>({
      name: this.name,
      accessPropertiesByDotNotation: false,
      configFileMode: 0o600
    })
    return this.store
  }
}
