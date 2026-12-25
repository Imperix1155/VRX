/**
 * Scheduled local backups. These tests drive the service the way the app
 * does: a real history file, a temp data folder, and the same backupTo path
 * a manual backup uses.
 */
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix, sep, win32 } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseSettings } from '@shared/settings'
import { AUTO_BACKUP_KEEP_MIN, type AutoBackupInterval } from '@shared/autoBackup'
import type { HistoryRestored } from '@shared/historyTransfer'
import { HISTORY_FILE_NAME, HISTORY_SCHEMA_VERSION, HistoryDatabase } from './historyDatabase'
import { inHistoryTurn, restoreHistory, type HistoryTransferOptions } from './historyTransfer'
import {
  chosenFolder,
  createAutoBackup,
  shownFolderName,
  type AutoBackup,
  type AutoBackupOptions
} from './autoBackup'

/** `under`: a drive that cannot say where its folders really are (some network
 *  and virtual drives), where `realpath` fails and everything else works.
 *  `asked`: called with every path before it is looked up. */
const realPaths = vi.hoisted(() => ({
  under: null as string | null,
  asked: null as ((path: string) => void) | null
}))
vi.mock('node:fs/promises', async (importActual) => {
  const actual = await importActual<typeof import('node:fs/promises')>()
  const realpath = (path: string): Promise<string> => {
    realPaths.asked?.(path)
    return realPaths.under !== null && path.startsWith(realPaths.under)
      ? Promise.reject(Object.assign(new Error('EISDIR'), { code: 'EISDIR' }))
      : actual.realpath(path)
  }
  return { ...actual, default: { ...actual, realpath }, realpath }
})

const ACCOUNT = 'vrchat:usr_me'
const DAY = 24 * 60 * 60 * 1000
const SECRET = 'sentinel-secret-do-not-copy'

let root: string
let userData: string
let work: string
let database: HistoryDatabase
let keeping: boolean
let autoBackup: boolean
let autoBackupInterval: AutoBackupInterval
let autoBackupKeep: number
let now: number
/** Checks, restores and folder changes under way or waiting. */
let running = 0
const open: HistoryDatabase[] = []

function row(
  id: number,
  displayName: string
): {
  id: number
  accountKey: string
  kind: 'online'
  platformUserId: string
  displayName: string
  worldName: null
  previousName: null
  at: number
} {
  return {
    id,
    accountKey: ACCOUNT,
    kind: 'online' as const,
    platformUserId: 'usr_a',
    displayName,
    worldName: null,
    previousName: null,
    at: id
  }
}

function namesIn(file: string): string[] {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    return (
      db.prepare('SELECT display_name FROM activity ORDER BY id').all() as Array<{
        display_name?: unknown
      }>
    ).map((entry) => String(entry.display_name))
  } finally {
    db.close()
  }
}

function liveNames(): string[] {
  return database
    .newestActivity({ accounts: [{ accountKey: ACCOUNT, friends: null }], kinds: null, limit: 10 })
    .map((entry) => entry.displayName)
}

