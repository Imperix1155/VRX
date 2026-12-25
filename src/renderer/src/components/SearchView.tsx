/**
 * Search page (owner, 2026-10-31). Finds people and worlds on VRChat and
 * ChilloutVR by name. A search goes out only when the user presses Enter or
 * the Search button, never while typing, and main spaces searches out and
 * reuses answers for 5 minutes. People open their full profile in a sheet;
 * worlds open the same world sheet as Explore, with rooms and Join.
 *
 * One unified page: under ALL the two platforms' results alternate in each
 * section, so neither platform leads.
 */
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  COMMUNITY_QUERY_MAX_LENGTH,
  normalizeCommunityQuery,
  type PersonSummary
} from '@shared/community'
import type { ExploreWorld } from '@shared/explore'
import { useCommunitySearch, useSearchAgainIfRefused } from '../queries/community'
import { useFriend } from '../queries/friends'
import { useFriendsStore, shownPlatforms } from '../stores/friends'
import { interleave } from '../utils/community'
import { usePageSources } from '../hooks/usePageSources'
import { PLATFORM_NAMES } from '@shared/types'
import type { RecoverWorlds } from '../hooks/useExploreWorldSelection'
import { personCopyLink } from '../utils/copyLinks'
import BottomSheet from './BottomSheet'
import { CommunityNotices, CommunityTile, TileGrid } from './CommunityParts'
import PlatformPill from './PlatformPill'
import ProfileDetails from './ProfileDetails'
import SheetBanner from './SheetBanner'
import { SheetFacts } from './SheetFacts'
import SmallHeading from './SmallHeading'
import WorldResults from './WorldResults'

export default function SearchView(): React.JSX.Element {
  const { t } = useTranslation()
  const shown = shownPlatforms(useFriendsStore((state) => state.platformFilter))
  const [draft, setDraft] = useState('')
  const [query, setQuery] = useState<string | null>(null)
  const [tooShort, setTooShort] = useState(false)
  const vrc = useCommunitySearch('vrchat', query, shown.includes('vrchat'))
  const cvr = useCommunitySearch('chilloutvr', query, shown.includes('chilloutvr'))
  const searchAgainIfRefused = useSearchAgainIfRefused()
  const { sources, loaded, settled } = usePageSources(vrc, cvr)
  const vrcResult = loaded.vrchat
  const cvrResult = loaded.chilloutvr
  const people = useMemo(
    () => interleave([vrcResult?.people ?? [], cvrResult?.people ?? []]),
    [vrcResult, cvrResult]
  )
  const worlds = useMemo(
    () => interleave([vrcResult?.worlds ?? [], cvrResult?.worlds ?? []]),
    [vrcResult, cvrResult]
  )
  const answered = vrcResult !== null || cvrResult !== null
  // A section with nothing in it yet waits for every shown platform, so "No
  // people found." is never just the first platform's answer.
  const showPeople = answered && (people.length > 0 || settled)
  const showWorlds = answered && (worlds.length > 0 || settled)
  // An expired world card renews its reference by reading these same results
  // again (main answers from its 5 minute cache when it can).
  const recover: RecoverWorlds = async (platform) => {
    const result = await (platform === 'vrchat' ? vrc : cvr).refetch()
    return result.data?.ok ? result.data.worlds : []
  }

  const [person, setPerson] = useState<PersonSummary | null>(null)

  function submit(event: React.FormEvent): void {
    event.preventDefault()
    const next = normalizeCommunityQuery(draft)
    setTooShort(next === null && draft.trim().length > 0)
    if (next === null) return
    setPerson(null)
    setQuery(next)
    // Pressing Search again after "One moment" (or another refusal) asks again.
    searchAgainIfRefused(next, shown)
  }

  return (
    <div>
      <form
        role="search"
        onSubmit={submit}
        className="mb-[var(--space-2)] flex items-center gap-[var(--space-2)]"
      >
        <input
          type="search"
          value={draft}
          maxLength={COMMUNITY_QUERY_MAX_LENGTH}
          onChange={(event) => {
            setDraft(event.target.value)
            if (tooShort) setTooShort(false)
          }}
          placeholder={t('search.placeholder')}
          aria-label={t('search.aria')}
          aria-describedby="community-search-hint"
          className="glass-layer min-w-0 flex-1 rounded-control border border-[var(--border)] px-[var(--space-3)] py-[var(--space-2)] text-sm text-[var(--text)] placeholder:text-[var(--text-faint)] hover:bg-[color-mix(in_srgb,var(--glass-layer),var(--text)_8%)] motion-safe:transition-colors"
        />
        <button
          type="submit"
          className="glass-layer shrink-0 rounded-control border border-[var(--border)] px-[var(--space-4)] py-[var(--space-2)] text-sm font-semibold text-[var(--text)] hover:bg-[color-mix(in_srgb,var(--glass-layer),var(--text)_8%)] motion-safe:transition-colors"
        >
          {t('search.submit')}
        </button>
      </form>
      <p
        id="community-search-hint"
        role={tooShort ? 'alert' : undefined}
        className="mb-[var(--space-4)] text-xs text-[var(--text-dim)]"
      >
        {tooShort ? t('community.error.invalid-query') : t('search.hint')}
      </p>

      <CommunityNotices sources={sources} />

      <SearchResults
        people={people}
        worlds={worlds}
        showPeople={showPeople}
        showWorlds={showWorlds}
        recover={recover}
        onOpenPerson={setPerson}
      />
      <PersonSheet person={person} onClose={() => setPerson(null)} />
    </div>
  )
}

