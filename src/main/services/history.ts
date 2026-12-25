/**
 * Saved history (owner, 2026-11-15): the Activity list, the friends list's own
 * history and the instance log, over one file (`historyDatabase.ts`).
 *
 * The lists know what to record. This class knows when: what the Kept choice
 * and the Activity page's switch save or delete, whose rows they are when an
 * account comes or goes, and what a restore or an import replaced. Whatever
 * takes rows away goes through here, so windows always hear of it. Nothing
 * here asks a platform for anything.
 */
import { isDeepStrictEqual } from 'node:util'
import {
  ACTIVITY_KEEP_DAYS,
  type ActivityFilter,
  type ActivityKeepFor,
  type FriendHistoryFacts
} from '@shared/activity'
import {
  ACTIVITY_MAX_SAVED_ROWS,
  ACTIVITY_PRUNE_INTERVAL_MS,
  ACTIVITY_PUSH_COALESCE_MS,
  INSTANCE_LOG_MAX_SAVED_VISITS
} from '@shared/constants'
import type { Settings } from '@shared/settings'
import type { Friend, Platform } from '@shared/types'
import { accountKey } from './accountSession'
import { ActivityFeed } from './activityFeed'
import type { RosterCompleteness } from './adapters/IPlatformAdapter'
import { CvrInstanceWatch, type CvrInstanceWatchOptions } from './cvrInstanceWatch'
import { FriendLog } from './friendLog'
import type { HistoryAccess, HistoryDatabase } from './historyDatabase'
import { InstanceLog } from './instanceLog'
import { VrchatGameLog, type VrchatGameLogOptions } from './vrchatGameLog'

const DAY_MS = 86_400_000

export interface HistoryOptions {
  database: HistoryDatabase
  /** The signed-in account's id on a platform, or null when none is known. */
  accountId: (platform: Platform) => string | null
  settings: () => Pick<Settings, 'showActivityPage' | 'activityKeepFor'>
  /** Whether `settings` stands in for a file that cannot be read. */
  isSettingsFallback: () => boolean
  /** A friend's name from the friends list VRX already holds. */
  friendName: (platform: Platform, platformUserId: string) => string | null
  /** Who was in a ChilloutVR room, from the read VRX already made. */
  cvrRoomMembers: CvrInstanceWatchOptions['members']
  /** Where VRChat keeps its log on this computer. */
  vrchatLogDirectories: readonly string[]
  isVrchatRunning: VrchatGameLogOptions['isGameRunning']
  /** Something a window may be showing is different now. */
  onChanged: () => void
  now?: () => number
  /** Monotonic, for the order of what friends do. */
  clock?: () => number
}

interface Choice {
  /** The Activity page is on, so its lists are filled. */
  listed: boolean
  keptFor: ActivityKeepFor
  /** What happens now is saved. */
  saving: boolean
}

