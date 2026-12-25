/**
 * VRChat's own log file, read for the instance log (owner approved,
 * 2026-11-15). VRChat tells no app over the network who is in the user's
 * room; the game writes it to a text file on this computer, and VRCX reads
 * the same file for the same reason.
 *
 * Read-only, and only these lines: who signed in to the game, the room
 * entered, players joining and leaving, leaving the room, the game closing.
 * Nothing else in the file is kept, nothing is ever written to VRChat's
 * folder, and no line is logged. Rows are saved only when the account signed
 * in to the game is the account signed in to VRX: the file says who signed
 * in, or, when it never does, the account's own arrival in a room shows it.
 *
 * The whole file is replayed after a restart; `InstanceLog` saves nothing
 * twice.
 */
import { lstat, open, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'

/** VRChat's line prefix is a fixed width: time, level, " -  ". */
const MESSAGE_OFFSET = 34
const BEHAVIOUR = '[Behaviour] '
const QUIT = 'VRCApplication: HandleApplicationQuit'
const STAMP = /^(\d{4})\.(\d{2})\.(\d{2}) (\d{2}):(\d{2}):(\d{2}) /
/** "Name (usr_…)": the id is the last bracket, so a name may hold brackets. */
const PLAYER = /^(.*) \(([A-Za-z0-9_-]{1,64})\)$/
const LOG_FILE = /^output_log_[0-9_-]+\.txt$/
/** Lines longer than this are not ones VRX reads. */
const MAX_LINE_LENGTH = 1_024
const CHUNK_BYTES = 1_048_576
/** Most bytes read in one pass, so a huge log never holds main for long. */
const MAX_BYTES_PER_PASS = 32 * CHUNK_BYTES
/** Newest log files looked at. VRChat keeps only a few itself. */
const MAX_FILES = 8
/** Most arrivals and leavings held for one room while it is not yet known
 *  whose game the file is from. A room past this is left out. */
const MAX_HELD_EVENTS = 4_000
/** How often the folder is looked at. Local files only; no request is made. */
export const VRCHAT_LOG_INTERVAL_MS = 5_000
/** A room with no new log lines for this long gets a "is the game still open" check. */
const QUIET_BEFORE_RUNNING_CHECK_MS = 60_000

export type VrchatLogEvent =
  | { type: 'user'; userId: string }
  | { type: 'world-name'; worldName: string; at: number }
  | { type: 'enter'; instanceId: string; at: number }
  | { type: 'joined'; platformUserId: string; displayName: string; at: number }
  | { type: 'left'; platformUserId: string; at: number }
  | { type: 'exit'; at: number }

/** One line of VRChat's log, or null for a line VRX does not read. */
export function parseVrchatLogLine(line: string): VrchatLogEvent | null {
  if (line.length <= MESSAGE_OFFSET || line.length > MAX_LINE_LENGTH) return null
  const isBehaviour = line.startsWith(BEHAVIOUR, MESSAGE_OFFSET)
  if (!isBehaviour && !line.startsWith(QUIT, MESSAGE_OFFSET)) return null
  const stamp = STAMP.exec(line)
  if (stamp === null) return null
  // The game writes local time.
  const at = new Date(
    Number(stamp[1]),
    Number(stamp[2]) - 1,
    Number(stamp[3]),
    Number(stamp[4]),
    Number(stamp[5]),
    Number(stamp[6])
  ).getTime()
  if (!Number.isFinite(at)) return null
  if (!isBehaviour) return { type: 'exit', at }

  const message = line.slice(MESSAGE_OFFSET + BEHAVIOUR.length).trimEnd()
  if (message.startsWith('OnPlayerJoined ')) {
    const player = readPlayer(message.slice('OnPlayerJoined '.length))
    if (player === null || player.displayName.trim() === '') return null
    return { type: 'joined', ...player, at }
  }
  if (message.startsWith('OnPlayerLeft ')) {
    const player = readPlayer(message.slice('OnPlayerLeft '.length))
    return player === null ? null : { type: 'left', platformUserId: player.platformUserId, at }
  }
  if (message.startsWith('Entering Room: ')) {
    const worldName = message.slice('Entering Room: '.length).trim()
    return worldName === '' ? null : { type: 'world-name', worldName, at }
  }
  if (message.startsWith('Joining wrld_')) {
    // The room's own id only: the one-time join code after it is never kept.
    const instanceId = message
      .slice('Joining '.length)
      .trim()
      .replace(/~nonce\([^)]*\)/g, '')
    return /^wrld_[A-Za-z0-9-]+(:.*)?$/.test(instanceId) ? { type: 'enter', instanceId, at } : null
  }
  if (message === 'OnLeftRoom') return { type: 'exit', at }
  if (message.startsWith('User Authenticated: ')) {
    const player = readPlayer(message.slice('User Authenticated: '.length))
    return player === null ? null : { type: 'user', userId: player.platformUserId }
  }
  return null
}

