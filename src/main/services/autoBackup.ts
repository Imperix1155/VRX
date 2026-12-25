/**
 * Scheduled local copies of this computer's VRX data (owner, 2026-11-25).
 * Off until the user turns it on. While VRX is open, a due check writes one
 * directory: a history snapshot from the database, plus the JSON files that
 * are really in the data folder. Nothing is uploaded, and a path stays here.
 */
import { constants, renameSync, type Dirent } from 'node:fs'
import {
  access,
  copyFile,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile
} from 'node:fs/promises'
import nodePath, { basename, isAbsolute, join, relative, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type {
  AutoBackupFolderResult,
  AutoBackupInterval,
  AutoBackupProblem,
  AutoBackupRestoreResult,
  AutoBackupStatus
} from '@shared/autoBackup'
import type { HistoryRestored } from '@shared/historyTransfer'
import { errorCode } from './errorCode'

const HISTORY_FILE = 'history.sqlite3'
const JSON_FILES = ['settings.json', 'social.json', 'link-graph.json'] as const
const COPY_FILES = [HISTORY_FILE, ...JSON_FILES] as const
const STATE_FILE = 'auto-backup.json'
const DEFAULT_FOLDER_NAME = 'backups'
/** Copies hold friends' activity: on POSIX only the owner may open the folder. */
const PRIVATE_DIR = 0o700
const CHECK_EVERY_MS = 15 * 60 * 1000
const STAMP = String.raw`\d{8}T\d{9}Z`
const BACKUP_DIR = new RegExp(`^vrx-backup-${STAMP}$`)
const BACKUP_PARTIAL = new RegExp(`^vrx-backup-${STAMP}\\.partial$`)
const SAFETY_DIR = new RegExp(`^vrx-safety-${STAMP}$`)
const SAFETY_PARTIAL = new RegExp(`^vrx-safety-${STAMP}\\.partial$`)
const DAY_MS = 24 * 60 * 60 * 1000
/** How long at least the copy a restore made of what it replaced stays. */
const SAFETY_STAYS_MS = 7 * DAY_MS
const INTERVAL_MS: Record<AutoBackupInterval, number> = {
  daily: DAY_MS,
  '3d': 3 * DAY_MS,
  weekly: 7 * DAY_MS
}

export interface AutoBackupOptions {
  userDataDir: () => string
  /** The same `backupTo` a manual backup uses. It must not copy the live file. */
  snapshotHistory: (destinationPath: string) => 'saved' | 'failed' | 'stopped'
  /** The number of the history file in use, null while none can be used. */
  historyId: () => number | null
  /** The user's choice to keep history, whether or not its file can be used. */
  keepsHistory: () => boolean
  settings: () => {
    autoBackup: boolean
    autoBackupInterval: AutoBackupInterval
    autoBackupKeep: number
  }
  now: () => number
  /** Whether a chosen folder belongs to a game, VRCX or CVRX. */
  isOffLimits: (folder: string) => Promise<boolean>
  /** `beforeReplace` runs right before the rows are replaced, with nothing
   *  awaited in between; on a false they are not. */
  restoreHistory: (sourcePath: string, beforeReplace: () => boolean) => Promise<HistoryRestored>
  /** One at a time, also with a VRCX import and a manual backup or restore.
   *  Answers `failed` when the run throws. */
  inTurn: <T>(run: () => Promise<T>, failed: T) => Promise<T>
  /**
   * Run before the JSON files are copied. Settings land on disk a moment
   * after the change is applied, so a backup started by that change would
   * otherwise copy the previous file.
   */
  beforeCopy?: () => void
  /** A fixed sentence. Never a path, a name, a row, or file bytes. */
  log: (message: string) => void
  /** Fired when a window should read status again. */
  onChanged?: () => void
}

export interface AutoBackup {
  check: () => Promise<void>
  status: () => Promise<AutoBackupStatus>
  setDirectory: (absolutePath: string | null) => Promise<AutoBackupFolderResult>
  restore: (id: string) => Promise<AutoBackupRestoreResult>
  start: () => void
  stop: () => void
}

interface BackupState {
  /** Null is VRX's own folder. Undefined: a choice was made but cannot be read. */
  directory: string | null | undefined
  lastError: AutoBackupProblem | null
}

interface ReadCopy {
  createdAt: number
  history: Manifest['history']
  bytes: number
  hasHistory: boolean
}

interface ListedCopy extends ReadCopy {
  name: string
  /** A safety copy: what a restore was about to replace. */
  beforeRestore: boolean
}

type CopyPrefix = 'vrx-backup' | 'vrx-safety'
/** `off`: automatic backups were switched off before the copy was finished. */
type CopyOutcome = 'saved' | 'failed' | 'integrity' | 'off'

interface WrittenCopy {
  outcome: CopyOutcome
  /** The directory name. There is no such directory unless `outcome` is `saved`. */
  name: string
}

function emptyState(): BackupState {
  return { directory: null, lastError: null }
}

function unknownState(): BackupState {
  return { directory: undefined, lastError: 'folder' }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** `20261125T053301123Z`: sorts by time, and is a file name everywhere. */
function formatStamp(ms: number): string {
  return new Date(ms).toISOString().replace(/[-:.]/g, '')
}

/** Without its trailing separator, except a root: `D:` alone is not that drive. */
export function chosenFolder(folder: string, path: typeof nodePath = nodePath): string {
  const isRoot = folder === path.parse(folder).root
  return folder.endsWith(path.sep) && !isRoot ? folder.slice(0, -1) : folder
}

/** What the card calls a chosen folder. A drive root has no last part. */
export function shownFolderName(folder: string, path: typeof nodePath = nodePath): string {
  return path.basename(folder) || folder
}

/** A stamp more than a day ahead was written while the clock was wrong. It says
 *  nothing about age. */
const isMisdated = (copy: ListedCopy, now: number): boolean => copy.createdAt > now + DAY_MS

/** Newest first, and what a wrong clock dated last. */
function newestFirst(copies: readonly ListedCopy[], now: number): ListedCopy[] {
  return copies.toSorted(
    (a, b) =>
      Number(isMisdated(a, now)) - Number(isMisdated(b, now)) ||
      b.createdAt - a.createdAt ||
      (a.name < b.name ? 1 : -1)
  )
}

/** A backup id is only the directory name. Anything else is not a copy. */
export function isBackupId(id: string): boolean {
  return BACKUP_DIR.test(id) || SAFETY_DIR.test(id)
}

function parseState(raw: unknown): BackupState {
  if (!isRecord(raw)) return unknownState()
  const chosen = raw.directory
  if (chosen !== null && (typeof chosen !== 'string' || !isAbsolute(chosen))) return unknownState()
  const lastError =
    raw.lastError === 'failed' || raw.lastError === 'folder' || raw.lastError === 'integrity'
      ? raw.lastError
      : null
  return { directory: chosen, lastError }
}

/**
 * A file that is there but cannot be read, now or at all, is not "no folder
 * chosen": that would back up to VRX's own folder without a word. Nothing is
 * written until the file reads again or the user chooses a folder.
 */
async function readState(userData: string): Promise<BackupState> {
  try {
    return parseState(JSON.parse(await readFile(join(userData, STATE_FILE), 'utf8')) as unknown)
  } catch (error) {
    return errorCode(error) === 'ENOENT' ? emptyState() : unknownState()
  }
}

async function writeState(userData: string, state: BackupState): Promise<void> {
  const temp = join(userData, `${STATE_FILE}.tmp`)
  await writeFile(temp, JSON.stringify(state), 'utf8')
  await flushToDisk(temp)
  await rename(temp, join(userData, STATE_FILE))
}

async function readEntries(folder: string): Promise<Dirent[]> {
  try {
    return await readdir(folder, { withFileTypes: true })
  } catch {
    return []
  }
}

/** True when `child` is a real path strictly inside `parent`. */
async function contained(parent: string, child: string): Promise<boolean> {
  try {
    const rel = relative(await realpath(parent), await realpath(child))
    return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
  } catch {
    return false
  }
}

/** A folder VRX can write to and list. One it cannot list would look empty at
 *  every check, so each would add a copy and none would be cleared away. */
async function usableDirectory(folder: string): Promise<boolean> {
  if (!isAbsolute(folder)) return false
  try {
    const info = await lstat(folder)
    if (info.isSymbolicLink() || !info.isDirectory()) return false
    await access(folder, constants.W_OK | constants.X_OK)
    await readdir(folder)
    // Some drives cannot say where a folder really is. Copies there could be
    // written but never recognised again, so never listed or cleaned up.
    await realpath(folder)
    return true
  } catch {
    return false
  }
}

async function ensureDefaultFolder(userData: string): Promise<string | null> {
  const folder = join(userData, DEFAULT_FOLDER_NAME)
  try {
    await mkdir(folder, { mode: PRIVATE_DIR })
  } catch (error) {
    if (errorCode(error) !== 'EEXIST') return null
  }
  return (await usableDirectory(folder)) ? folder : null
}

/** `wanted` is asked last, right before anything is deleted. */
async function removeContainedDirectory(
  folder: string,
  name: string,
  wanted: () => boolean = () => true
): Promise<boolean> {
  if (name !== basename(name) || name.includes('..')) return false
  const target = join(folder, name)
  try {
    const info = await lstat(target)
    if (info.isSymbolicLink() || !info.isDirectory()) return false
    if (!(await contained(folder, target)) || !wanted()) return false
    await rm(target, { recursive: true })
    return true
  } catch {
    return false
  }
}

async function discard(partial: string): Promise<void> {
  await rm(partial, { recursive: true, force: true }).catch(() => undefined)
}

/** Read a database right through. A header and a length can be right while a
 *  page in between is not. */
function checkDatabase(file: string): 'ok' | 'integrity' | 'failed' {
  let db: DatabaseSync | undefined
  try {
    db = new DatabaseSync(file, { readOnly: true })
    const [first] = db.prepare('PRAGMA integrity_check').all()
    return first?.integrity_check === 'ok' ? 'ok' : 'integrity'
  } catch {
    return 'failed'
  } finally {
    db?.close()
  }
}

interface Manifest {
  createdAt: number
  files: readonly string[]
  /** The history file VRX was using (`historyId`). The first dev builds wrote
   *  neither this nor `sizes`: undefined, so such a copy belongs to no history. */
  history: number | null | undefined
  /** Bytes per file as written. Not for the history, which states its own. */
  sizes: Record<string, unknown>
}

async function readManifest(dir: string): Promise<Manifest | null> {
  const file = join(dir, 'manifest.json')
  try {
    if ((await regularFileSize(file)) === null) return null
    const raw: unknown = JSON.parse(await readFile(file, 'utf8'))
    if (!isRecord(raw) || raw.kind !== 'vrx-backup' || raw.version !== 1) return null
    // A finite number can still be no date at all, and then no list can show it.
    if (typeof raw.createdAt !== 'number' || Number.isNaN(new Date(raw.createdAt).getTime())) {
      return null
    }
    const listed = raw.files
    if (!Array.isArray(listed)) return null
    return {
      createdAt: raw.createdAt,
      files: COPY_FILES.filter((name) => listed.includes(name)),
      history: raw.history === null || typeof raw.history === 'number' ? raw.history : undefined,
      sizes: isRecord(raw.sizes) ? raw.sizes : {}
    }
  } catch {
    return null
  }
}

/** The size of a regular file, or null when there is none at that path. */
async function regularFileSize(file: string): Promise<number | null> {
  try {
    const info = await lstat(file)
    return !info.isSymbolicLink() && info.isFile() ? info.size : null
  } catch {
    return null
  }
}

/** What a flush answers when the bytes did not reach the disk. */
const LOST_WRITE = new Set(['EIO', 'ENOSPC', 'EDQUOT'])

/**
 * Put a written file on the disk itself, so a power cut cannot leave a listed
 * file empty. Some network drives refuse a flush, and a read-only file cannot
 * be opened for one: neither makes the copy bad.
 */
async function flushToDisk(file: string): Promise<void> {
  try {
    const handle = await open(file, 'r+')
    try {
      await handle.sync()
    } finally {
      await handle.close()
    }
  } catch (error) {
    if (LOST_WRITE.has(errorCode(error))) throw error
  }
}

/** A SQLite file states its own length: page size times page count. */
async function isWholeDatabase(file: string, size: number): Promise<boolean> {
  const header = Buffer.alloc(32)
  const handle = await open(file, 'r')
  try {
    await handle.read(header, 0, header.length, 0)
  } finally {
    await handle.close()
  }
  if (header.toString('latin1', 0, 16) !== 'SQLite format 3\0') return false
  const stated = header.readUInt16BE(16)
  return size === (stated === 1 ? 65536 : stated) * header.readUInt32BE(28)
}

/**
 * A finished copy, or null when a file its manifest lists is gone or cut
 * short. A damaged copy must not count: rotation would keep it and delete a
 * whole one.
 */
async function readCopy(dir: string): Promise<ReadCopy | null> {
  const manifest = await readManifest(dir)
  if (manifest === null) return null
  let bytes = 0
  for (const name of manifest.files) {
    const file = join(dir, name)
    const size = await regularFileSize(file)
    if (size === null || size !== (manifest.sizes[name] ?? size)) return null
    if (name === HISTORY_FILE && !(await isWholeDatabase(file, size).catch(() => false))) {
      return null
    }
    bytes += size
  }
  const { createdAt, history, files } = manifest
  return { createdAt, history, bytes, hasHistory: files.includes(HISTORY_FILE) }
}

/** Every whole copy in the folder, safety copies included. */
async function listCopies(folder: string): Promise<ListedCopy[]> {
  const found: ListedCopy[] = []
  for (const entry of await readEntries(folder)) {
    if (!isBackupId(entry.name) || entry.isSymbolicLink() || !entry.isDirectory()) continue
    const dir = join(folder, entry.name)
    if (!(await contained(folder, dir))) continue
    const copy = await readCopy(dir)
    if (copy !== null) {
      found.push({ name: entry.name, beforeRestore: SAFETY_DIR.test(entry.name), ...copy })
    }
  }
  return found
}

export function createAutoBackup(options: AutoBackupOptions): AutoBackup {
  let timer: ReturnType<typeof setInterval> | null = null

  const usableChoice = async (folder: string): Promise<boolean> =>
    (await usableDirectory(folder)) && !(await options.isOffLimits(folder))

  const resolveFolder = async (
    userData: string,
    directory: BackupState['directory']
  ): Promise<string | null> => {
    if (directory === null) return ensureDefaultFolder(userData)
    return directory !== undefined && (await usableChoice(directory)) ? directory : null
  }

  /** A copy of the history in use. Only these are counted, and only these are
   *  ever deleted: any other may be the last one of a history that is gone. */
  const isOfThisHistory = (copy: Pick<Manifest, 'history'>): boolean =>
    copy.history === options.historyId()

  /** The backup that says when the next one is due. While the history cannot be
   *  read there is no telling whose a copy is, so any will do. */
  const lastBackup = (copies: readonly ListedCopy[], now: number): ListedCopy | undefined => {
    const outOfReach = options.keepsHistory() && options.historyId() === null
    return newestFirst(copies, now).find(
      (copy) =>
        !copy.beforeRestore && !isMisdated(copy, now) && (outOfReach || isOfThisHistory(copy))
    )
  }

  /** Skip a symlink or anything that is not a regular file. Absent is a skip. */
  const copyRegularFile = async (source: string, dest: string): Promise<boolean> => {
    let info: Awaited<ReturnType<typeof lstat>>
    try {
      info = await lstat(source)
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return false
      throw error
    }
    if (info.isSymbolicLink() || !info.isFile()) return false
    await copyFile(source, dest)
    return true
  }

  const writeManifest = async (
    dir: string,
    createdAt: number,
    files: readonly string[]
  ): Promise<void> => {
    const sizes: Record<string, number> = {}
    for (const name of files) {
      await flushToDisk(join(dir, name))
      if (name !== HISTORY_FILE) sizes[name] = (await lstat(join(dir, name))).size
    }
    const temp = join(dir, '.manifest.json.tmp')
    await writeFile(
      temp,
      JSON.stringify({
        kind: 'vrx-backup',
        version: 1,
        createdAt,
        history: options.historyId(),
        files,
        sizes
      }),
      'utf8'
    )
    await flushToDisk(temp)
    await rename(temp, join(dir, 'manifest.json'))
  }

  const writeCopy = async (
    folder: string,
    userData: string,
    prefix: CopyPrefix,
    /** Asked again before anything is copied and before the copy counts. */
    wanted: () => boolean = () => true
  ): Promise<WrittenCopy> => {
    const createdAt = options.now()
    const name = `${prefix}-${formatStamp(createdAt)}`
    const partial = join(folder, `${name}.partial`)
    const giveUp = async (outcome: CopyOutcome): Promise<WrittenCopy> => {
      await discard(partial)
      return { outcome, name }
    }
    try {
      await mkdir(partial, { mode: PRIVATE_DIR })
      if (!wanted()) return await giveUp('off')
      options.beforeCopy?.()
      const files: string[] = []
      if (options.keepsHistory()) {
        // History is kept but its file cannot be used this session. A copy
        // without it would push the ones that have it out of the rotation.
        if (options.historyId() === null) return await giveUp('failed')
        const history = join(partial, HISTORY_FILE)
        const snapshot = options.snapshotHistory(history)
        if (snapshot === 'failed') return await giveUp('failed')
        // `stopped`: history is no longer being kept. Settings, notes and links
        // are still copied.
        if (snapshot === 'saved') {
          const checked = checkDatabase(history)
          if (checked !== 'ok') return await giveUp(checked)
          files.push(HISTORY_FILE)
        }
      }
      // A safety copy exists to hold the rows a restore replaces.
      if (prefix === 'vrx-safety' && files.length === 0) return await giveUp('failed')
      for (const fileName of JSON_FILES) {
        if (await copyRegularFile(join(userData, fileName), join(partial, fileName))) {
          files.push(fileName)
        }
      }
      await writeManifest(partial, createdAt, files)
      if (!wanted()) return await giveUp('off')
      await rename(partial, join(folder, name))
      return { outcome: 'saved', name }
    } catch {
      return giveUp('failed')
    }
  }

  /** Take the history in a safety copy again: more was saved while the copies
   *  were being written. */
  const refreshHistory = (dir: string): boolean => {
    const late = join(dir, `late-${HISTORY_FILE}`)
    if (options.snapshotHistory(late) !== 'saved' || checkDatabase(late) !== 'ok') return false
    renameSync(late, join(dir, HISTORY_FILE))
    return true
  }

  const removePartials = async (folder: string): Promise<void> => {
    for (const entry of await readEntries(folder)) {
      if (!BACKUP_PARTIAL.test(entry.name) && !SAFETY_PARTIAL.test(entry.name)) continue
      if (entry.isSymbolicLink() || !entry.isDirectory()) continue
      await removeContainedDirectory(folder, entry.name)
    }
  }

  /** After a restore: only the copy of what it replaced stays. */
  const keepOnlySafety = async (folder: string, keepName: string): Promise<void> => {
    for (const { name } of await readEntries(folder)) {
      if (name === keepName || !SAFETY_DIR.test(name)) continue
      const manifest = await readManifest(join(folder, name))
      if (manifest !== null && isOfThisHistory(manifest)) {
        await removeContainedDirectory(folder, name)
      }
    }
  }

  /**
   * Remove the oldest copies past the number to keep. Only right after a new one
   * was written and read through, so one that is whole always stays. Switched
   * off, or told to keep more, while this runs: what is left stays. A safety copy
   * is not one of that number, and goes once that many newer backups exist. Not
   * within a week, though: the next backup may come minutes after the restore it
   * can undo.
   */
  const rotate = async (folder: string): Promise<void> => {
    const now = options.now()
    const copies = newestFirst((await listCopies(folder)).filter(isOfThisHistory), now)
    for (const [index, copy] of [...copies.entries()].reverse()) {
      // More than a week ahead is a wrong clock, so that is old too.
      if (copy.beforeRestore && Math.abs(now - copy.createdAt) < SAFETY_STAYS_MS) continue
      const newer = copies.slice(0, index).filter((other) => !other.beforeRestore).length
      const extra = (): boolean => {
        const { autoBackup, autoBackupKeep } = options.settings()
        return autoBackup && newer >= autoBackupKeep
      }
      if (extra()) await removeContainedDirectory(folder, copy.name, extra)
    }
  }

  /** True when that is not what was on record already. */
  const recordProblem = async (
    userData: string,
    state: BackupState,
    lastError: AutoBackupProblem | null
  ): Promise<boolean> => {
    if (state.lastError === lastError) return false
    await writeState(userData, { ...state, lastError })
    return true
  }

  /** True when a window should read status again. */
  const runCheck = async (): Promise<boolean> => {
    const userData = options.userDataDir()
    const state = await readState(userData)
    const folder = await resolveFolder(userData, state.directory)
    if (folder === null) {
      options.log('automatic backup folder unusable')
      return recordProblem(userData, state, 'folder')
    }
    await removePartials(folder)
    const now = options.now()
    const last = lastBackup(await listCopies(folder), now)
    if (last && now - last.createdAt < INTERVAL_MS[options.settings().autoBackupInterval]) {
      return state.lastError === 'folder' && recordProblem(userData, state, null)
    }
    const wanted = (): boolean => options.settings().autoBackup
    const { outcome } = await writeCopy(folder, userData, 'vrx-backup', wanted)
    if (outcome === 'off') return false
    if (outcome !== 'saved') {
      options.log(
        outcome === 'integrity' ? 'automatic backup discarded' : 'automatic backup failed'
      )
      return recordProblem(userData, state, outcome)
    }
    options.log('automatic backup saved')
    await recordProblem(userData, state, null)
    await rotate(folder)
    return true
  }

  const check = (): Promise<void> =>
    options.inTurn(async () => {
      if (!options.settings().autoBackup) return
      let changed = true
      try {
        changed = await runCheck()
      } catch {
        options.log('automatic backup failed')
      }
      if (changed) options.onChanged?.()
    }, undefined)

  /** Where the copies are, or null while that cannot be read. */
  const shownFolder = (userData: string, directory: BackupState['directory']): string | null =>
    directory === null ? join(userData, DEFAULT_FOLDER_NAME) : (directory ?? null)

  const status = async (): Promise<AutoBackupStatus> => {
    const userData = options.userDataDir()
    const state = await readState(userData)
    const directory = state.directory
    const folder = shownFolder(userData, directory)
    const now = options.now()
    const copies = newestFirst(folder === null ? [] : await listCopies(folder), now)
    return {
      usingDefaultFolder: directory === null,
      folderName: folder === null ? '' : shownFolderName(folder),
      lastBackupAt: lastBackup(copies, now)?.createdAt ?? null,
      lastError: state.lastError,
      copies: copies.map((copy) => ({
        id: copy.name,
        createdAt: copy.createdAt,
        bytes: copy.bytes,
        hasHistory: copy.hasHistory,
        // Another installation's safety copy is one more copy here: it holds
        // nothing this one had, and the next restore leaves it alone.
        beforeRestore: copy.beforeRestore && isOfThisHistory(copy)
      }))
    }
  }

  const setDirectory = (absolutePath: string | null): Promise<AutoBackupFolderResult> =>
    options.inTurn<AutoBackupFolderResult>(
      async () => {
        const directory = absolutePath === null ? null : chosenFolder(absolutePath)
        if (directory !== null && !(await usableChoice(directory))) {
          return { ok: false, reason: 'failed' }
        }
        // A problem on record is from before this choice. The next copy says
        // whether one is left.
        await writeState(options.userDataDir(), { directory, lastError: null })
        options.onChanged?.()
        // A copy that was due may have been waiting for a folder that works.
        void check()
        return {
          ok: true,
          usingDefaultFolder: directory === null,
          folderName: directory === null ? DEFAULT_FOLDER_NAME : shownFolderName(directory)
        }
      },
      { ok: false, reason: 'failed' }
    )

  const runRestore = async (id: string): Promise<AutoBackupRestoreResult> => {
    const userData = options.userDataDir()
    const state = await readState(userData)
    // The safety copy is written there too, so it has to be a folder VRX may use.
    const folder = await resolveFolder(userData, state.directory)
    if (folder === null) return { ok: false, reason: 'failed' }
    const target = join(folder, id)
    let info: Awaited<ReturnType<typeof lstat>>
    try {
      info = await lstat(target)
    } catch {
      return { ok: false, reason: 'unknown' }
    }
    if (info.isSymbolicLink() || !info.isDirectory() || !(await contained(folder, target))) {
      return { ok: false, reason: 'unknown' }
    }
    if (!(await readCopy(target))?.hasHistory) return { ok: false, reason: 'not-a-backup' }
    const safety = await writeCopy(folder, userData, 'vrx-safety')
    if (safety.outcome !== 'saved') return { ok: false, reason: 'failed' }
    const safetyDir = join(folder, safety.name)
    const result = await options.restoreHistory(join(target, HISTORY_FILE), () =>
      refreshHistory(safetyDir)
    )
    if (result.ok) {
      await flushToDisk(join(safetyDir, HISTORY_FILE)).then(
        () => keepOnlySafety(folder, safety.name),
        // Not on the disk for certain, so the one before it stays too.
        () => undefined
      )
    } else {
      // Nothing was replaced: this safety copy holds only what is still live, and
      // an earlier one may be the last copy of rows an earlier restore replaced.
      await removeContainedDirectory(folder, safety.name)
    }
    return result
  }

  const restore = (id: string): Promise<AutoBackupRestoreResult> =>
    options.inTurn<AutoBackupRestoreResult>(
      async () => {
        if (!isBackupId(id)) return { ok: false, reason: 'unknown' }
        if (!options.keepsHistory() || options.historyId() === null) {
          return { ok: false, reason: 'off' }
        }
        const result = await runRestore(id)
        if (!result.ok) options.log('automatic restore failed')
        options.onChanged?.()
        return result
      },
      { ok: false, reason: 'failed' }
    )

  const start = (): void => {
    void check()
    if (timer !== null) return
    timer = setInterval(() => {
      void check()
    }, CHECK_EVERY_MS)
    timer.unref()
  }

  const stop = (): void => {
    if (timer === null) return
    clearInterval(timer)
    timer = null
  }

  return { check, status, setDirectory, restore, start, stop }
}
