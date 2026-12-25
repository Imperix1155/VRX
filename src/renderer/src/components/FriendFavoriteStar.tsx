import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { Friend } from '@shared/types'
import { useSignedInAccount } from '../queries/auth'
import { isFavoriteAccount, saveFavoriteFriends, useFavoriteFriendKeys } from '../queries/favorites'
import FavoriteMenu from './FavoriteMenu'

/**
 * The friend details star, beside the alerts bell (owner, 2026-11-01). It
 * opens the favorite panel: VRX's own star, which covers every account of a
 * linked person together, and each account's own game favorite groups.
 */
export default function FriendFavoriteStar({
  accounts,
  owner,
  name,
  drawerOpen = true,
  onLeave
}: {
  accounts: readonly Friend[]
  /** Who the panel belongs to (a linked person, or one account), so a linked
   *  person whose shown accounts change keeps it open. Without it the panel
   *  belongs to the accounts and starts over when they change. */
  owner?: string
  name: string
  drawerOpen?: boolean
  onLeave?: () => void
}): React.JSX.Element | null {
  const { t } = useTranslation()
  const client = useQueryClient()
  const keys = useFavoriteFriendKeys()
  const signedIn = {
    vrchat: useSignedInAccount('vrchat') !== null,
    chilloutvr: useSignedInAccount('chilloutvr') !== null
  }
  if (accounts.length === 0) return null
  // VRX's star reads starred while any shown account is, so unstarring clears all.
  const on = isFavoriteAccount(keys, accounts)

  return (
    <FavoriteMenu
      // Friend details stay open while another friend is picked: a different
      // person starts with a folded panel and no earlier save or failure.
      key={owner ?? accounts.map((a) => `${a.platform}:${a.platformUserId}`).join('|')}
      name={name}
      shape="round"
      placement="above"
      open={drawerOpen}
      onLeave={onLeave}
      local={{
        on,
        writable: accounts.every((a) => signedIn[a.platform]),
        fullText: t('favorites.friendsFull'),
        toggle: () => saveFavoriteFriends(client, accounts, !on)
      }}
      games={accounts.map((a) => ({
        platform: a.platform,
        kind: 'friend' as const,
        friendId: a.platformUserId
      }))}
    />
  )
}