function readPlayer(text: string): { displayName: string; platformUserId: string } | null {
  const match = PLAYER.exec(text)
  const displayName = match?.[1]
  const platformUserId = match?.[2]
  return displayName === undefined || platformUserId === undefined
    ? null
    : { displayName, platformUserId }
}

/** Where VRChat keeps its log on this kind of computer. */
export function vrchatLogDirectories(host: NodeJS.Platform, home: string): string[] {
  const inProfile = ['AppData', 'LocalLow', 'VRChat', 'VRChat']
  if (host === 'win32') return [join(home, ...inProfile)]
  if (host !== 'linux') return []
  // VRChat under Steam's compatibility layer.
  const inSteam = [
    'steamapps',
    'compatdata',
    '438100',
    'pfx',
    'drive_c',
    'users',
    'steamuser',
    ...inProfile
  ]
  return [
    join(home, '.local', 'share', 'Steam', ...inSteam),
    join(home, '.steam', 'steam', ...inSteam),
    join(home, '.var', 'app', 'com.valvesoftware.Steam', '.local', 'share', 'Steam', ...inSteam)
  ]
}

/** What the reader tells: the instance log's own steps. */
export interface VrchatGameLogSink {
  /** False when none of it could be saved: then it was never told. */
  batch(step: () => void): boolean
  enter(
    platform: 'vrchat',
    room: { instanceId: string; worldName: string | null; at: number }
  ): void
  nameWorld(platform: 'vrchat', worldName: string): void
  join(
    platform: 'vrchat',
    person: { platformUserId: string; displayName: string; at: number }
  ): void
  leave(platform: 'vrchat', platformUserId: string, at: number): void
  exit(platform: 'vrchat', at: number): void
}

export interface VrchatGameLogOptions {
  /** Folders to look in, first match wins. */
  directories: readonly string[]
  /** The VRChat account signed in to VRX (`usr_…`), or null. */
  accountId: () => string | null
  /** Read at each pass: whether an instance log is kept at all. */
  isEnabled: () => boolean
  /** Whether VRChat is open, for a room that has gone quiet. Null when that
   *  cannot be told, which ends no room. */
  isGameRunning: () => Promise<boolean | null>
  sink: VrchatGameLogSink
  now?: () => number
}

/** The account a pass reads for, and whether it is still the one signed in. */
interface Fence {
  accountId: string
  holds: () => boolean
}

interface HeldRoom {
  room: { instanceId: string; worldName: string | null; at: number }
  events: Array<Extract<VrchatLogEvent, { type: 'joined' | 'left' }>>
}

interface FileState {
  /** Where the next line starts: everything before it was told. */
  offset: number
  /** Who signed in to the game in this file; null until the file says. */
  user: string | null
  worldName: string | null
  inRoom: boolean
  /** The sink was told about the room the file is in. */
  told: boolean
  /** A room in a file that never said who signed in, held back until the
   *  account's own arrival in it shows whose game this is. */
  held: HeldRoom | null
  /** The time on the last line read. */
  lastAt: number
  /** When the file last grew, on VRX's clock. */
  grewAt: number
  done: boolean
}

