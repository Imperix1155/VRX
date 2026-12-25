import { useTranslation } from 'react-i18next'
import { useFriendsStore, type PlatformFilter } from '../stores/friends'
import { SETTINGS_CATEGORIES, useUiStore, type SettingsCategory } from '../stores/ui'
import { PAGE_TITLE_KEYS } from '../utils/pages'
import { PLATFORM_WORD_COLORS } from '../utils/platformBadge'
import SegmentedControl from './SegmentedControl'
import TopBarCounts from './TopBarCounts'

// "All" sits in the middle because it mixes the two platforms, so it reads
// between them (DESIGN.md §8/§9.1). The platform color is on the word itself.
const FILTERS: readonly PlatformFilter[] = ['vrchat', 'all', 'chilloutvr']
const FILTER_LABEL_KEYS: Record<PlatformFilter, string> = {
  vrchat: 'shell.seg.vrchatShort',
  all: 'shell.seg.allShort',
  chilloutvr: 'shell.seg.chilloutvrShort'
}

// Category nav labels reuse the settings section-heading keys — one string per
// concept (the sections' h2s are sr-only; this nav is their visible label).
const CATEGORY_LABEL_KEYS: Record<SettingsCategory, string> = {
  appearance: 'settings.appearance.heading',
  dashboard: 'shell.nav.dashboard',
  behavior: 'settings.behavior.heading',
  notifications: 'settings.notifications.heading',
  accounts: 'settings.accounts.heading',
  about: 'settings.about.heading'
}

/** The page title, the control that belongs to the page (owner, VRX-186) and the counts. */
export default function TopBar(): React.JSX.Element {
  const { t } = useTranslation()
  const activeTab = useUiStore((s) => s.activeTab)
  const settingsCategory = useUiStore((s) => s.settingsCategory)
  const setSettingsCategory = useUiStore((s) => s.setSettingsCategory)
  // Kept in the store: every page reads it, and a page switch keeps it (VRX-66).
  const platformFilter = useFriendsStore((s) => s.platformFilter)
  const setPlatformFilter = useFriendsStore((s) => s.setPlatformFilter)

  return (
    <div
      className={`flex flex-wrap items-center gap-[var(--space-2)] ${activeTab === 'settings' ? 'mb-[var(--space-2)]' : 'mb-[22px]'}`}
    >
      <h1 className="canvas-text text-[25px] font-extrabold text-[var(--text)] shrink-0">
        {t(PAGE_TITLE_KEYS[activeTab])}
      </h1>

      {activeTab === 'settings' ? (
        <>
          {/* Settings has no use for the platform filter, so its categories take that
              place. They get a row of their own: beside the count they do not fit the
              default 900 px window (§8). */}
          <div className="ml-auto">
            <TopBarCounts />
          </div>
          <div data-testid="topbar-contextual-dock" className="flex basis-full justify-end">
            <SegmentedControl
              values={SETTINGS_CATEGORIES}
              active={settingsCategory}
              labelKeys={CATEGORY_LABEL_KEYS}
              ariaLabel={t('settings.categories.aria')}
              onChange={setSettingsCategory}
              dense
              className="glass-panel"
            />
          </div>
        </>
      ) : (
        // One group on the right, so a longer title cannot move either.
        <div className="ml-auto flex items-center gap-[16px]">
          <div data-testid="topbar-contextual-dock" className="shrink-0">
            <SegmentedControl
              values={FILTERS}
              active={platformFilter}
              labelKeys={FILTER_LABEL_KEYS}
              textColors={PLATFORM_WORD_COLORS}
              ariaLabel={t('shell.seg.aria')}
              onChange={setPlatformFilter}
              className="glass-panel ml-[6px] [&_button]:font-bold [&_button]:uppercase [&_button]:tracking-wide"
            />
          </div>
          <TopBarCounts />
        </div>
      )}
    </div>
  )
}
