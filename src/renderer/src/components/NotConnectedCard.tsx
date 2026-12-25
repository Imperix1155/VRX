import { useTranslation } from 'react-i18next'
import type { Platform } from '@shared/types'
import GoToAccountsButton from './GoToAccountsButton'

/** What the page would show, per platform. Quoted literals keep the locale
 *  parity scan aware of these keys. */
const MESSAGE_KEYS = {
  friends: {
    vrchat: 'friends.notConnected.vrchat',
    chilloutvr: 'friends.notConnected.chilloutvr'
  },
  activity: {
    vrchat: 'activity.notConnected.vrchat',
    chilloutvr: 'activity.notConnected.chilloutvr'
  },
  inbox: {
    vrchat: 'inbox.notConnected.vrchat',
    chilloutvr: 'inbox.notConnected.chilloutvr'
  },
  explore: {
    vrchat: 'explore.notConnected.vrchat',
    chilloutvr: 'explore.notConnected.chilloutvr'
  }
} as const satisfies Record<string, Record<Platform, string>>

/** A page's content while the platform it is filtered to is not signed in. */
export default function NotConnectedCard({
  page,
  platform
}: {
  /** Hot Instances and the Dashboard show friends too. */
  page: keyof typeof MESSAGE_KEYS
  platform: Platform
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="glass glass-layer flex flex-col items-center justify-center gap-[var(--space-3)] p-[var(--space-10)] text-center min-h-[180px]">
      <p className="text-sm font-semibold text-[var(--text-dim)]">
        {t(MESSAGE_KEYS[page][platform])}
      </p>
      <GoToAccountsButton className="px-[var(--space-3)] py-[var(--space-2)] text-sm" />
    </div>
  )
}
