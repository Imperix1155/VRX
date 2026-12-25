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
  name
}: {
  accounts: readonly Friend[]
  name: string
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
      name={name}
      placement="above"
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
