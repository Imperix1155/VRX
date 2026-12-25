/**
 * A friend's History (owner, 2026-11-15): what VRX saved about this friend,
 * opened from the History button in the friend card. One layout for a VRChat
 * friend, a ChilloutVR friend, and a linked person (both accounts in one
 * list, each row saying which platform). It reads this computer's own history
 * through main, and asks no platform for anything.
 */
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FriendHistoryFacts } from '@shared/activity'
import type { Friend } from '@shared/types'
import { asTranslate } from '../i18n/translate'
import { useActivityList, useFriendHistory } from '../queries/history'
import {
  activityTimeFormats,
  describeActivity,
  formatActivityTime,
  formatStay
} from '../utils/activityText'
import { stripInstanceSuffix } from '../utils/worldName'
import { inPlatformOrder } from '../utils/platformOrder'
import HistoryListBody from './HistoryListBody'
import LinkedDialog from './LinkedDialog'
import PlatformPill from './PlatformPill'

const DAY_MS = 86_400_000
/** Earlier names shown before "Show all". */
const NAMES_SHOWN = 3

/** How long ago, in the largest unit that fits: days, months or years. */
function ageOf(since: number, now: number, language: string): string | null {
  const days = Math.floor((now - since) / DAY_MS)
  if (days < 1) return null
  const format = new Intl.RelativeTimeFormat(language, { numeric: 'always' })
  if (days < 60) return format.format(-days, 'day')
  if (days < 730) return format.format(-Math.floor(days / 30.44), 'month')
  return format.format(-Math.floor(days / 365.25), 'year')
}

/** What is saved about one friendship: friends since and earlier names. The
 *  same rows in the same order on both platforms; a row with nothing saved
 *  is left out. */
function FriendFacts({
  facts,
  showsPlatform,
  now
}: {
  facts: FriendHistoryFacts
  showsPlatform: boolean
  now: number
}): React.JSX.Element | null {
  const { t, i18n } = useTranslation()
  const [allNames, setAllNames] = useState(false)
  const dayFormat = useMemo(
    () =>
      new Intl.DateTimeFormat(i18n.language, { year: 'numeric', month: 'short', day: 'numeric' }),
    [i18n.language]
  )
  const numberFormat = useMemo(() => new Intl.NumberFormat(i18n.language), [i18n.language])
  if (facts.since === null && facts.previousNames.length === 0 && facts.met === null) return null
  const met = facts.met
  const lastWorld =
    met === null || met.lastWorldName === null ? '' : stripInstanceSuffix(met.lastWorldName).trim()
  const lastDate = met === null ? '' : dayFormat.format(new Date(met.lastAt))
  let since: string | null = null
  if (facts.since !== null) {
    const date = dayFormat.format(new Date(facts.since))
    const age = facts.sinceKnown ? ageOf(facts.since, now, i18n.language) : null
    since = !facts.sinceKnown
      ? t('history.sinceBefore', { date })
      : age === null
        ? date
        : t('history.sinceWithAge', { date, age })
  }
  const names = allNames ? facts.previousNames : facts.previousNames.slice(0, NAMES_SHOWN)
  const label = 'w-[136px] shrink-0 text-xs text-[var(--text-dim)]'
  return (
    <div className="flex flex-col gap-[var(--space-1)]" data-history-facts={facts.platform}>
      {showsPlatform && (
        <div className="flex">
          <PlatformPill platform={facts.platform} />
        </div>
      )}
      <dl className="flex flex-col gap-[var(--space-1)]">
        {since !== null && (
          <div className="flex items-baseline gap-[var(--space-3)]">
            <dt className={label}>{t('history.sinceLabel')}</dt>
            <dd className="min-w-0 flex-1 text-[13px] text-[var(--text)]">{since}</dd>
          </div>
        )}
        {/* From the instance log: the same three rows on both platforms. */}
        {met !== null && (
          <>
            <div className="flex items-baseline gap-[var(--space-3)]">
              <dt className={label}>{t('history.lastLabel')}</dt>
              <dd
                className="min-w-0 flex-1 truncate text-[13px] text-[var(--text)]"
                title={met.lastWorldName ?? undefined}
              >
                {lastWorld === ''
                  ? lastDate
                  : t('history.lastIn', { date: lastDate, world: lastWorld })}
              </dd>
            </div>
            <div className="flex items-baseline gap-[var(--space-3)]">
              <dt className={label}>{t('history.timesLabel')}</dt>
              <dd className="min-w-0 flex-1 text-[13px] tabular-nums text-[var(--text)]">
                {numberFormat.format(met.times)}
              </dd>
            </div>
            <div className="flex items-baseline gap-[var(--space-3)]">
              <dt className={label}>{t('history.togetherLabel')}</dt>
              <dd className="min-w-0 flex-1 text-[13px] text-[var(--text)]">
                {formatStay(met.togetherMs, asTranslate(t))}
              </dd>
            </div>
          </>
        )}
        {names.length > 0 && (
          <div className="flex items-baseline gap-[var(--space-3)]">
            <dt className={label}>{t('history.namesLabel')}</dt>
            <dd className="min-w-0 flex-1">
              <ul className="flex flex-col gap-[2px]">
                {names.map((change) => (
                  <li
                    key={`${change.until}-${change.name}`}
                    className="flex items-baseline gap-[var(--space-2)] text-[13px]"
                  >
                    <span className="min-w-0 truncate text-[var(--text)]" title={change.name}>
                      {change.name}
                    </span>
                    <span className="shrink-0 whitespace-nowrap text-xs text-[var(--text-dim)]">
                      {t('history.nameUntil', { date: dayFormat.format(new Date(change.until)) })}
                    </span>
                  </li>
                ))}
              </ul>
              {!allNames && facts.previousNames.length > NAMES_SHOWN && (
                <button
                  type="button"
                  onClick={() => setAllNames(true)}
                  className="mt-[var(--space-1)] rounded-control px-[var(--space-2)] py-[2px] text-xs text-[var(--text-dim)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] motion-safe:transition-colors"
                >
                  {t('history.showAllNames', { count: facts.previousNames.length })}
                </button>
              )}
            </dd>
          </div>
        )}
      </dl>
    </div>
  )
}

