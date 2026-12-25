import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PLATFORM_NAMES, type Friend } from '@shared/types'
import { friendKey } from '../utils/friendKey'
import { inPlatformOrder } from '../utils/platformOrder'
import PlatformPill from './PlatformPill'
import ProfileDetails from './ProfileDetails'

/**
 * "Show full profile" in friend details. Nothing is read until it is pressed.
 * Everyone here is on the friends list, so the profile offers no friend action.
 */
export default function DrawerFullProfile({
  accounts
}: {
  accounts: readonly Friend[]
}): React.JSX.Element {
  const { t } = useTranslation()
  // The accounts it was opened with, or null while it is closed. One that
  // leaves the friends list meanwhile, by an Unfriend from here, say, keeps its
  // section: "✓ Unfriended" and Block stay beside the account still listed.
  const [openedWith, setOpenedWith] = useState<readonly Friend[] | null>(null)
  const open = openedWith !== null
  const gone = openedWith?.filter(
    ({ platform }) => !accounts.some((account) => account.platform === platform)
  )
  const sections = gone ? inPlatformOrder([...accounts, ...gone]) : []
  const isPair = sections.length > 1
  return (
    <div className="flex flex-col gap-[var(--space-3)]">
      <button
        type="button"
        aria-expanded={open}
        data-drawer-full-profile=""
        onClick={() => setOpenedWith(open ? null : accounts)}
        className="self-start rounded-control px-[var(--space-3)] py-[var(--space-2)] text-[12px] font-semibold text-[var(--text)] bg-[var(--control-fill)] hover:bg-[var(--control-fill-hover)] focus:outline-none focus:ring-1 focus:ring-[var(--text-dim)] motion-safe:transition-colors"
      >
        {t(open ? 'drawer.fullProfile.hide' : 'drawer.fullProfile.show')}
      </button>
      {sections.map(({ platform, platformUserId, trustRank }) => (
        <div
          key={friendKey({ platform, platformUserId })}
          data-profile-section={platform}
          // With two accounts the same buttons appear twice (Show worlds,
          // Unfriend or block); the group's name says which one each acts on.
          role={isPair ? 'group' : undefined}
          aria-label={isPair ? PLATFORM_NAMES[platform] : undefined}
          className="flex flex-col gap-[var(--space-2)]"
        >
          {isPair ? <PlatformPill platform={platform} className="self-start" /> : null}
          <ProfileDetails
            platform={platform}
            userId={platformUserId}
            // Friend details already say it above.
            showTrust={trustRank === null}
            showFriendAction={false}
            showUserId
          />
        </div>
      ))}
    </div>
  )
}
