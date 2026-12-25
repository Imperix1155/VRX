/**
 * VRCX's own database, read for "Use my sign-in from VRCX" and "Bring in from
 * VRCX". VRCX's files are only ever read: the database is copied into a folder
 * of VRX's own, the copy is opened, and the copy goes again.
 */
import type { BigIntStats } from 'node:fs'
import { copyFile, lstat, mkdir, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { isDeepStrictEqual } from 'node:util'
import log from '../logger'
import { errorCode } from './errorCode'

/** The largest VRCX database VRX copies. */
const MAX_DATABASE_BYTES = 4 * 1024 ** 3

/**
 * Run one read against VRCX's database as it was a moment ago. `busy`: VRCX is
 * open and has changes it has not finished saving. `unavailable`: there is no
 * database VRX can use, or the read threw.
 */
export type ReadVrcx = <T>(
  read: (vrcx: DatabaseSync) => T | Promise<T>
) => Promise<{ ok: true; value: T } | { ok: false; reason: 'busy' | 'unavailable' }>

class VrcxIsOpenError extends Error {}

/** What says whether VRCX's database changed. Throws when VRCX has it open. */
async function sourceState(
  path: string
): Promise<Pick<BigIntStats, 'dev' | 'ino' | 'size' | 'mtimeNs' | 'ctimeNs'>> {
  // SQLite looks for a database's side files next to the real file, so behind
  // a link VRX could not tell whether VRCX has it open.
  const folder = await lstat(dirname(path))
  const file = await lstat(path, { bigint: true })
  if (!folder.isDirectory() || !file.isFile() || file.nlink !== 1n) {
    throw new Error('a link, or not a file')
  }
  // A side file with content holds changes the database itself does not.
  for (const suffix of ['-wal', '-shm', '-journal']) {
    const sideFile = await lstat(`${path}${suffix}`).catch((error: unknown) => {
      if (errorCode(error) === 'ENOENT') return null
      throw error
    })
    if (sideFile !== null && sideFile.size > 0) throw new VrcxIsOpenError()
  }
  const { dev, ino, size, mtimeNs, ctimeNs } = file
  return { dev, ino, size, mtimeNs, ctimeNs }
}

export function createVrcxReader(paths: { database: string; copyFolder: string }): ReadVrcx {
  const copy = join(paths.copyFolder, 'VRCX.sqlite3')
  const removeCopy = (): Promise<void> =>
    // A virus scanner may hold the new file for a moment.
    rm(paths.copyFolder, { recursive: true, force: true, maxRetries: 5 })

  const readCopy: ReadVrcx = async (read) => {
    try {
      const before = await sourceState(paths.database)
      if (before.size > MAX_DATABASE_BYTES) return { ok: false, reason: 'unavailable' }
      // One that a crash left behind.
      await removeCopy()
      await mkdir(paths.copyFolder, { mode: 0o700 })
      await copyFile(paths.database, copy)
      if (!isDeepStrictEqual(await sourceState(paths.database), before)) throw new VrcxIsOpenError()
      const vrcx = new DatabaseSync(copy, { readOnly: true })
      try {
        return { ok: true, value: await read(vrcx) }
      } finally {
        vrcx.close()
      }
    } catch (error) {
      const busy = error instanceof VrcxIsOpenError || errorCode(error) === 'EBUSY'
      return { ok: false, reason: busy ? 'busy' : 'unavailable' }
    } finally {
      // The copy holds VRCX's saved sign-in, so it never stays.
      await removeCopy().catch(() => log.warn('[vrcx] the copy of the database is still there'))
    }
  }

  /** One read at a time: they share the folder of the copy. */
  let last: Promise<unknown> = Promise.resolve()
  return (read) => {
    const turn = last.then(() => readCopy(read))
    last = turn
    return turn
  }
}
