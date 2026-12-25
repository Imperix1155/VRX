import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  HISTORY_FILE_NAME,
  HISTORY_SCHEMA_VERSION,
  HistoryDatabase,
  toActivityEntry,
  type ActivityQuery,
  type SavedActivityRow,
  type VisitQuery
} from './historyDatabase'

const VRC = 'vrchat:usr_me'
const CVR = 'chilloutvr:me-1'

function row(id: number, overrides: Partial<SavedActivityRow> = {}): SavedActivityRow {
  return {
    id,
    accountKey: VRC,
    kind: 'online',
    platformUserId: 'usr_a',
    displayName: 'Alice',
    worldName: null,
    previousName: null,
    at: 1_000 + id,
    ...overrides
  }
}

let dir: string
let path: string
const open: HistoryDatabase[] = []

function database(log = vi.fn()): HistoryDatabase {
  const created = new HistoryDatabase({ path, now: () => 42, log })
  open.push(created)
  return created
}

/** An account's saved entries, newest first. */
function saved(db: HistoryDatabase, query: Partial<ActivityQuery> = {}): SavedActivityRow[] {
  return db.newestActivity({ accounts: everyone(VRC), kinds: null, limit: 10, ...query })
}

function ids(db: HistoryDatabase, query: Partial<ActivityQuery> = {}): number[] {
  return saved(db, query).map((entry) => entry.id)
}

function everyone(...accountKeys: string[]): ActivityQuery['accounts'] {
  return accountKeys.map((accountKey) => ({ accountKey, friends: null }))
}

/** When an account's saved visits began, newest first. */
function visits(db: HistoryDatabase, query: VisitQuery['query'] = {}): number[] {
  return db.newestVisits({ accountKeys: [VRC], query, limit: 10 }).map((visit) => visit.enteredAt)
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'vrx-history-'))
  path = join(dir, HISTORY_FILE_NAME)
})

