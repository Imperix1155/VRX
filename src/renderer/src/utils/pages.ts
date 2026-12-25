import type { Settings } from '@shared/settings'
import type { ActiveTab } from '../stores/ui'

/** Every page's name, in the sidebar, the top bar and the `<main>` landmark. */
export const PAGE_TITLE_KEYS: Record<ActiveTab, string> = {
  dashboard: 'shell.nav.dashboard',
  friends: 'shell.nav.friends',
  hot: 'shell.nav.hot',
  activity: 'shell.nav.activity',
  inbox: 'shell.nav.inbox',
  explore: 'shell.nav.explore',
  search: 'shell.nav.search',
  groups: 'shell.nav.groups',
  avatars: 'shell.nav.avatars',
  settings: 'shell.nav.settings'
}

/** The pages a user can hide (owner, 2026-10-20), in sidebar order, with the
 *  setting and the words of each switch. The others always show, so VRX can
 *  never hide its way out. */
export const OPTIONAL_PAGES = [
  {
    id: 'hot',
    setting: 'showHotInstancesPage',
    switchKey: 'settings.pages.hot.label',
    noteKey: 'settings.pages.hot.description',
    setupNoteKey: 'setup.pages.hot'
  },
  {
    id: 'activity',
    setting: 'showActivityPage',
    switchKey: 'settings.pages.activity.label',
    noteKey: 'settings.pages.activity.description',
    setupNoteKey: 'settings.pages.activity.description'
  },
  {
    id: 'inbox',
    setting: 'showInboxPage',
    switchKey: 'settings.pages.inbox.label',
    noteKey: 'settings.pages.inbox.description',
    setupNoteKey: 'setup.pages.inbox'
  },
  {
    id: 'explore',
    setting: 'showExplorePage',
    switchKey: 'settings.pages.explore.label',
    noteKey: 'settings.pages.explore.description',
    setupNoteKey: 'setup.pages.explore'
  },
  {
    id: 'search',
    setting: 'showSearchPage',
    switchKey: 'settings.pages.search.label',
    noteKey: 'settings.pages.search.description',
    setupNoteKey: 'setup.pages.search'
  },
  {
    id: 'groups',
    setting: 'showGroupsPage',
    switchKey: 'settings.pages.groups.label',
    noteKey: 'settings.pages.groups.description',
    setupNoteKey: 'setup.pages.groups'
  }
] as const satisfies ReadonlyArray<{
  id: ActiveTab
  setting: keyof Settings
  switchKey: string
  noteKey: string
  setupNoteKey: string
}>

export function isPageShown(
  tab: ActiveTab,
  settings: Pick<Settings, (typeof OPTIONAL_PAGES)[number]['setting']>
): boolean {
  const page = OPTIONAL_PAGES.find(({ id }) => id === tab)
  return page === undefined || settings[page.setting]
}
