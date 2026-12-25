/**
 * Explore's New and Recently updated tabs (owner, 2026-10-31). Each platform
 * names its own newest public worlds; under ALL the two lists alternate so
 * neither platform leads. A list is read when its tab opens and on Refresh,
 * never on a timer. The cards open the same world sheet as Popular now.
 */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorldList } from '@shared/community'
import { useWorldList } from '../queries/community'
import { useFriendsStore, shownPlatforms } from '../stores/friends'
import { interleave } from '../utils/community'
import { usePageSources } from '../hooks/usePageSources'
import { CommunityNotices } from './CommunityParts'
import type { RecoverWorlds } from '../hooks/useExploreWorldSelection'
import WorldResults from './WorldResults'

export default function ExploreListPanel({ list }: { list: WorldList }): React.JSX.Element {
  const { t } = useTranslation()
  const shown = shownPlatforms(useFriendsStore((state) => state.platformFilter))
  const vrc = useWorldList('vrchat', list, shown.includes('vrchat'))
  const cvr = useWorldList('chilloutvr', list, shown.includes('chilloutvr'))
  const { sources, loaded, settled } = usePageSources(vrc, cvr)
  const vrcWorlds = loaded.vrchat?.worlds
  const cvrWorlds = loaded.chilloutvr?.worlds
  const worlds = useMemo(
    () => interleave([vrcWorlds ?? [], cvrWorlds ?? []]),
    [vrcWorlds, cvrWorlds]
  )
  // "No worlds" waits for every shown platform, not just the first one back.
  const empty =
    (loaded.vrchat !== null || loaded.chilloutvr !== null) && worlds.length === 0 && settled
  // An expired world card renews its reference by reading these same results
  // again (main answers from its 5 minute cache when it can).
  const recover: RecoverWorlds = async (platform) => {
    const result = await (platform === 'vrchat' ? vrc : cvr).refetch()
    return result.data?.ok ? result.data.worlds : []
  }

  return (
    <section aria-label={t(list === 'new' ? 'explore.lists.new' : 'explore.lists.updated')}>
      <p className="mb-[var(--space-3)] text-sm text-[var(--text-dim)]">
        {t(list === 'new' ? 'explore.lists.newHint' : 'explore.lists.updatedHint')}
      </p>
      <CommunityNotices sources={sources} />
      {empty ? <p className="text-sm text-[var(--text-dim)]">{t('explore.lists.empty')}</p> : null}
      {worlds.length > 0 ? <WorldResults worlds={worlds} recover={recover} /> : null}
    </section>
  )
}