export class History {
  readonly database: HistoryDatabase
  readonly activity: ActivityFeed
  readonly friends: FriendLog
  readonly rooms: InstanceLog
  /** ChilloutVR's side of the instance log. Hears the live connection. */
  readonly cvrRooms: CvrInstanceWatch
  /** VRChat's side. Reads the game's own log file. */
  private readonly vrchatRooms: VrchatGameLog
  private readonly now: () => number
  /** The choice `settingsApplied` last acted on. */
  private applied: Choice
  private pruneTimer: ReturnType<typeof setInterval> | undefined
  private notice: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly options: HistoryOptions) {
    const { database, accountId, friendName } = options
    const now = options.now ?? Date.now
    const isListed = (): boolean => this.choice().listed
    const isSaving = (): boolean => this.choice().saving
    const readKey = (platform: Platform): string | null => {
      const id = accountId(platform)
      return id === null ? null : accountKey(platform, id)
    }
    const saved: HistoryAccess = {
      database,
      readKey,
      saveKey: (platform) => (isSaving() ? readKey(platform) : null)
    }
    const onChanged = (): void => this.tellSoon()

    this.database = database
    this.now = now
    this.activity = new ActivityFeed({
      saved,
      now,
      clock: options.clock ?? (() => performance.now()),
      isEnabled: isListed,
      resolveName: friendName,
      onChanged
    })
    this.friends = new FriendLog({
      saved,
      now,
      isEnabled: isListed,
      record: (change) => this.activity.recordFriendChange(change)
    })
    this.rooms = new InstanceLog({ saved, now, keepCutoff: () => this.cutoff(), onChanged })
    this.vrchatRooms = new VrchatGameLog({
      directories: options.vrchatLogDirectories,
      accountId: () => accountId('vrchat'),
      isEnabled: isSaving,
      isGameRunning: options.isVrchatRunning,
      sink: this.rooms
    })
    this.cvrRooms = new CvrInstanceWatch({
      isEnabled: isSaving,
      ownId: () => accountId('chilloutvr'),
      members: options.cvrRoomMembers,
      nameOf: (platformUserId) => friendName('chilloutvr', platformUserId),
      sink: this.rooms,
      now
    })
    this.applied = this.choice()
  }

  /** At launch: delete what is past the Kept choice, now and a few times a day. */
  start(): void {
    this.prune()
    this.pruneTimer = setInterval(() => {
      this.prune()
      this.tellNow()
    }, ACTIVITY_PRUNE_INTERVAL_MS).unref()
    this.vrchatRooms.start()
  }

  stop(): void {
    clearInterval(this.pruneTimer)
    clearTimeout(this.notice)
    this.vrchatRooms.stop()
  }

  /** Whether history outlives this session. With the Activity page off it does
   *  not, exactly as with "until VRX closes". */
  isKept(): boolean {
    return this.choice().keptFor !== 'session'
  }

  /** Whether what happens now is saved in the file, so there is something to
   *  back up and what comes from somewhere else can join it. */
  isInFile(): boolean {
    return this.choice().saving && this.database.storage === 'file'
  }

  /** The oldest moment still kept, or null when nothing goes by age. */
  cutoff(): number | null {
    const days = ACTIVITY_KEEP_DAYS[this.choice().keptFor]
    return days === null ? null : this.now() - days * DAY_MS
  }

  /** A friends list was read. */
  rosterRead(
    platform: Platform,
    friends: readonly Friend[],
    completeness: RosterCompleteness
  ): void {
    this.activity.seedRoster(platform, friends)
    this.friends.rosterRead(platform, friends, completeness)
  }

  /** What is saved about one friendship. */
  friendFacts(platform: Platform, friendId: string): FriendHistoryFacts {
    return {
      ...this.friends.facts(platform, friendId),
      met: this.rooms.met(platform, friendId)
    }
  }

  /** An account is signed in: windows can read what it saved. */
  signedIn(): void {
    this.tellNow()
  }

  /** An account is gone: what it saved stays in the file, under its own key. */
  clearPlatform(platform: Platform): void {
    this.activity.clearPlatform(platform)
    this.friends.clearPlatform(platform)
    this.rooms.clearPlatform(platform)
    if (platform === 'vrchat') this.vrchatRooms.reset()
    else this.cvrRooms.reset()
    this.tellNow()
  }

  /** The Activity page's Clear. */
  clearActivity(platforms: readonly Platform[], filter: ActivityFilter): void {
    this.activity.clear(platforms, filter)
    this.tellNow()
  }

  /** The instance log's Clear. */
  clearRooms(platforms: readonly Platform[]): void {
    this.rooms.clear(platforms)
    this.tellNow()
  }

  /**
   * The settings were applied. A shorter Kept choice deletes what no longer
   * fits, and "Until VRX closes" or switching the page off everything saved.
   * When saving comes on, what the lists hold is saved, and both sources of
   * the instance log tell from the start what they still see.
   */
  settingsApplied(): void {
    const before = this.applied
    this.applied = this.choice()
    if (isDeepStrictEqual(this.applied, before)) return
    if (!this.applied.listed) {
      this.activity.forget()
      this.friends.forget()
    }
    if (this.applied.saving && !before.saving) this.friends.saveAll()
    this.prune()
    if (this.applied.saving !== before.saving) this.restartRooms()
    this.tellNow()
  }

  /** A backup took the place of what was saved: nothing in memory is about
   *  those rows. */
  restored(): void {
    this.activity.restored()
    this.friends.forget()
    this.rooms.forgetCurrent()
    this.prune()
    this.restartRooms()
    this.tellNow()
  }

  /** VRCX's history was brought in: the friends list in memory still holds the
   *  days it knew before. */
  imported(): void {
    this.friends.clearPlatform('vrchat')
    this.tellNow()
  }

  private choice(): Choice {
    const { showActivityPage, activityKeepFor } = this.options.settings()
    const keptFor = showActivityPage ? activityKeepFor : 'session'
    return {
      listed: showActivityPage,
      keptFor,
      // The user may have chosen to save nothing: until that can be read, the
      // file stays as it is.
      saving: keptFor !== 'session' && !this.options.isSettingsFallback()
    }
  }

  /** Save what the choice keeps, and delete what it does not. A file that
   *  could not be reached when the choice was made is put right at the next
   *  launch that opens it. */
  private prune(): void {
    // Nor is a choice made meanwhile the user's: it is not saved either.
    if (this.options.isSettingsFallback()) return
    if (!this.isKept()) {
      this.rooms.forgetCurrent()
      this.database.deleteEverything(this.now())
      return
    }
    this.activity.save()
    const cutoff = this.cutoff()
    this.database.pruneActivity(cutoff, ACTIVITY_MAX_SAVED_ROWS)
    this.database.pruneInstanceLog(cutoff, INSTANCE_LOG_MAX_SAVED_VISITS, this.rooms.inProgress())
  }

  private restartRooms(): void {
    this.vrchatRooms.reset()
    this.cvrRooms.reset()
  }

  /** Something was added: windows hear of it together with what follows. */
  private tellSoon(): void {
    this.notice ??= setTimeout(() => this.tellNow(), ACTIVITY_PUSH_COALESCE_MS).unref()
  }

  /** Rows went, came back or changed owner: windows read again at once. */
  private tellNow(): void {
    clearTimeout(this.notice)
    this.notice = undefined
    this.options.onChanged()
  }
}