/** Schema 2 is the account-and-time index. A snapshot has to carry it. */
function historySchema(file: string): { version: number; indexes: string[] } {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    const version = db.prepare('PRAGMA user_version').get() as { user_version?: unknown }
    const indexes = (
      db
        .prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'activity'`)
        .all() as Array<{ name?: unknown }>
    ).map((index) => String(index.name))
    return {
      version: typeof version.user_version === 'number' ? version.user_version : -1,
      indexes
    }
  } finally {
    db.close()
  }
}

function backupFolder(): string {
  return join(userData, 'backups')
}

function backupNames(): string[] {
  if (!existsSync(backupFolder())) return []
  return readdirSync(backupFolder())
    .filter((name) => /^vrx-backup-\d{8}T\d{9}Z$/.test(name))
    .sort()
}

/** Finished copies in a chosen folder. */
function copiesIn(folder: string): string[] {
  return readdirSync(folder).filter((name) => /^vrx-backup-[^.]+$/.test(name))
}

/** Choosing a folder backs up without being waited for, and flushing a copy to
 *  a busy disk can take seconds. The check goes on for a moment after its copy
 *  is there, so its end is awaited too. */
async function copiesArrive(folder: string, count = 1): Promise<void> {
  await vi.waitFor(
    () => {
      expect(running).toBe(0)
      expect(copiesIn(folder)).toHaveLength(count)
    },
    { timeout: 10_000 }
  )
}

function safetyNames(): string[] {
  return readdirSync(backupFolder()).filter((name) => /^vrx-safety-\d{8}T\d{9}Z$/.test(name))
}

function realSnapshot(dest: string): 'saved' | 'failed' | 'stopped' {
  return database.job(() => keeping && database.storage === 'file').backupTo(dest)
}

const restoreWith: AutoBackupOptions['restoreHistory'] = (source, beforeReplace) => {
  const transfer: HistoryTransferOptions = {
    database,
    isKeeping: () => keeping,
    workDirectory: () => work,
    afterRestore: () => undefined
  }
  return restoreHistory(transfer, source, beforeReplace)
}

function service(overrides: Partial<AutoBackupOptions> = {}): AutoBackup {
  return createAutoBackup({
    inTurn: async (run, failed) => {
      running += 1
      try {
        return await inHistoryTurn(run, failed)
      } finally {
        running -= 1
      }
    },
    userDataDir: () => userData,
    snapshotHistory: realSnapshot,
    historyId: () => database.fileId,
    keepsHistory: () => keeping,
    settings: () => ({ autoBackup, autoBackupInterval, autoBackupKeep }),
    now: () => now,
    isOffLimits: () => Promise.resolve(false),
    restoreHistory: restoreWith,
    log: () => undefined,
    ...overrides
  })
}

/** Break an index so PRAGMA integrity_check opens and reports a problem. */
function spoilIntegrity(file: string): void {
  const db = new DatabaseSync(file)
  db.exec('CREATE TABLE spoil(id INTEGER PRIMARY KEY, y TEXT)')
  db.exec('CREATE INDEX spoil_y ON spoil(y)')
  db.prepare('INSERT INTO spoil(y) VALUES (?)').run('SENTINELROW0')
  db.close()
  const bytes = readFileSync(file)
  const at = bytes.indexOf('SENTINELROW0')
  const byte = bytes[at]
  if (at < 0 || byte === undefined) throw new Error('indexed row missing')
  bytes[at] = byte ^ 0xff
  writeFileSync(file, bytes)
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vrx-auto-backup-'))
  userData = join(root, 'user')
  work = join(root, 'work')
  mkdirSync(userData)
  mkdirSync(work)
  database = new HistoryDatabase({ path: join(userData, HISTORY_FILE_NAME) })
  open.push(database)
  keeping = true
  autoBackup = false
  autoBackupInterval = 'daily'
  autoBackupKeep = 5
  now = Date.UTC(2026, 10, 25, 5, 33, 1, 123)
})

afterEach(() => {
  realPaths.under = null
  realPaths.asked = null
  for (const created of open.splice(0)) created.close()
  rmSync(root, { recursive: true, force: true })
})

describe('scheduled local backups', () => {
  it('does nothing while automatic backup is off', async () => {
    expect(parseSettings({}).autoBackup).toBe(false)
    autoBackup = parseSettings({}).autoBackup
    await service().check()
    expect(existsSync(backupFolder())).toBe(false)
    expect(existsSync(join(userData, 'auto-backup.json'))).toBe(false)
  })

  it('writes a backup when one is due and skips one that is still fresh', async () => {
    autoBackup = true
    const backups = service()
    await backups.check()
    expect(backupNames()).toHaveLength(1)
    const first = backupNames()[0]
    now += 60 * 60 * 1000
    await backups.check()
    expect(backupNames()).toEqual([first])

    autoBackupInterval = 'weekly'
    now += 8 * DAY
    await backups.check()
    expect(backupNames()).toHaveLength(2)
    expect(backupNames()).toContain(first)
  })

  it('snapshots history through the database, not by copying the live file', async () => {
    database.insertActivity(row(1, 'Kept'))
    autoBackup = true
    await service({
      snapshotHistory: (dest) => {
        const saved = realSnapshot(dest)
        if (saved !== 'saved') return saved
        const snap = new DatabaseSync(dest)
        snap.prepare(`UPDATE activity SET display_name = ? WHERE id = 1`).run('FromSnapshot')
        snap.close()
        return 'saved'
      }
    }).check()

    expect(liveNames()).toEqual(['Kept'])
    const copy = join(backupFolder(), backupNames()[0] ?? '', HISTORY_FILE_NAME)
    const db = new DatabaseSync(copy, { readOnly: true })
    try {
      expect(db.prepare('PRAGMA integrity_check').all()).toEqual([{ integrity_check: 'ok' }])
      expect(db.prepare('SELECT display_name FROM activity').all()).toEqual([
        { display_name: 'FromSnapshot' }
      ])
      expect(db.prepare('PRAGMA user_version').get()).toEqual({
        user_version: HISTORY_SCHEMA_VERSION
      })
      const indexes = (
        db
          .prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'activity'`)
          .all() as Array<{ name?: unknown }>
      ).map((index) => index.name)
      expect(indexes).toContain('activity_by_account_time')
    } finally {
      db.close()
    }
  })

  it('still copies settings when history is not being kept', async () => {
    writeFileSync(join(userData, 'settings.json'), '{"kept":true}')
    keeping = false
    autoBackup = true
    const backups = service()
    await backups.check()
    const names = readdirSync(join(backupFolder(), backupNames()[0] ?? ''))
    expect(names).toContain('settings.json')
    expect(names).not.toContain(HISTORY_FILE_NAME)
    const status = await backups.status()
    expect(status.lastError).toBeNull()
    expect(status.copies.map((copy) => copy.hasHistory)).toEqual([false])

    keeping = true
    now += DAY
    await backups.check()
    expect((await backups.status()).copies.map((copy) => copy.hasHistory)).toEqual([true, false])
  })

  it('keeps the newest copies and leaves a credential file in the folder alone', async () => {
    autoBackup = true
    autoBackupKeep = 5
    const backups = service()
    const stamped: number[] = []
    for (let index = 0; index < 7; index += 1) {
      await backups.check()
      stamped.push(now)
      if (index === 0)
        writeFileSync(join(backupFolder(), 'credentials.json'), 'credential-bytes-stay')
      now += DAY
    }
    const names = backupNames()
    expect(names).toHaveLength(5)
    const status = await backups.status()
    expect(status.copies.map((copy) => copy.createdAt)).toEqual([...stamped].slice(-5).reverse())
    expect(names.every((name) => status.copies.some((copy) => copy.id === name))).toBe(true)
    expect(readFileSync(join(backupFolder(), 'credentials.json'), 'utf8')).toBe(
      'credential-bytes-stay'
    )
  })

  it('leaves secrets out of the copy', async () => {
    writeFileSync(join(userData, 'credentials.json'), SECRET)
    writeFileSync(join(userData, 'credential-owners.json'), SECRET)
    mkdirSync(join(userData, 'credential-storage'))
    writeFileSync(join(userData, 'credential-storage', 'key-v1'), SECRET)
    writeFileSync(join(userData, 'Cookies'), SECRET)
    symlinkSync(join(userData, 'credentials.json'), join(userData, 'settings.json'))
    const social = Buffer.from('{"notes":"ada"}')
    const links = Buffer.from('{"people":"ada"}')
    writeFileSync(join(userData, 'social.json'), social)
    writeFileSync(join(userData, 'link-graph.json'), links)
    writeFileSync(join(userData, 'auto-backup.json'), '{"directory":null}')
    autoBackup = true
    await service().check()

    const dir = join(backupFolder(), backupNames()[0] ?? '')
    const names = readdirSync(dir)
    expect(names).toEqual(
      expect.arrayContaining(['social.json', 'link-graph.json', 'manifest.json'])
    )
    expect(names).not.toContain('credentials.json')
    expect(names).not.toContain('credential-owners.json')
    expect(names).not.toContain('credential-storage')
    expect(names).not.toContain('Cookies')
    expect(names).not.toContain('key-v1')
    expect(names).not.toContain('settings.json')
    expect(names).not.toContain('auto-backup.json')
    expect(readFileSync(join(dir, 'social.json'))).toEqual(social)
    expect(readFileSync(join(dir, 'link-graph.json'))).toEqual(links)
    for (const name of names) {
      const file = join(dir, name)
      expect(statSync(file).isFile()).toBe(true)
      expect(readFileSync(file).includes(SECRET)).toBe(false)
    }
  })

  it('restores history from a scheduled backup and keeps the replaced rows aside', async () => {
    database.insertActivity(row(1, 'Original'))
    autoBackup = true
    const backups = service()
    await backups.check()
    database.insertActivity(row(2, 'Replacement'))
    const id = (await backups.status()).copies[0]?.id ?? ''
    // A later stamp must not win over the copy this restore just wrote.
    const planted = join(backupFolder(), 'vrx-safety-99991231T235959999Z')
    mkdirSync(planted)
    writeFileSync(
      join(planted, 'manifest.json'),
      JSON.stringify({
        kind: 'vrx-backup',
        version: 1,
        createdAt: Date.UTC(9999, 11, 31),
        history: database.fileId,
        files: []
      })
    )
    writeFileSync(join(planted, HISTORY_FILE_NAME), 'not-the-pre-restore-copy')
    await expect(backups.restore(id)).resolves.toEqual({ ok: true })
    expect(liveNames()).toEqual(['Original'])
    const restored = historySchema(join(userData, HISTORY_FILE_NAME))
    const copied = historySchema(join(backupFolder(), id, HISTORY_FILE_NAME))
    expect(restored.version).toBe(HISTORY_SCHEMA_VERSION)
    expect(copied.version).toBe(HISTORY_SCHEMA_VERSION)
    expect(restored.indexes).toContain('activity_by_account_time')
    expect(copied.indexes).toContain('activity_by_account_time')

    const safety = readdirSync(backupFolder()).filter((name) =>
      /^vrx-safety-\d{8}T\d{9}Z$/.test(name)
    )
    expect(safety).toHaveLength(1)
    expect(safety[0]?.startsWith('vrx-safety-2026')).toBe(true)
    expect(namesIn(join(backupFolder(), safety[0] ?? '', HISTORY_FILE_NAME))).toContain(
      'Replacement'
    )

    const after = liveNames()
    await expect(backups.restore(`..${sep}credentials.json`)).resolves.toEqual({
      ok: false,
      reason: 'unknown'
    })
    await expect(backups.restore('vrx-backup-nope')).resolves.toEqual({
      ok: false,
      reason: 'unknown'
    })
    expect(liveNames()).toEqual(after)
  })

  it('does not restore when the safety copy fails', async () => {
    database.insertActivity(row(1, 'Original'))
    autoBackup = true
    const restore = vi.fn(restoreWith)
    const backups = service({
      snapshotHistory: (dest) =>
        dest.includes(`${sep}vrx-safety-`) ? 'failed' : realSnapshot(dest),
      restoreHistory: restore
    })
    await backups.check()
    database.insertActivity(row(2, 'Replacement'))
    const id = (await backups.status()).copies[0]?.id ?? ''
    await expect(backups.restore(id)).resolves.toEqual({ ok: false, reason: 'failed' })
    expect(restore).not.toHaveBeenCalled()
    expect(liveNames()).toEqual(['Replacement', 'Original'])
  })

  it('keeps what is saved while a restore gets ready in the safety copy', async () => {
    database.insertActivity(row(1, 'Original'))
    autoBackup = true
    await service().check()
    const id = backupNames()[0] ?? ''
    const backups = service({
      restoreHistory: (source, beforeReplace) => {
        // The safety copy is finished by now, and VRX goes on saving.
        expect(safetyNames()).toHaveLength(1)
        database.insertActivity(row(2, 'Late'))
        return restoreWith(source, beforeReplace)
      }
    })
    await expect(backups.restore(id)).resolves.toEqual({ ok: true })
    expect(liveNames()).toEqual(['Original'])
    const safety = join(backupFolder(), safetyNames()[0] ?? '')
    expect(namesIn(join(safety, HISTORY_FILE_NAME))).toEqual(['Original', 'Late'])
    expect(readdirSync(safety).toSorted()).toEqual([HISTORY_FILE_NAME, 'manifest.json'])
  })

  it('replaces nothing when the safety copy cannot take the latest rows', async () => {
    database.insertActivity(row(1, 'Original'))
    autoBackup = true
    await service().check()
    const id = backupNames()[0] ?? ''
    database.insertActivity(row(2, 'Later'))
    const backups = service({
      snapshotHistory: (dest) => (dest.includes('late-') ? 'failed' : realSnapshot(dest))
    })
    await expect(backups.restore(id)).resolves.toEqual({ ok: false, reason: 'failed' })
    expect(liveNames()).toEqual(['Later', 'Original'])
    expect(safetyNames()).toEqual([])
  })

  it('copies settings after they have been written out', async () => {
    writeFileSync(join(userData, 'settings.json'), '{"stale":true}')
    autoBackup = true
    await service({
      beforeCopy: () => writeFileSync(join(userData, 'settings.json'), '{"fresh":true}')
    }).check()
    const dir = join(backupFolder(), backupNames()[0] ?? '')
    expect(readFileSync(join(dir, 'settings.json'), 'utf8')).toBe('{"fresh":true}')
  })

  it.each([
    { when: 'before the copy', offAt: 'begin' },
    { when: 'while it copies', offAt: 'copy' }
  ])('makes and removes nothing once it is switched off $when', async ({ offAt }) => {
    database.insertActivity(row(1, 'Original'))
    autoBackup = true
    autoBackupKeep = AUTO_BACKUP_KEEP_MIN
    for (let index = 0; index < AUTO_BACKUP_KEEP_MIN; index += 1) {
      now += DAY
      await service().check()
    }
    const before = backupNames()
    expect(before).toHaveLength(AUTO_BACKUP_KEEP_MIN)
    now += DAY
    let snapshots = 0
    await service({
      historyId: () => {
        // Asked for while the copies are listed, before anything is written.
        if (offAt === 'begin') autoBackup = false
        return database.fileId
      },
      snapshotHistory: (dest) => {
        snapshots += 1
        autoBackup = false
        return realSnapshot(dest)
      }
    }).check()
    expect(autoBackup).toBe(false)
    expect(snapshots).toBe(offAt === 'copy' ? 1 : 0)
    expect(readdirSync(backupFolder()).toSorted()).toEqual(before)
  })

  it('removes no copy past a higher number chosen while it copies', async () => {
    database.insertActivity(row(1, 'Original'))
    autoBackup = true
    autoBackupKeep = AUTO_BACKUP_KEEP_MIN
    for (let index = 0; index < AUTO_BACKUP_KEEP_MIN; index += 1) {
      now += DAY
      await service().check()
    }
    now += DAY
    await service({
      snapshotHistory: (dest) => {
        autoBackupKeep = AUTO_BACKUP_KEEP_MIN + 1
        return realSnapshot(dest)
      }
    }).check()
    expect(backupNames()).toHaveLength(AUTO_BACKUP_KEEP_MIN + 1)
  })

  it('lists what a restore replaced, and can bring it back', async () => {
    database.insertActivity(row(1, 'Original'))
    autoBackup = true
    const backups = service()
    await backups.check()
    const madeAt = now
    now += DAY / 2
    database.insertActivity(row(2, 'Later'))
    await expect(backups.restore(backupNames()[0] ?? '')).resolves.toEqual({ ok: true })
    expect(liveNames()).toEqual(['Original'])

    const { copies, lastBackupAt } = await backups.status()
    expect(copies.map((copy) => copy.beforeRestore)).toEqual([true, false])
    expect(copies[0]).toMatchObject({ id: safetyNames()[0], createdAt: now, hasHistory: true })
    expect(lastBackupAt).toBe(madeAt)

    now += 60_000
    await expect(backups.restore(copies[0]!.id)).resolves.toEqual({ ok: true })
    expect(liveNames()).toEqual(['Later', 'Original'])
    expect(safetyNames()).toHaveLength(1)
    expect(safetyNames()).not.toContain(copies[0]!.id)
  })

  it('clears the copy from before a restore away in time, beside the number to keep', async () => {
    database.insertActivity(row(1, 'Original'))
    autoBackup = true
    autoBackupKeep = AUTO_BACKUP_KEEP_MIN
    await service().check()
    const [first] = backupNames()
    now += DAY - 1
    await expect(service().restore(first ?? '')).resolves.toEqual({ ok: true })
    const [safety] = safetyNames()
    // It is no backup itself: the next one is due a moment later, as it was.
    now += 1
    await service().check()
    expect(backupNames()).toHaveLength(1)
    expect(backupNames()).not.toContain(first)
    expect(safetyNames()).toEqual([safety])

    // A moment short of a week old when the next backup is made: it stays.
    now += 7 * DAY - 2
    await service().check()
    expect(safetyNames()).toEqual([safety])
    now += DAY
    autoBackupKeep = AUTO_BACKUP_KEEP_MIN + 2
    await service().check()
    expect(safetyNames()).toEqual([safety])
    now += DAY
    autoBackupKeep = AUTO_BACKUP_KEEP_MIN
    await service().check()
    expect(safetyNames()).toEqual([])
  })

  it('removes old copies only right after it made and read through a new one', async () => {
    database.insertActivity(row(1, 'Original'))
    autoBackup = true
    autoBackupKeep = 3
    for (let index = 0; index < 3; index += 1) {
      now += DAY
      await service().check()
    }
    const all = backupNames()
    expect(all).toHaveLength(3)

    // Nothing is due. Any of these may have been damaged since it was made.
    autoBackupKeep = 1
    await service().check()
    expect(backupNames()).toEqual(all)
    now += DAY
    await service({ snapshotHistory: () => 'failed' }).check()
    expect(backupNames()).toEqual(all)

    await service().check()
    expect(backupNames()).toHaveLength(1)
    expect(all).not.toContain(backupNames()[0])
  })

  it.each([
    { change: 'switched off', kept: 'both', apply: () => (autoBackup = false) },
    {
      change: 'told to keep one more',
      kept: 'one',
      apply: () => (autoBackupKeep = AUTO_BACKUP_KEEP_MIN + 1)
    }
  ])('stops clearing old copies away as soon as it is $change', async ({ kept, apply }) => {
    database.insertActivity(row(1, 'Original'))
    autoBackup = true
    autoBackupKeep = AUTO_BACKUP_KEEP_MIN + 1
    for (let index = 0; index <= AUTO_BACKUP_KEEP_MIN; index += 1) {
      now += DAY
      await service().check()
    }
    const [oldest, next] = backupNames().toSorted()
    now += DAY
    autoBackupKeep = AUTO_BACKUP_KEEP_MIN
    // Two copies are over the number now. The choice changes at the second look
    // at the oldest since the new copy: the first lists it, this one is the last
    // thing done before it is deleted.
    let looks = 0
    realPaths.asked = (path) => {
      if (!path.endsWith(oldest!) || backupNames().length !== AUTO_BACKUP_KEEP_MIN + 2) return
      looks += 1
      if (looks === 2) apply()
    }
    await service().check()
    expect(looks).toBe(2)
    const names = backupNames()
    expect(names).toContain(next)
    expect(names.includes(oldest!)).toBe(kept === 'both')
    expect(names).toHaveLength(AUTO_BACKUP_KEEP_MIN + (kept === 'both' ? 2 : 1))
  })

  it('records a failed snapshot and discards a copy that does not check out', async () => {
    autoBackup = true
    const failed = service({ snapshotHistory: () => 'failed' })
    await failed.check()
    expect(backupNames()).toEqual([])
    expect(await failed.status()).toMatchObject({ lastError: 'failed', copies: [] })
    expect(readdirSync(backupFolder()).some((name) => name.endsWith('.partial'))).toBe(false)

    const spoiled = service({
      snapshotHistory: (dest) => {
        const saved = realSnapshot(dest)
        if (saved !== 'saved') return saved
        spoilIntegrity(dest)
        return 'saved'
      }
    })
    await spoiled.check()
    expect(backupNames()).toEqual([])
    expect((await spoiled.status()).lastError).toBe('integrity')
  })

  it('keeps the last safety copy when a later restore replaces nothing', async () => {
    database.insertActivity(row(1, 'Original'))
    autoBackup = true
    const backups = service()
    await backups.check()
    const id = backupNames()[0] ?? ''
    database.insertActivity(row(2, 'Replaced'))
    await expect(backups.restore(id)).resolves.toEqual({ ok: true })
    const kept = safetyNames()
    expect(kept).toHaveLength(1)

    now += 60_000
    const failing = service({
      restoreHistory: () => Promise.resolve({ ok: false, reason: 'failed' })
    })
    await expect(failing.restore(id)).resolves.toEqual({ ok: false, reason: 'failed' })
    expect(safetyNames()).toEqual(kept)
    expect(namesIn(join(backupFolder(), kept[0] ?? '', HISTORY_FILE_NAME))).toContain('Replaced')
  })

  it('does not count a copy with a missing file', async () => {
    database.insertActivity(row(1, 'Original'))
    autoBackup = true
    autoBackupKeep = 2
    const backups = service()
    await backups.check()
    now += DAY
    await backups.check()
    const [, second] = backupNames()
    // Cut short while it was being written to a drive that went away.
    const broken = 'vrx-backup-20261225T000000000Z'
    mkdirSync(join(backupFolder(), broken))
    writeFileSync(
      join(backupFolder(), broken, 'manifest.json'),
      JSON.stringify({
        kind: 'vrx-backup',
        version: 1,
        createdAt: now + 1_000,
        files: [HISTORY_FILE_NAME]
      })
    )
    now += DAY
    await backups.check()
    // The two newest whole ones stay, and it stays beside them.
    expect(backupNames()).toHaveLength(3)
    expect(backupNames()).toEqual(expect.arrayContaining([second, broken]))
    expect((await backups.status()).copies.map((copy) => copy.id)).not.toContain(broken)
    await expect(backups.restore(broken)).resolves.toEqual({ ok: false, reason: 'not-a-backup' })
  })

  it('does not count a copy whose files were cut short', async () => {
    database.insertActivity(row(1, 'Original'))
    writeFileSync(join(userData, 'settings.json'), '{"language":"en"}')
    autoBackup = true
    autoBackupKeep = 2
    const backups = service()
    await backups.check()
    now += DAY
    await backups.check()
    const [, second = ''] = backupNames()
    const source = join(backupFolder(), second)
    const history = readFileSync(join(source, HISTORY_FILE_NAME))
    const plant = (name: string, change: (dir: string) => void): string => {
      const dir = join(backupFolder(), name)
      cpSync(source, dir, { recursive: true })
      const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as object
      writeFileSync(
        join(dir, 'manifest.json'),
        JSON.stringify({ ...manifest, createdAt: now + 1_000 })
      )
      change(dir)
      return name
    }
    const broken = [
      plant('vrx-backup-20261225T000000000Z', (dir) =>
        writeFileSync(join(dir, HISTORY_FILE_NAME), history.subarray(0, 5_000))
      ),
      // Full length, but nothing of it was written.
      plant('vrx-backup-20261225T000000001Z', (dir) =>
        writeFileSync(join(dir, HISTORY_FILE_NAME), Buffer.alloc(history.length))
      ),
      plant('vrx-backup-20261225T000000002Z', (dir) =>
        writeFileSync(join(dir, 'settings.json'), '')
      ),
      // An earlier dev build recorded no sizes.
      plant('vrx-backup-20261225T000000003Z', (dir) => {
        writeFileSync(join(dir, HISTORY_FILE_NAME), history.subarray(0, 5_000))
        writeFileSync(
          join(dir, 'manifest.json'),
          JSON.stringify({
            kind: 'vrx-backup',
            version: 1,
            createdAt: now + 1_000,
            files: [HISTORY_FILE_NAME]
          })
        )
      })
    ]
    now += DAY
    await backups.check()
    const whole = backupNames().filter((name) => !broken.includes(name))
    expect(whole).toHaveLength(2)
    expect(whole).toContain(second)
    expect(backupNames()).toHaveLength(whole.length + broken.length)
    expect((await backups.status()).copies.map((copy) => copy.id)).toEqual([...whole].reverse())
    // A whole copy that recorded no sizes still counts.
    const old = join(backupFolder(), second, 'manifest.json')
    const manifest = JSON.parse(readFileSync(old, 'utf8')) as Record<string, unknown>
    delete manifest.sizes
    writeFileSync(old, JSON.stringify(manifest))
    expect((await backups.status()).copies.map((copy) => copy.id)).toEqual([...whole].reverse())
  })

  it('saves no copy without history while history is kept but cannot be read', async () => {
    writeFileSync(join(userData, 'settings.json'), '{"kept":true}')
    autoBackup = true
    const backups = service()
    await backups.check()
    const first = backupNames()

    now += 2 * DAY
    const outOfReach = service({ historyId: () => null })
    await outOfReach.check()
    expect(backupNames()).toEqual(first)
    expect((await outOfReach.status()).lastError).toBe('failed')
  })

  it('does not fall back to its own folder while the chosen one cannot be looked up', async () => {
    autoBackup = true
    const backups = service()
    const chosen = join(root, 'chosen')
    mkdirSync(chosen)
    await backups.setDirectory(chosen)
    await copiesArrive(chosen)
    const stateFile = join(userData, 'auto-backup.json')
    const saved = readFileSync(stateFile)
    // A folder in its place fails to read on every platform, like a locked file.
    rmSync(stateFile)
    mkdirSync(stateFile)
    await backups.check()
    expect(await backups.status()).toMatchObject({ usingDefaultFolder: false, lastError: 'folder' })
    expect(existsSync(backupFolder())).toBe(false)

    rmSync(stateFile, { recursive: true })
    writeFileSync(stateFile, saved)
    await backups.check()
    expect((await backups.status()).folderName).toBe('chosen')
    expect(readdirSync(chosen)).toHaveLength(1)
  })

  it('asks for the folder again when its own note of it is damaged', async () => {
    autoBackup = true
    const backups = service()
    const chosen = join(root, 'chosen')
    mkdirSync(chosen)
    await backups.setDirectory(chosen)
    await copiesArrive(chosen)
    writeFileSync(join(userData, 'auto-backup.json'), '{"dir')
    now += 2 * DAY
    await backups.check()
    expect(existsSync(backupFolder())).toBe(false)
    expect(await backups.status()).toMatchObject({ usingDefaultFolder: false, lastError: 'folder' })

    expect(await backups.setDirectory(chosen)).toMatchObject({ ok: true, folderName: 'chosen' })
    expect((await backups.status()).lastError).toBeNull()
    await copiesArrive(chosen, 2)
  })

  it('never deletes the copies of a history that was damaged', async () => {
    database.insertActivity(row(1, 'Original'))
    autoBackup = true
    autoBackupKeep = 1
    await service().check()
    const [good] = backupNames()

    const path = join(userData, HISTORY_FILE_NAME)
    database.close()
    writeFileSync(path, 'damaged')
    database = new HistoryDatabase({ path })
    open.push(database)
    expect(database.storage).toBe('file')
    const backups = service()
    for (let day = 0; day < 3; day += 1) {
      now += DAY
      await backups.check()
    }
    // One copy of the new history, and the last one of the history before it.
    expect(backupNames()).toHaveLength(2)
    expect(backupNames()).toContain(good)
    await expect(backups.restore(good ?? '')).resolves.toEqual({ ok: true })
    expect(liveNames()).toContain('Original')
  })

  it('leaves the copies of another installation in a shared folder alone', async () => {
    database.insertActivity(row(1, 'Original'))
    autoBackup = true
    const shared = join(root, 'shared')
    mkdirSync(shared)
    await service().setDirectory(shared)
    await copiesArrive(shared)
    const [theirs] = copiesIn(shared)
    await expect(service().restore(theirs ?? '')).resolves.toEqual({ ok: true })

    userData = join(root, 'replacement')
    mkdirSync(userData)
    database = new HistoryDatabase({ path: join(userData, HISTORY_FILE_NAME) })
    open.push(database)
    autoBackupKeep = 1
    now += 60_000
    const backups = service()
    autoBackup = false
    await backups.setDirectory(shared)
    // A fresh copy of theirs says nothing about this history: one is due.
    expect((await backups.status()).lastBackupAt).toBeNull()
    autoBackup = true
    await backups.check()
    expect(copiesIn(shared)).toHaveLength(2)
    expect((await backups.status()).lastBackupAt).toBe(now)
    now += DAY
    await backups.check()
    expect(copiesIn(shared)).toHaveLength(2)
    expect(copiesIn(shared)).toContain(theirs)
    // What their restore replaced is not what this one had, and stays too.
    const beforeRestore = async (): Promise<boolean[]> =>
      (await backups.status()).copies.map((copy) => copy.beforeRestore)
    expect(await beforeRestore()).toEqual([false, false, false])
    await expect(backups.restore(theirs ?? '')).resolves.toEqual({ ok: true })
    expect(liveNames()).toContain('Original')
    expect(await beforeRestore()).toEqual([true, false, false, false])
  })

  it('drops the old folder problem and backs up at once when a folder that works is chosen', async () => {
    autoBackup = true
    const backups = service()
    const [first, second] = [join(root, 'first'), join(root, 'second')]
    mkdirSync(first)
    await backups.setDirectory(first)
    await copiesArrive(first)
    rmSync(first, { recursive: true })
    await backups.check()
    expect((await backups.status()).lastError).toBe('folder')
    // Still gone: choosing it again is refused.
    expect(await backups.setDirectory(first)).toEqual({ ok: false, reason: 'failed' })

    mkdirSync(second)
    expect(await backups.setDirectory(second)).toMatchObject({ ok: true, folderName: 'second' })
    expect((await backups.status()).lastError).toBeNull()
    await copiesArrive(second)
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'does not use a folder it cannot list',
    async () => {
      autoBackup = true
      const backups = service()
      const chosen = join(root, 'chosen')
      mkdirSync(chosen)
      await backups.setDirectory(chosen)
      await copiesArrive(chosen)

      chmodSync(chosen, 0o300)
      now += 2 * DAY
      await backups.check()
      await backups.check()
      expect((await backups.status()).lastError).toBe('folder')
      expect(await backups.setDirectory(chosen)).toEqual({ ok: false, reason: 'failed' })
      chmodSync(chosen, 0o700)
      expect(copiesIn(chosen)).toHaveLength(1)
    }
  )

  it('refuses a drive on which it could never find its own copies again', async () => {
    autoBackup = true
    const chosen = join(root, 'chosen')
    mkdirSync(chosen)
    const backups = service()
    await backups.setDirectory(chosen)
    await copiesArrive(chosen)

    realPaths.under = chosen
    expect(await backups.setDirectory(chosen)).toEqual({ ok: false, reason: 'failed' })
    now += 2 * DAY
    await backups.check()
    now += 2 * DAY
    await backups.check()
    expect((await backups.status()).lastError).toBe('folder')
    expect(copiesIn(chosen)).toHaveLength(1)
  })

  it('never saves into a folder of a game, VRCX or CVRX', async () => {
    const vrcx = join(root, 'VRCX')
    mkdirSync(vrcx)
    const isOffLimits = (folder: string): Promise<boolean> => Promise.resolve(folder === vrcx)
    expect(await service({ isOffLimits }).setDirectory(vrcx)).toEqual({
      ok: false,
      reason: 'failed'
    })

    // Chosen before it became one, or before VRX asked.
    await service().setDirectory(vrcx)
    autoBackup = true
    const backups = service({ isOffLimits })
    await backups.check()
    expect(readdirSync(vrcx)).toEqual([])
    expect((await backups.status()).lastError).toBe('folder')
  })

  it('restores nothing from a folder it may no longer save into', async () => {
    autoBackup = true
    const chosen = join(root, 'chosen')
    mkdirSync(chosen)
    await service().setDirectory(chosen)
    await copiesArrive(chosen)
    const [id = ''] = copiesIn(chosen)

    // The folder now leads into a game's: the safety copy would land there.
    const backups = service({ isOffLimits: () => Promise.resolve(true) })
    expect(await backups.restore(id)).toEqual({ ok: false, reason: 'failed' })
    expect(readdirSync(chosen)).toEqual([id])
    expect(await service().restore(id)).toEqual({ ok: true })
  })

  it('drops the folder problem when the same folder works again', async () => {
    autoBackup = true
    const backups = service()
    const chosen = join(root, 'chosen')
    mkdirSync(chosen)
    await backups.setDirectory(chosen)
    await copiesArrive(chosen)
    rmSync(chosen, { recursive: true })
    await backups.check()
    expect((await backups.status()).lastError).toBe('folder')

    // Off, so no copy runs that could settle it.
    autoBackup = false
    mkdirSync(chosen)
    expect(await backups.setDirectory(chosen)).toMatchObject({ ok: true })
    expect((await backups.status()).lastError).toBeNull()
  })

  it.skipIf(process.platform === 'win32')('lets only this user open the copies', async () => {
    autoBackup = true
    await service().check()
    for (const dir of [backupFolder(), join(backupFolder(), backupNames()[0] ?? '')]) {
      expect(statSync(dir).mode & 0o777).toBe(0o700)
    }
  })

  it('reads past a copy whose date is impossible or far ahead', async () => {
    autoBackup = true
    const backups = service()
    const plant = (name: string, createdAt: number): void => {
      mkdirSync(join(backupFolder(), name), { recursive: true })
      writeFileSync(
        join(backupFolder(), name, 'manifest.json'),
        JSON.stringify({ kind: 'vrx-backup', version: 1, createdAt, files: [] })
      )
    }
    plant('vrx-backup-20990101T000000000Z', Date.UTC(2099, 0, 1))
    plant('vrx-backup-20990102T000000000Z', 9e15)
    await backups.check()

    const { copies, lastBackupAt } = await backups.status()
    expect(lastBackupAt).toBe(now)
    expect(copies.map((copy) => copy.createdAt)).toEqual([now, Date.UTC(2099, 0, 1)])
  })

  it('waits for a running restore before it changes the folder', async () => {
    database.insertActivity(row(1, 'Original'))
    autoBackup = true
    await service().check()
    let finishRestore: (result: HistoryRestored) => void = () => undefined
    const restoring = new Promise<HistoryRestored>((resolve) => {
      finishRestore = resolve
    })
    const started = vi.fn(() => restoring)
    const backups = service({ restoreHistory: started })
    const restore = backups.restore(backupNames()[0] ?? '')
    await vi.waitFor(() => expect(started).toHaveBeenCalled())

    const chosen = join(root, 'chosen')
    mkdirSync(chosen)
    const answered = vi.fn()
    const change = backups.setDirectory(chosen).then(answered)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(answered).not.toHaveBeenCalled()

    autoBackup = false
    finishRestore({ ok: false, reason: 'failed' })
    await Promise.all([restore, change])
    expect(answered).toHaveBeenCalledWith({
      ok: true,
      usingDefaultFolder: false,
      folderName: 'chosen'
    })
  })

  it('keeps a drive root whole and gives it a name', () => {
    const drive = `D:${win32.sep}`
    expect(chosenFolder(drive, win32)).toBe(drive)
    expect(shownFolderName(drive, win32)).toBe(drive)
    const copies = win32.join(drive, 'Copies')
    expect(chosenFolder(copies + win32.sep, win32)).toBe(copies)
    expect(shownFolderName(copies, win32)).toBe('Copies')
    expect(chosenFolder('/', posix)).toBe('/')
    expect(chosenFolder('/mnt/copies/', posix)).toBe('/mnt/copies')
  })
})
