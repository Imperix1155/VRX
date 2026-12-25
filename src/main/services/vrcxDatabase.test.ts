import {
  copyFile,
  link,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  truncate,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createVrcxReader, type ReadVrcx } from './vrcxDatabase'

// The real copy, which a test can follow with something of its own.
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return { ...actual, copyFile: vi.fn(actual.copyFile) }
})

const BUSY = { ok: false, reason: 'busy' }
const UNAVAILABLE = { ok: false, reason: 'unavailable' }

let root: string
let database: string
let copyFolder: string
let readVrcx: ReadVrcx

/** What VRCX left behind when it closed: everything is in the one file. */
function createDatabase(value = 'saved'): void {
  const vrcx = new DatabaseSync(database)
  vrcx.exec('PRAGMA journal_mode=WAL; CREATE TABLE kept (value TEXT)')
  vrcx.prepare('INSERT INTO kept VALUES (?)').run(value)
  vrcx.close()
}

const readValue = (vrcx: DatabaseSync): unknown => vrcx.prepare('SELECT value FROM kept').get()

/** Let something happen right after VRX made its copy. */
function afterCopy(change: () => void): void {
  const copy = vi.mocked(copyFile).getMockImplementation()
  vi.mocked(copyFile).mockImplementationOnce(async (...args) => {
    await copy?.(...args)
    change()
  })
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'vrx-vrcx-'))
  database = join(root, 'VRCX', 'VRCX.sqlite3')
  copyFolder = join(root, 'VRX', 'vrcx-copy')
  await mkdir(dirname(database))
  await mkdir(dirname(copyFolder))
  readVrcx = createVrcxReader({ database, copyFolder })
  vi.mocked(copyFile).mockClear()
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('createVrcxReader', () => {
  it('reads a copy and leaves neither the copy nor a change behind', async () => {
    createDatabase()
    const before = await readFile(database)

    await expect(readVrcx(readValue)).resolves.toEqual({ ok: true, value: { value: 'saved' } })

    expect(await readFile(database)).toEqual(before)
    expect(await readdir(dirname(database))).toEqual(['VRCX.sqlite3'])
    expect(await readdir(dirname(copyFolder))).toEqual([])
  })

  it('says busy while VRCX has changes beside the database, and adds nothing there', async () => {
    const vrcx = new DatabaseSync(database)
    vrcx.exec('PRAGMA journal_mode=WAL; CREATE TABLE kept (value TEXT)')
    const entries = await readdir(dirname(database))
    expect(entries).toContain('VRCX.sqlite3-wal')

    await expect(readVrcx(readValue)).resolves.toEqual(BUSY)

    expect(await readdir(dirname(database))).toEqual(entries)
    expect(copyFile).not.toHaveBeenCalled()
    vrcx.close()
  })

  it('says busy while a change could still be taken back', async () => {
    const vrcx = new DatabaseSync(database)
    vrcx.exec('CREATE TABLE kept (value TEXT); BEGIN; INSERT INTO kept VALUES (1)')

    await expect(readVrcx(readValue)).resolves.toEqual(BUSY)

    vrcx.close()
  })

  it('looks past an empty side file', async () => {
    createDatabase()
    await writeFile(`${database}-journal`, '')

    await expect(readVrcx(readValue)).resolves.toMatchObject({ ok: true })
  })

  it('says busy, and reads nothing, when the database changed while it was copied', async () => {
    createDatabase()
    afterCopy(() => {
      const vrcx = new DatabaseSync(database)
      vrcx.exec("UPDATE kept SET value = 'newer'")
      vrcx.close()
    })
    const read = vi.fn(readValue)

    await expect(readVrcx(read)).resolves.toEqual(BUSY)
    expect(read).not.toHaveBeenCalled()

    await expect(readVrcx(read)).resolves.toEqual({ ok: true, value: { value: 'newer' } })
  })

  it('says busy when another program has the file locked', async () => {
    createDatabase()
    vi.mocked(copyFile).mockRejectedValueOnce(Object.assign(new Error('locked'), { code: 'EBUSY' }))

    await expect(readVrcx(readValue)).resolves.toEqual(BUSY)
  })

  it('finds nothing where VRCX is not installed', async () => {
    await rm(dirname(database), { recursive: true })

    await expect(readVrcx(readValue)).resolves.toEqual(UNAVAILABLE)
  })

  it('finds nothing in a file that is no database', async () => {
    await writeFile(database, 'not a database')

    await expect(readVrcx(readValue)).resolves.toEqual(UNAVAILABLE)
    expect(await readdir(dirname(copyFolder))).toEqual([])
  })

  it('refuses a database that has a second name', async () => {
    createDatabase()
    await link(database, join(root, 'second.sqlite3'))

    await expect(readVrcx(readValue)).resolves.toEqual(UNAVAILABLE)
    expect(copyFile).not.toHaveBeenCalled()
  })

  it.runIf(process.platform !== 'win32')('refuses a link to a database', async () => {
    createDatabase()
    await rename(database, join(root, 'elsewhere.sqlite3'))
    await symlink(join(root, 'elsewhere.sqlite3'), database)

    await expect(readVrcx(readValue)).resolves.toEqual(UNAVAILABLE)
    expect(copyFile).not.toHaveBeenCalled()
  })

  it('reads through a folder that is a link to another drive', async () => {
    createDatabase()
    await rename(dirname(database), join(root, 'elsewhere'))
    await symlink(
      join(root, 'elsewhere'),
      dirname(database),
      process.platform === 'win32' ? 'junction' : 'dir'
    )
    await expect(readVrcx(readValue)).resolves.toEqual({ ok: true, value: { value: 'saved' } })

    const vrcx = new DatabaseSync(join(root, 'elsewhere', 'VRCX.sqlite3'))
    vrcx.exec('BEGIN; DELETE FROM kept')
    await expect(readVrcx(readValue)).resolves.toEqual(BUSY)
    vrcx.close()
  })

  // Windows would take these 4 GB from the disk.
  it.runIf(process.platform !== 'win32')(
    'does not copy a database over the size limit',
    async () => {
      createDatabase()
      await truncate(database, 4 * 1024 ** 3 + 1)

      await expect(readVrcx(readValue)).resolves.toEqual(UNAVAILABLE)
      expect(copyFile).not.toHaveBeenCalled()
    }
  )

  it('removes a copy that a crash left behind, with its side files', async () => {
    createDatabase()
    await mkdir(copyFolder)
    await writeFile(join(copyFolder, 'VRCX.sqlite3'), 'left behind')
    await writeFile(join(copyFolder, 'VRCX.sqlite3-wal'), 'left behind')

    await expect(readVrcx(readValue)).resolves.toMatchObject({ ok: true })
    expect(await readdir(dirname(copyFolder))).toEqual([])
  })

  it('gives each read a copy of its own, one after the other', async () => {
    createDatabase()
    const steps: string[] = []
    const step = (name: string) => async (vrcx: DatabaseSync) => {
      steps.push(`${name} starts`)
      await new Promise((resolve) => setTimeout(resolve, 5))
      expect(readValue(vrcx)).toEqual({ value: 'saved' })
      steps.push(`${name} ends`)
    }

    await Promise.all([
      readVrcx(step('first')),
      readVrcx(() => Promise.reject(new Error('unreadable'))),
      readVrcx(step('second'))
    ])

    expect(steps).toEqual(['first starts', 'first ends', 'second starts', 'second ends'])
  })
})