export default function FriendHistoryDialog({
  accounts,
  name,
  onClose
}: {
  /** The account shown, or a linked person's accounts. */
  accounts: readonly Friend[]
  name: string
  onClose: () => void
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const ordered = inPlatformOrder([...accounts])
  const friends = ordered.map(({ platform, platformUserId }) => ({
    platform,
    friendId: platformUserId
  }))
  const platforms = [...new Set(ordered.map((account) => account.platform))]
  const list = useActivityList({ platforms, filter: 'all', friends })
  const facts = useFriendHistory(friends).filter(
    (item) => item.since !== null || item.previousNames.length > 0 || item.met !== null
  )

  const formats = useMemo(() => activityTimeFormats(i18n.language), [i18n.language])
  const now = new Date()
  const showsPlatform = platforms.length > 1
  const translate = asTranslate(t)

  return (
    <LinkedDialog title={t('history.title', { name })} onClose={onClose}>
      {/* One platform: its name once, here. Two: each row carries its own. */}
      {!showsPlatform && platforms[0] && (
        <div className="mb-[var(--space-3)] flex">
          <PlatformPill platform={platforms[0]} />
        </div>
      )}
      {facts.length > 0 && (
        <section
          aria-label={t('history.factsAria')}
          className="mb-[var(--space-4)] flex flex-col gap-[var(--space-3)]"
        >
          {facts.map((item) => (
            <FriendFacts
              key={`${item.platform}:${item.friendId}`}
              facts={item}
              showsPlatform={showsPlatform}
              now={now.getTime()}
            />
          ))}
        </section>
      )}
      <section aria-label={t('history.activityHeading')}>
        <h3 className="mb-[var(--space-2)] text-[10.5px] font-semibold tracking-widest text-[var(--text-dim)] uppercase">
          {t('history.activityHeading')}
        </h3>
        <div className="max-h-[min(360px,50vh)] overflow-y-auto pr-[var(--space-1)]">
          <HistoryListBody
            list={list}
            loading={t('history.loading')}
            error={t('history.error')}
            empty={
              <div className="py-[var(--space-4)] text-center">
                <p className="text-sm font-semibold text-[var(--text-dim)]">
                  {t('history.emptyHeading')}
                </p>
                <p className="mx-auto mt-[var(--space-1)] max-w-[40ch] text-balance text-xs text-[var(--text-dim)]">
                  {t('history.emptyHint')}
                </p>
              </div>
            }
          >
            <ol className="flex flex-col gap-[6px]">
              {list.rows.map((entry) => {
                const at = new Date(entry.at)
                return (
                  <li key={entry.id} className={`platform-row platform-row--${entry.platform}`}>
                    <div className="flex w-full items-center gap-[var(--space-3)] px-[var(--space-3)] py-[var(--space-2)]">
                      {/* The full world name on hover, a "(#…)" tag included, like
                          the Activity page (owner rule VRX-199). */}
                      <span
                        className="min-w-0 flex-1 truncate text-[13px] text-[var(--text)]"
                        title={entry.worldName ?? undefined}
                      >
                        {describeActivity(entry, translate)}
                      </span>
                      {showsPlatform && (
                        <span className="flex w-[88px] shrink-0">
                          <PlatformPill platform={entry.platform} className="w-full" />
                        </span>
                      )}
                      <time
                        dateTime={at.toISOString()}
                        className="shrink-0 whitespace-nowrap text-right text-xs tabular-nums text-[var(--text-dim)]"
                      >
                        {formatActivityTime(at, now, formats)}
                      </time>
                    </div>
                  </li>
                )
              })}
            </ol>
          </HistoryListBody>
        </div>
      </section>
    </LinkedDialog>
  )
}