function PersonSheet({
  person,
  onClose
}: {
  person: PersonSummary | null
  onClose: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <BottomSheet
      item={person}
      itemKey={({ platform, userId }) => `${platform}:${userId}`}
      label={({ platform, displayName }) =>
        t('profile.aria', { name: displayName, platform: PLATFORM_NAMES[platform] })
      }
      collapsed={{ minHeight: '360px', maxHeight: '72vh' }}
      onClose={onClose}
    >
      {(shown, expanded) => <PersonDetails person={shown} expanded={expanded} />}
    </BottomSheet>
  )
}

function PersonDetails({
  person,
  expanded
}: {
  person: PersonSummary
  expanded: boolean
}): React.JSX.Element {
  const { t } = useTranslation()
  const { platform, userId, displayName, imageUrl } = person
  const friend = useFriend(platform, userId)
  return (
    <>
      <SheetBanner
        // Profile pictures can be huge: the copy picked for them.
        picture={{ url: imageUrl, rendition: 'original' }}
        hasFace
        height={expanded ? 'h-[240px]' : 'h-[132px]'}
        title={displayName}
        pills={[
          <PlatformPill key="platform" platform={platform} />,
          ...(friend ? [t('search.friend')] : [])
        ]}
      />
      <ProfileDetails platform={platform} userId={userId} />
      {expanded ? (
        <SheetFacts
          heading={t('sheet.moreHeading')}
          facts={[
            {
              label: t('profile.userId'),
              value: userId,
              mono: true,
              copyLink: personCopyLink(platform, userId, displayName, t)
            }
          ]}
        />
      ) : null}
    </>
  )
}

function PersonTile({
  person,
  onOpen
}: {
  person: PersonSummary
  onOpen: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const { platform, userId, displayName, imageUrl } = person
  const friend = useFriend(platform, userId)
  return (
    <CommunityTile
      platform={platform}
      title={displayName}
      detail={friend ? t('search.friend') : null}
      imageUrl={imageUrl}
      onOpen={onOpen}
      ariaLabel={t('search.openPersonAria', {
        name: displayName,
        platform: PLATFORM_NAMES[platform]
      })}
    />
  )
}

/**
 * The People and Worlds sections. A section with nothing in it yet stays out
 * until every shown platform has answered (`showPeople`, `showWorlds`).
 */
function SearchResults({
  people,
  worlds,
  showPeople,
  showWorlds,
  recover,
  onOpenPerson
}: {
  people: readonly PersonSummary[]
  worlds: readonly ExploreWorld[]
  showPeople: boolean
  showWorlds: boolean
  recover: RecoverWorlds
  onOpenPerson: (person: PersonSummary) => void
}): React.JSX.Element | null {
  const { t } = useTranslation()
  if (!showPeople && !showWorlds) return null
  return (
    <div className="flex flex-col gap-[var(--space-6)]">
      {showPeople ? (
        <section aria-label={t('search.people')}>
          <SmallHeading as="h2">{t('search.people')}</SmallHeading>
          {people.length === 0 ? (
            <p className="text-sm text-[var(--text-dim)]">{t('search.noPeople')}</p>
          ) : (
            <TileGrid min={220}>
              {people.map((item) => (
                <PersonTile
                  key={`${item.platform}:${item.userId}`}
                  person={item}
                  onOpen={() => onOpenPerson(item)}
                />
              ))}
            </TileGrid>
          )}
        </section>
      ) : null}
      {showWorlds ? (
        <section aria-label={t('search.worlds')}>
          <SmallHeading as="h2">{t('search.worlds')}</SmallHeading>
          {worlds.length === 0 ? (
            <p className="text-sm text-[var(--text-dim)]">{t('search.noWorlds')}</p>
          ) : (
            <WorldResults worlds={worlds} recover={recover} />
          )}
        </section>
      ) : null}
    </div>
  )
}