afterEach(() => {
  for (const created of open.splice(0)) created.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('HistoryDatabase', () => {
  it('saves entries to the file and reads them back after a restart', () => {
    const first = database()
    expect(first.storage).toBe('file')
    expect(first.maxActivityId()).toBe(0)
    expect(first.insertActivity(row(1))).toBe(true)
    expect(first.insertActivity(row(2, { kind: 'world', worldName: 'Pug Lounge' }))).toBe(true)
    first.close()

    const second = database()
    expect(second.storage).toBe('file')
    expect(second.maxActivityId()).toBe(2)
    expect(saved(second)).toEqual([row(2, { kind: 'world', worldName: 'Pug Lounge' }), row(1)])
  })

  it('keeps each account to its own rows', () => {
    const db = database()
    db.insertActivity(row(1))
    db.insertActivity(row(2, { accountKey: CVR, platformUserId: 'friend-1' }))
    db.insertActivity(row(3, { accountKey: 'vrchat:usr_other' }))

    expect(ids(db)).toEqual([1])
    expect(ids(db, { accounts: everyone(CVR) })).toEqual([2])
    expect(ids(db, { accounts: everyone(VRC, CVR) })).toEqual([2, 1])
    expect(ids(db, { accounts: [] })).toEqual([])
  })

  it('reads the newest that match, of the kinds and friends asked for', () => {
    const db = database()
    for (let id = 1; id <= 6; id++) {
      db.insertActivity(
        row(id, {
          kind: id % 2 === 0 ? 'offline' : 'online',
          platformUserId: id <= 3 ? 'usr_a' : 'usr_b'
        })
      )
    }
    db.insertActivity(row(7, { accountKey: CVR, platformUserId: 'usr_a' }))

    expect(ids(db, { limit: 2 })).toEqual([6, 5])
    expect(ids(db, { limit: 2, accounts: everyone(VRC, CVR) })).toEqual([7, 6])
    expect(ids(db, { kinds: ['offline'] })).toEqual([6, 4, 2])
    expect(ids(db, { accounts: [{ accountKey: VRC, friends: ['usr_b'] }] })).toEqual([6, 5, 4])
    // The same friend id under another account is someone else's row.
    const linked = [
      { accountKey: VRC, friends: ['usr_a'] },
      { accountKey: CVR, friends: ['usr_b'] }
    ]
    expect(ids(db, { accounts: linked })).toEqual([3, 2, 1])
    expect(ids(db, { accounts: [{ accountKey: VRC, friends: [] }] })).toEqual([])
  })

  it('hands every entry to a file, or keeps them all while it is locked', () => {
    const file = database()
    file.insertActivity(row(2))
    const held = new HistoryDatabase({ path: null })
    open.push(held)
    held.insertActivity(row(1))
    held.insertActivity(row(3, { accountKey: CVR }))
    const holder = new DatabaseSync(path)
    holder.exec('BEGIN IMMEDIATE')
    held.moveActivityTo(file)
    expect(ids(held, { accounts: everyone(VRC, CVR) })).toEqual([3, 1])
    holder.exec('ROLLBACK')
    holder.close()

    held.moveActivityTo(file)
    expect(ids(held, { accounts: everyone(VRC, CVR) })).toEqual([])
    expect(ids(file)).toEqual([2, 1])
    expect(ids(file, { accounts: everyone(CVR) })).toEqual([3])
  })

  it('keeps every entry here when the file fills up part way', () => {
    const file = database()
    const held = new HistoryDatabase({ path: null })
    open.push(held)
    const all = Array.from({ length: 400 }, (_, index) => 400 - index)
    for (const id of all) held.insertActivity(row(id, { displayName: 'x'.repeat(500) }))
    // A full disk, seen from SQLite.
    const { db } = file as unknown as { db: DatabaseSync }
    const { page_count: pages } = db.prepare('PRAGMA page_count').get() as { page_count: number }
    db.exec(`PRAGMA max_page_count = ${pages + 5}`)
    const limit = all.length
    held.moveActivityTo(file)
    expect([ids(held, { limit }), ids(file, { limit })]).toEqual([all, []])

    db.exec('PRAGMA max_page_count = 100000')
    held.moveActivityTo(file)
    expect([ids(held, { limit }), ids(file, { limit })]).toEqual([[], all])
  })

  it('never saves an id twice and fills a world name only once', () => {
    const db = database()
    db.insertActivity(row(1, { kind: 'world' }))
    db.insertActivity(row(1, { displayName: 'Someone else' }))
    db.setActivityWorldName(1, 'Night Market')
    db.setActivityWorldName(1, 'Changed later')

    expect(saved(db)).toEqual([row(1, { kind: 'world', worldName: 'Night Market' })])
  })

  it('forgets one account by kind, by account, or everything', () => {
    const db = database()
    db.insertActivity(row(1))
    db.insertActivity(row(2, { kind: 'offline' }))
    db.insertActivity(row(3, { accountKey: CVR }))

    db.deleteActivity(VRC, ['offline'])
    expect(ids(db)).toEqual([1])
    db.deleteActivity(VRC, null)
    expect(saved(db)).toEqual([])
    expect(ids(db, { accounts: everyone(CVR) })).toEqual([3])
    db.deleteEverything(0)
    expect(saved(db, { accounts: everyone(CVR) })).toEqual([])
  })

  it('removes entries past the age limit and beyond the row limit', () => {
    const db = database()
    for (let id = 1; id <= 5; id++) db.insertActivity(row(id, { at: id * 100 }))

    db.pruneActivity(250, 1_000)
    expect(ids(db)).toEqual([5, 4, 3])
    db.pruneActivity(null, 2)
    expect(ids(db)).toEqual([5, 4])
    db.pruneActivity(null, 2)
    expect(ids(db)).toEqual([5, 4])
  })

  it('sets a damaged file aside, never deletes it, and starts a new one', () => {
    writeFileSync(path, 'this is not a database, it is a damaged file '.repeat(200))
    const log = vi.fn()
    const db = database(log)

    expect(db.storage).toBe('file')
    expect(db.insertActivity(row(1))).toBe(true)
    expect(readdirSync(dir)).toContain('history.corrupt-42.sqlite3')
    expect(log).toHaveBeenCalledWith('history file was damaged; started a new one')
    db.close()
    expect(ids(database())).toEqual([1])
  })

  it('gives each history file its own number, kept for as long as the file is', () => {
    const first = database()
    const { fileId } = first
    expect(fileId).toEqual(expect.any(Number))
    first.close()
    const again = database()
    expect(again.fileId).toBe(fileId)
    again.close()

    writeFileSync(path, 'damaged')
    const afterDamage = database()
    expect(afterDamage.fileId).toEqual(expect.any(Number))
    expect(afterDamage.fileId).not.toBe(fileId)
    expect(new HistoryDatabase({ path: null }).fileId).toBeNull()
  })

  it('owes a deletion while another program has the file locked, and shows none of it', () => {
    const db = database()
    db.insertActivity(row(1))
    db.saveFriends(VRC, [
      { platformUserId: 'usr_a', displayName: 'Alice', since: 1, sinceKnown: true, misses: 0 }
    ])
    db.openVisit(VRC, { instanceId: 'wrld_a:1', worldName: 'Pug', enteredAt: 10 })
    const holder = new DatabaseSync(path)
    holder.exec('BEGIN IMMEDIATE')

    db.deleteEverything(20)
    // Reading works during the lock, but these rows are on their way out.
    expect(saved(db)).toEqual([])
    expect(db.insertActivity(row(2))).toBe(false)
    expect(db.job(() => true).backupTo(join(dir, 'copy.sqlite3'))).toBe('failed')
    holder.exec('ROLLBACK')

    // Saving again: only what came after the deletion is there.
    expect(db.insertActivity(row(3))).toBe(true)
    expect(saved(db)).toEqual([row(3)])
    expect(db.savedFriends(VRC)).toEqual([])
    expect(db.instanceLogFloor(VRC)).toBe(20)
    expect(holder.prepare('SELECT COUNT(*) AS n FROM visits').get()).toEqual({ n: 0 })
    holder.close()
  })

  it('runs none of a batch while another program has the file locked, and says so', () => {
    const db = database()
    const holder = new DatabaseSync(path)
    holder.exec('BEGIN IMMEDIATE')
    const step = vi.fn(() => {
      db.openVisit(VRC, { instanceId: 'wrld_a:1', worldName: 'Pug', enteredAt: 10 })
    })
    expect(db.batch(step)).toBe(false)
    expect(step).not.toHaveBeenCalled()
    holder.exec('ROLLBACK')
    holder.close()
    expect(db.batch(step)).toBe(true)
    expect(visits(db)).toEqual([10])
  })

  it('says a batch was not saved when the disk refuses the end of it', () => {
    const db = database()
    const { exec } = DatabaseSync.prototype
    const refusing = vi.spyOn(DatabaseSync.prototype, 'exec').mockImplementation(function (
      this: DatabaseSync,
      sql
    ) {
      if (sql === 'COMMIT') throw new Error('disk full')
      exec.call(this, sql)
    })
    const step = (): void => {
      db.openVisit(VRC, { instanceId: 'wrld_a:1', worldName: 'Pug', enteredAt: 10 })
    }
    expect(db.batch(step)).toBe(false)
    refusing.mockRestore()
    expect(visits(db)).toEqual([])
    expect(db.batch(step)).toBe(true)
    expect(visits(db)).toEqual([10])
  })

  it('still removes what a shorter choice deleted when a longer one follows during a lock', () => {
    const db = database()
    for (let id = 1; id <= 3; id++) db.insertActivity(row(id, { at: id * 100 }))
    for (const enteredAt of [100, 300]) {
      db.closeVisit(
        db.openVisit(VRC, { instanceId: 'wrld_a:1', worldName: null, enteredAt })!,
        enteredAt + 1
      )
    }
    const holder = new DatabaseSync(path)
    holder.exec('BEGIN IMMEDIATE')

    for (const olderThan of [250, null]) {
      db.pruneActivity(olderThan, 1_000)
      db.pruneInstanceLog(olderThan, 1_000, [])
    }
    // Everything else goes on, only no copy is made: rows past the choice may
    // show until the file is free.
    expect(ids(db)).toEqual([3, 2, 1])
    expect(db.job(() => true).backupTo(join(dir, 'copy.sqlite3'))).toBe('failed')
    expect(db.job(() => true).restoreFrom(path)).toBe('failed')
    holder.exec('ROLLBACK')
    holder.close()

    expect(ids(db)).toEqual([3])
    expect(visits(db)).toEqual([300])
    expect(db.job(() => true).backupTo(join(dir, 'copy.sqlite3'))).toBe('saved')
  })

  it('tries an owed deletion once more when it closes', () => {
    const db = database()
    db.insertActivity(row(1))
    const holder = new DatabaseSync(path)
    holder.exec('BEGIN IMMEDIATE')
    db.deleteActivity(VRC, null)
    holder.exec('ROLLBACK')
    holder.close()
    db.close()
    expect(saved(database())).toEqual([])
  })

  it('forgets saved rows at quit when the file was out of reach since launch', () => {
    const first = database()
    first.insertActivity(row(1))
    first.insertActivity(row(2, { accountKey: CVR }))
    first.close()
    // A file from before the last schema change, so opening has to write.
    const holder = new DatabaseSync(path)
    holder.exec(`PRAGMA user_version = ${HISTORY_SCHEMA_VERSION - 1}; BEGIN IMMEDIATE`)
    const locked = database()
    expect(locked.storage).toBe('memory-unavailable')
    locked.deleteActivity(VRC, null)
    holder.exec('ROLLBACK')
    holder.close()
    locked.close()

    const next = database()
    expect(saved(next)).toEqual([])
    expect(saved(next, { accounts: everyone(CVR) })).toHaveLength(1)
  })

  it('keeps a shorter choice made while the file was out of reach since launch', () => {
    const first = database()
    first.insertActivity(row(1, { at: 100 }))
    first.insertActivity(row(2, { at: 200 }))
    first.close()
    const holder = new DatabaseSync(path)
    holder.exec(`PRAGMA user_version = ${HISTORY_SCHEMA_VERSION - 1}; BEGIN IMMEDIATE`)
    const locked = database()
    expect(locked.storage).toBe('memory-unavailable')
    locked.pruneActivity(150, 100)
    locked.pruneActivity(null, 100)
    holder.exec('ROLLBACK')
    holder.close()
    locked.close()

    expect(ids(database())).toEqual([2])
  })

  it('leaves a healthy file in place when another program has it locked', () => {
    const first = database()
    first.insertActivity(row(1))
    first.close()
    // A file from before the last schema change, so opening has to write.
    const holder = new DatabaseSync(path)
    holder.exec(`PRAGMA user_version = ${HISTORY_SCHEMA_VERSION - 1}; BEGIN IMMEDIATE`)
    const locked = database()
    expect(locked.storage).toBe('memory-unavailable')
    expect(locked.insertActivity(row(2))).toBe(true)
    locked.close()
    holder.exec('ROLLBACK')
    holder.close()

    expect(readdirSync(dir).filter((name) => name.includes('corrupt'))).toEqual([])
    const next = database()
    expect(next.storage).toBe('file')
    expect(ids(next)).toEqual([1])
  })

  it('leaves a file from a newer version untouched and saves nothing', () => {
    const newer = new DatabaseSync(path)
    newer.exec(
      `CREATE TABLE future (id INTEGER); PRAGMA user_version = ${HISTORY_SCHEMA_VERSION + 1}`
    )
    newer.close()
    const log = vi.fn()

    const db = database(log)
    expect(db.storage).toBe('memory-newer-file')
    // The session still works, in memory.
    expect(db.insertActivity(row(1))).toBe(true)
    expect(ids(db)).toEqual([1])
    db.close()

    expect(readdirSync(dir).filter((name) => name.includes('corrupt'))).toEqual([])
    const check = new DatabaseSync(path)
    expect(check.prepare('PRAGMA user_version').get()).toEqual({
      user_version: HISTORY_SCHEMA_VERSION + 1
    })
    expect(check.prepare("SELECT name FROM sqlite_master WHERE name = 'activity'").get()).toBe(
      undefined
    )
    check.close()
  })

  it('runs in memory when the folder cannot be used', () => {
    path = join(dir, 'missing-folder', HISTORY_FILE_NAME)
    const log = vi.fn()
    const db = database(log)

    expect(db.storage).toBe('memory-unavailable')
    expect(db.insertActivity(row(1))).toBe(true)
    expect(db.maxActivityId()).toBe(1)
    expect(log).toHaveBeenCalledWith('history file is unavailable; saving is off for this session')
  })

  it('skips rows that are not usable instead of failing the read', () => {
    const db = database()
    db.insertActivity(row(1))
    db.close()
    const raw = new DatabaseSync(path)
    raw.exec(`
      INSERT INTO activity (id, account_key, kind, user_id, display_name, world_name, at)
      VALUES (2, '${VRC}', 'made-up', 'usr_a', 'Alice', NULL, 5),
             (3, '${VRC}', 'online', '', 'Alice', NULL, 5),
             (4, '${VRC}', 'online', 'usr_a', 'Alice', '', 5)
    `)
    raw.close()

    expect(saved(database())).toEqual([row(4, { at: 5 }), row(1)])
  })

  it('answers quietly after it is closed', () => {
    const log = vi.fn()
    const db = database(log)
    db.close()
    db.close()

    expect(db.insertActivity(row(1))).toBe(false)
    expect(saved(db)).toEqual([])
    expect(db.maxActivityId()).toBe(0)
    expect(() => db.pruneActivity(1, 1)).not.toThrow()
  })

  it('logs nothing about the rows it handles', () => {
    writeFileSync(path, 'damaged')
    const log = vi.fn()
    const db = database(log)
    db.insertActivity(row(1, { displayName: 'Private Name', worldName: 'Private World' }))

    expect(JSON.stringify(log.mock.calls)).not.toMatch(/Private|usr_/)
  })
})

describe('the writes of a job that waits (HistoryDatabase.job)', () => {
  const friendOf = (db: HistoryDatabase): ReturnType<HistoryDatabase['savedFriend']> =>
    db.savedFriend(VRC, 'usr_a')
  const visit = { instanceId: 'wrld_a:1', worldName: 'Home', enteredAt: 100, leftAt: 400 }
  const stay = { platformUserId: 'usr_a', displayName: 'Alice', joinedAt: 150, leftAt: 300 }

  function withFriend(): HistoryDatabase {
    const db = database()
    db.saveFriends(VRC, [
      { platformUserId: 'usr_a', displayName: 'Alice', since: 900, sinceKnown: false, misses: 0 }
    ])
    return db
  }

  it('writes while the job holds', () => {
    const db = withFriend()
    const writes = db.job(() => true)
    let ran = false
    expect(
      writes.batch(() => {
        ran = true
        expect(writes.importFriendSince(VRC, 'usr_a', 500)).toBe(true)
        expect(writes.importNameChange(VRC, 'usr_a', 'Al', 450)).toBe(true)
        expect(writes.importVisit(VRC, visit, [stay])).toBe(true)
      })
    ).toBe(true)
    expect(ran).toBe(true)
    expect(friendOf(db)).toMatchObject({ since: 500, sinceKnown: true })
    expect(db.nameChanges(VRC, 'usr_a', 5)).toEqual([{ previousName: 'Al', at: 450 }])
    expect(db.metFacts(VRC, 'usr_a')).toMatchObject({ times: 1 })
  })

  it('asks at every write, and writes nothing from the moment the answer is no', () => {
    const db = withFriend()
    let holds = true
    const writes = db.job(() => holds)
    expect(writes.importFriendSince(VRC, 'usr_a', 500)).toBe(true)

    holds = false
    let ran = false
    expect(writes.holds()).toBe(false)
    expect(writes.batch(() => (ran = true))).toBe(false)
    expect(ran).toBe(false)
    expect(writes.importFriendSince(VRC, 'usr_a', 100)).toBe(false)
    expect(writes.importNameChange(VRC, 'usr_a', 'Al', 450)).toBe(false)
    expect(writes.importVisit(VRC, visit, [stay])).toBe(false)
    const copy = join(dir, 'copy.sqlite3')
    expect(writes.backupTo(copy)).toBe('stopped')
    expect(writes.restoreFrom(copy)).toBe('stopped')

    expect(readdirSync(dir)).not.toContain('copy.sqlite3')
    expect(friendOf(db)).toMatchObject({ since: 500 })
    expect(db.nameChanges(VRC, 'usr_a', 5)).toEqual([])
    expect(db.metFacts(VRC, 'usr_a')).toBeNull()
  })

  it('stops part way through a batch when the answer changes inside it', () => {
    const db = withFriend()
    let holds = true
    const writes = db.job(() => holds)
    writes.batch(() => {
      expect(writes.importVisit(VRC, visit, [stay])).toBe(true)
      holds = false
      expect(writes.importVisit(VRC, { ...visit, enteredAt: 900_000, leftAt: 900_500 }, [])).toBe(
        false
      )
    })
    expect(visits(db)).toEqual([100])
  })

  it('offers these writes nowhere else', () => {
    // A job that waits must say what has to stay true. Each line below fails
    // the type check the day its write can be reached without doing so.
    const db = database()
    const direct = [
      // @ts-expect-error reachable only through job()
      db.importFriendSince,
      // @ts-expect-error reachable only through job()
      db.importNameChange,
      // @ts-expect-error reachable only through job()
      db.importVisit,
      // @ts-expect-error reachable only through job()
      db.backupTo,
      // @ts-expect-error reachable only through job()
      db.restoreFrom
    ]
    expect(direct).toHaveLength(5)
    expect(Object.keys(db.job(() => true)).sort()).toEqual([
      'backupTo',
      'batch',
      'holds',
      'importFriendSince',
      'importNameChange',
      'importVisit',
      'restoreFrom'
    ])
  })
})

describe('toActivityEntry', () => {
  it('names the platform of the account a row was saved under', () => {
    expect(toActivityEntry(row(1))).toEqual({
      id: 1,
      kind: 'online',
      platform: 'vrchat',
      platformUserId: 'usr_a',
      displayName: 'Alice',
      worldName: null,
      at: 1_001
    })
    expect(toActivityEntry(row(1, { accountKey: CVR })).platform).toBe('chilloutvr')
  })
})

describe('search and dates', () => {
  const search = (db: HistoryDatabase, text: string, accounts = everyone(VRC)): number[] =>
    ids(db, { query: { text }, accounts })

  it('matches a name, a world, a platform, a current name and an earlier name', () => {
    const db = database()
    db.insertActivity(row(1, { displayName: 'Alice', worldName: 'Night Market', at: 10 }))
    db.insertActivity(row(2, { displayName: 'Alice', kind: 'offline', at: 20 }))
    db.insertActivity(row(3, { displayName: 'Bob', platformUserId: 'usr_b', at: 30 }))
    db.insertActivity(
      row(4, { accountKey: CVR, displayName: 'Cara', platformUserId: 'friend-1', at: 40 })
    )
    const both = everyone(VRC, CVR)
    db.saveFriends(VRC, [
      {
        platformUserId: 'usr_a',
        displayName: 'Robert',
        since: 1,
        sinceKnown: true,
        misses: 0
      }
    ])
    db.insertNameChange(VRC, 'usr_a', 'Carol', 5)

    expect(search(db, 'ali')).toEqual([2, 1])
    expect(search(db, 'NIGHT')).toEqual([1])
    expect(search(db, 'robert')).toEqual([2, 1])
    expect(search(db, 'carol')).toEqual([2, 1])
    expect(search(db, 'vrchat', both)).toEqual([3, 2, 1])
    expect(search(db, 'cvr', both)).toEqual([4])
    // Part of a platform's name is looked for in names and worlds, like any text.
    expect(search(db, 'cha', both)).toEqual([])
    expect(search(db, 'car', both)).toEqual([4, 2, 1])
    expect(search(db, '%')).toEqual([])
    db.insertActivity(row(5, { displayName: '100%', platformUserId: 'usr_pct', at: 50 }))
    expect(search(db, '%')).toEqual([5])

    // Letters outside A to Z, in either case, wherever a search looks.
    db.insertActivity(row(6, { displayName: 'ÉLODIE', platformUserId: 'usr_e', at: 60 }))
    db.insertActivity(row(7, { displayName: 'x', worldName: 'Кафе', platformUserId: 'usr_x' }))
    db.insertNameChange(VRC, 'usr_x', 'ΑΛΕΞ', 6)
    expect(search(db, 'élodie')).toEqual([6])
    expect(search(db, 'КАФЕ')).toEqual([7])
    expect(search(db, 'αλεξ')).toEqual([7])
    db.insertActivity(row(8, { displayName: 'y', worldName: 'ΚΟΣΜΟΣ', platformUserId: 'usr_y' }))
    for (const text of ['ΚΟΣ', 'κος', 'κοσ']) expect(search(db, text)).toEqual([8])
    expect(search(db, 'é%')).toEqual([])
  })

  it('includes the first and last moment, together with a search and a kind', () => {
    const db = database()
    for (let id = 1; id <= 5; id++) {
      db.insertActivity(row(id, { displayName: 'Alice', kind: 'online', at: id * 100 }))
    }
    db.insertActivity(row(6, { displayName: 'Alice', kind: 'offline', at: 350 }))
    db.insertActivity(
      row(7, { displayName: 'Bob', platformUserId: 'usr_b', kind: 'online', at: 500 })
    )

    expect(ids(db, { query: { from: 200, to: 400 } })).toEqual([6, 4, 3, 2])
    expect(ids(db, { query: { from: 200, to: 200 } })).toEqual([2])
    expect(ids(db, { query: { from: 201, to: 299 } })).toEqual([])
    expect(ids(db, { query: { text: 'alice', from: 300 }, kinds: ['online'] })).toEqual([5, 4, 3])
  })

  it('gives a file from an earlier version the index a date window reads', () => {
    const created = database()
    created.close()
    const prepared = new DatabaseSync(path)
    prepared.exec('DROP INDEX IF EXISTS activity_by_account_time')
    prepared.exec('PRAGMA user_version = 1')
    prepared.close()

    database().close()
    const raw = new DatabaseSync(path, { readOnly: true })
    try {
      expect(raw.prepare('PRAGMA user_version').get()).toEqual({
        user_version: HISTORY_SCHEMA_VERSION
      })
      const names = (
        raw
          .prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'activity'`)
          .all() as Array<{
          name: string
        }>
      ).map((index) => index.name)
      expect(names).toContain('activity_by_time')
      expect(names).toContain('activity_by_account_time')
    } finally {
      raw.close()
    }
  })

  it('searches 50,000 rows quickly, and a friend by any name saved for them', () => {
    const db = database()
    const rows = 50_000
    db.batch(() => {
      for (let id = 1; id <= rows; id += 1) {
        const other = id % 100 === 0
        db.insertActivity(
          row(id, {
            platformUserId: other ? 'usr_b' : 'usr_a',
            displayName: other ? 'Bea' : 'Ada',
            worldName: id === rows ? 'Night Market' : null,
            at: id
          })
        )
      }
    })
    db.insertNameChange(VRC, 'usr_a', 'Old Ada', 1)

    const timed = (text: string): { ids: number[]; ms: number } => {
      const started = performance.now()
      return { ids: search(db, text), ms: performance.now() - started }
    }
    const ada = timed('ada')
    const earlier = timed('old ada')
    const world = timed('night')
    const miss = timed('zzzz')
    expect(ada.ids).toHaveLength(10)
    expect(ada.ids[0]).toBe(rows - 1)
    expect(earlier.ids).toEqual(ada.ids)
    expect(world.ids).toEqual([rows])
    expect(miss.ids).toEqual([])
    expect(ada.ms, `name search ${ada.ms.toFixed(0)} ms`).toBeLessThan(2_000)
    expect(miss.ms, `miss search ${miss.ms.toFixed(0)} ms`).toBeLessThan(2_000)
  })

  it('matches an instance by world, person and the moment it started', () => {
    const db = database()
    const lounge = db.openVisit(VRC, {
      instanceId: 'wrld_1:1',
      worldName: 'Night Market',
      enteredAt: 1_000
    })
    const hall = db.openVisit(VRC, {
      instanceId: 'wrld_2:1',
      worldName: 'Quiet Hall',
      enteredAt: 2_000
    })
    expect(lounge).not.toBeNull()
    expect(hall).not.toBeNull()
    db.encounterJoined(VRC, lounge ?? 0, {
      platformUserId: 'usr_a',
      displayName: 'Alice',
      at: 1_000
    })
    expect(visits(db, { text: 'night' })).toEqual([1_000])
    expect(visits(db, { text: 'alice' })).toEqual([1_000])
    expect(visits(db, { text: 'vrc' })).toEqual([2_000, 1_000])
    db.encounterJoined(VRC, hall ?? 0, {
      platformUserId: 'usr_e',
      displayName: 'ÉLODIE',
      at: 2_000
    })
    expect(visits(db, { text: 'élo' })).toEqual([2_000])
    expect(visits(db, { from: 2_000, to: 2_000 })).toEqual([2_000])
    expect(visits(db, { from: 1_000, to: 1_000 })).toEqual([1_000])
    expect(visits(db, { from: 1_001, to: 1_999 })).toEqual([])
  })
})