function newFileState(now: number): FileState {
  return {
    offset: 0,
    user: null,
    worldName: null,
    inRoom: false,
    told: false,
    held: null,
    lastAt: 0,
    grewAt: now,
    done: false
  }
}

export class VrchatGameLog {
  private readonly files = new Map<string, FileState>()
  private timer: ReturnType<typeof setInterval> | null = null
  private running: Promise<void> | null = null
  private directory: string | null = null
  /** Goes up at every `reset`, so a pass begun before it saves nothing after. */
  private generation = 0
  private readonly now: () => number

  constructor(private readonly options: VrchatGameLogOptions) {
    this.now = options.now ?? Date.now
  }

  start(): void {
    if (this.timer !== null || this.options.directories.length === 0) return
    this.timer = setInterval(() => void this.pass(), VRCHAT_LOG_INTERVAL_MS)
    this.timer.unref()
    void this.pass()
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
  }

  /** An account boundary, or saving turned off: read from the start next time. */
  reset(): void {
    this.generation += 1
    this.files.clear()
  }

  /** One look at the folder. Passes never overlap, and never throw. */
  pass(): Promise<void> {
    this.running ??= this.read()
      .catch(() => undefined)
      .finally(() => {
        this.running = null
      })
    return this.running
  }

  private async read(): Promise<void> {
    if (!this.options.isEnabled()) {
      this.files.clear()
      return
    }
    const accountId = this.options.accountId()
    if (accountId === null) return
    // The pass waits on the disk between steps. Whatever it read belongs to
    // the account signed in when it began: after a wait, nothing is told
    // unless that account is still the one signed in and no `reset` came.
    const generation = this.generation
    const fence: Fence = {
      accountId,
      holds: () => this.generation === generation && this.options.accountId() === accountId
    }
    try {
      await this.readFiles(fence)
    } finally {
      // What this pass took in was read for someone else: start over.
      if (!fence.holds()) this.files.clear()
    }
  }

  private async readFiles(fence: Fence): Promise<void> {
    const directory = await this.findDirectory()
    if (directory === null || !fence.holds()) return
    const names = (await readdir(directory))
      .filter((name) => LOG_FILE.test(name))
      .sort()
      .slice(-MAX_FILES)
    if (!fence.holds()) return
    for (const name of [...this.files.keys()]) {
      if (!names.includes(name)) this.files.delete(name)
    }
    let budget = MAX_BYTES_PER_PASS
    for (const [index, name] of names.entries()) {
      const newest = index === names.length - 1
      const state = this.files.get(name) ?? newFileState(this.now())
      this.files.set(name, state)
      if (state.done) continue
      const result = await this.readFile(join(directory, name), state, fence, budget)
      if (!fence.holds()) return
      if (result !== null) {
        budget -= result.read
        if (!result.reachedEnd) return
      }
      if (!newest) {
        // A game session that is over: a room never left ended with it. One
        // that cannot be read waits for the next launch, never for a later
        // pass: told after a newer room, its own would end that one.
        this.leaveRoom(state, state.lastAt)
        state.done = true
      } else if (state.inRoom && this.now() - state.grewAt >= QUIET_BEFORE_RUNNING_CHECK_MS) {
        state.grewAt = this.now()
        const running = await this.options.isGameRunning()
        if (!fence.holds()) return
        if (running === false) this.leaveRoom(state, state.lastAt)
      }
    }
  }

