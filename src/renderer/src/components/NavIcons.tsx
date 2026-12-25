/** Page icons, inlined per the glass.html reference. Shared by the sidebar and
 *  the welcome setup. */
import type { ActiveTab } from '../stores/ui'
import Glyph from './Glyph'

const PAGE_ICONS: Record<ActiveTab, React.JSX.Element> = {
  dashboard: (
    <Glyph>
      <rect x="3" y="3" width="7" height="9" rx="1.5" />
      <rect x="14" y="3" width="7" height="5" rx="1.5" />
      <rect x="14" y="11" width="7" height="10" rx="1.5" />
      <rect x="3" y="15" width="7" height="6" rx="1.5" />
    </Glyph>
  ),
  friends: (
    <Glyph>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3.5 19c0-3 2.4-5 5.5-5s5.5 2 5.5 5" />
      <path d="M16 6.6a3 3 0 0 1 0 5.8" />
      <path d="M16.6 14c2.3.2 3.9 2 3.9 4.4" />
    </Glyph>
  ),
  hot: (
    <Glyph>
      <path d="M12 21c-3.9 0-6.5-2.6-6.5-6.2 0-3.4 2.4-5.4 3.6-8.3.5 1.9 1.6 3 2.7 3.6C12 7 13 4.6 15 3c.2 3 3.5 5.6 3.5 10.6C18.5 18.2 15.9 21 12 21Z" />
      <path d="M12 21c-1.6 0-2.8-1.2-2.8-2.9 0-1.6 1.2-2.6 2-4 .9 1.4 3.6 2.3 3.6 4.4 0 1.5-1.2 2.5-2.8 2.5Z" />
    </Glyph>
  ),
  /** A pulse line: friends coming and going. */
  activity: (
    <Glyph strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 12h4l2.5-6 5 12 2.5-6h4" />
    </Glyph>
  ),
  inbox: (
    <Glyph>
      <path d="M4 13.5 6.6 5.6A2 2 0 0 1 8.5 4.2h7a2 2 0 0 1 1.9 1.4L20 13.5" />
      <path d="M4 13.5V18a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4.5h-4.6l-1.2 2.3h-4.4l-1.2-2.3Z" />
    </Glyph>
  ),
  explore: (
    <Glyph>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17" />
      <path d="M12 3.5c2.6 2.4 2.6 14.6 0 17M12 3.5c-2.6 2.4-2.6 14.6 0 17" />
    </Glyph>
  ),
  /** A magnifier: find people and worlds. */
  search: (
    <Glyph strokeLinecap="round">
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="m15.5 15.5 5 5" />
    </Glyph>
  ),
  /** Three people in a row: the groups a user belongs to. */
  groups: (
    <Glyph strokeLinecap="round">
      <circle cx="12" cy="8" r="3" />
      <circle cx="5" cy="10" r="2.2" />
      <circle cx="19" cy="10" r="2.2" />
      <path d="M6.5 20c0-3.2 2.4-5.5 5.5-5.5s5.5 2.3 5.5 5.5" />
      <path d="M2 19c0-2.3 1.4-4 3.4-4.3M22 19c0-2.3-1.4-4-3.4-4.3" />
    </Glyph>
  ),
  /** A shirt: the avatars a user wears. */
  avatars: (
    <Glyph strokeLinejoin="round">
      <path d="M8.2 3.5 3.5 6.2l1.9 3.7 2.4-1.1v11.7h8.4V8.8l2.4 1.1 1.9-3.7-4.7-2.7c-.6 1.5-2 2.4-3.8 2.4s-3.2-.9-3.8-2.4Z" />
    </Glyph>
  ),
  settings: (
    <Glyph>
      <line x1="4" y1="8" x2="20" y2="8" />
      <line x1="4" y1="16" x2="20" y2="16" />
      <circle cx="9" cy="8" r="2.4" />
      <circle cx="15" cy="16" r="2.4" />
    </Glyph>
  )
}

export function PageIcon({ page }: { page: ActiveTab }): React.JSX.Element {
  return PAGE_ICONS[page]
}

/** A bell, struck through while Do not disturb mutes every alert. */
export function IconBell({ muted }: { muted: boolean }): React.JSX.Element {
  return (
    <Glyph strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15Z" />
      <path d="M10 20.5a2.2 2.2 0 0 0 4 0" />
      {muted ? <path d="M4 4l16 16" /> : null}
    </Glyph>
  )
}
