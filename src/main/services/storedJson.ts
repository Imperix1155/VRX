import { readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileSync as replaceFileSync } from 'atomically'
import { app } from 'electron'
import { errorCode } from './errorCode'
import type { JsonFileStorage } from './jsonFile'

/** Nobody else on this computer reads VRX's files. */
const OWNER_ONLY = { mode: 0o600 }

/** `<name>.json` in VRX's own folder. */
export class StoredJson implements JsonFileStorage {
  constructor(readonly name: string) {}

  read(): unknown {
    let text: string
    try {
      // An editor may have put a byte order mark in front.
      text = readFileSync(this.path(), 'utf8').replace(/^\uFEFF/, '')
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return undefined
      throw error
    }
    try {
      return JSON.parse(text) as unknown
    } catch {
      return text
    }
  }

  write(value: object): void {
    const text = JSON.stringify(value, null, '\t')
    try {
      // The new file takes the old one's place in one step, so a crash or a full
      // disk never leaves half a file. Windows may hold a file for a moment (a
      // virus scan); that step is tried again for up to a second.
      replaceFileSync(this.path(), text, OWNER_ONLY)
    } catch (error) {
      // Some Windows folders refuse that step altogether.
      if (errorCode(error) !== 'EXDEV') throw error
      writeFileSync(this.path(), text, OWNER_ONLY)
    }
  }

  setAside(): void {
    renameSync(this.path(), this.path(`.corrupt-${Date.now()}`))
  }

  wasSetAside(): boolean {
    try {
      return readdirSync(app.getPath('userData')).some((file) =>
        file.startsWith(`${this.name}.corrupt-`)
      )
    } catch {
      return false
    }
  }

  private path(suffix = ''): string {
    return join(app.getPath('userData'), `${this.name}${suffix}.json`)
  }
}