  /** Read what was added to one file. Null when it cannot be read right now. */
  private async readFile(
    path: string,
    state: FileState,
    fence: Fence,
    budget: number
  ): Promise<{ read: number; reachedEnd: boolean } | null> {
    let handle
    try {
      // A plain file only: never a link out of the folder.
      const info = await lstat(path)
      if (!info.isFile()) return null
      // Replaced by a shorter file: start it again.
      if (info.size < state.offset) Object.assign(state, newFileState(this.now()))
      if (info.size === state.offset) return { read: 0, reachedEnd: true }
      handle = await open(path, 'r')
      const buffer = Buffer.allocUnsafe(CHUNK_BYTES)
      let read = 0
      while (read < budget) {
        const { bytesRead } = await handle.read(buffer, 0, CHUNK_BYTES, state.offset)
        if (!fence.holds()) return null
        // Up to the last line that has its end. A whole chunk without one is
        // part of a line too long for VRX to read, and is passed over.
        const lines = buffer.subarray(0, bytesRead).lastIndexOf('\n') + 1
        const taken = lines === 0 && bytesRead === CHUNK_BYTES ? bytesRead : lines
        if (taken === 0) return { read, reachedEnd: true }
        // Nothing can be saved right now: the next pass tells the same lines.
        if (!this.tell(buffer.toString('utf8', 0, taken), state, fence.accountId)) break
        state.offset += taken
        read += taken
        state.grewAt = this.now()
      }
      return { read, reachedEnd: false }
    } catch {
      return null
    } finally {
      await handle?.close().catch(() => undefined)
    }
  }

  /** Tell the sink what whole lines say. False when it could save none of it:
   *  the file is still where it was before them. */
  private tell(lines: string, file: FileState, accountId: string): boolean {
    const { sink } = this.options
    const own = accountId.toLowerCase()
    const state = structuredClone(file)
    const isSaved = sink.batch(() => {
      for (const raw of lines.split('\n')) {
        const event = parseVrchatLogLine(raw.endsWith('\r') ? raw.slice(0, -1) : raw)
        if (event === null) continue
        if (event.type === 'user') {
          state.user = event.userId
          // The file names its user now: nothing is held on a guess any more.
          state.held = null
          continue
        }
        state.lastAt = event.at
        switch (event.type) {
          case 'world-name':
            state.worldName = event.worldName
            break
          case 'enter': {
            const room = {
              instanceId: event.instanceId,
              worldName: state.worldName,
              at: event.at
            }
            // A room the sink knows ends here, whether or not it hears of the
            // next one.
            this.leaveRoom(state, event.at)
            state.inRoom = true
            if (state.user === null) {
              state.held = { room, events: [] }
            } else if (state.user.toLowerCase() === own) {
              sink.enter('vrchat', room)
              state.told = true
            }
            state.worldName = null
            break
          }
          case 'joined':
          case 'left':
            if (!state.inRoom) break
            if (state.told) {
              this.tellPerson(event)
              break
            }
            if (state.held === null) break
            if (state.held.events.length >= MAX_HELD_EVENTS) {
              state.held = null
              break
            }
            state.held.events.push(event)
            if (event.type === 'joined' && event.platformUserId.toLowerCase() === own) {
              // The account's own arrival: this is its game, and its room.
              sink.enter('vrchat', state.held.room)
              for (const held of state.held.events) this.tellPerson(held)
              state.held = null
              state.told = true
            }
            break
          case 'exit':
            this.leaveRoom(state, event.at)
            break
        }
      }
    })
    if (isSaved) Object.assign(file, state)
    return isSaved
  }

  private tellPerson(event: Extract<VrchatLogEvent, { type: 'joined' | 'left' }>): void {
    if (event.type === 'joined') this.options.sink.join('vrchat', event)
    else this.options.sink.leave('vrchat', event.platformUserId, event.at)
  }

  /** The file's room is over. The sink hears of it only if it knew the room. */
  private leaveRoom(state: FileState, at: number): void {
    if (state.told) this.options.sink.exit('vrchat', at)
    state.inRoom = false
    state.told = false
    state.held = null
  }

  private async findDirectory(): Promise<string | null> {
    if (this.directory !== null) return this.directory
    for (const candidate of this.options.directories) {
      try {
        // The user's own folder, wherever they keep it.
        if ((await stat(candidate)).isDirectory()) {
          this.directory = candidate
          return candidate
        }
      } catch {
        // Not there: VRChat is not installed here, or not in this place.
      }
    }
    return null
  }
}
