import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { ExploreWorld } from '@shared/explore'
import { FAVORITE_WORLDS_MAX } from '@shared/favorites'
import { useSignedInAccount } from '../queries/auth'
import { saveFavoriteWorld, useFavoriteWorlds } from '../queries/favorites'
import FavoriteMenu from './FavoriteMenu'

/**
 * The world sheet's star, beside the world name (owner, 2026-11-01). It opens
 * the favorite panel: VRX's own star and the account's own game favorite
 * groups. Favorites from both show under Explore → Favorites.
 */
export default function WorldFavoriteStar({
  world
}: {
  world: ExploreWorld
}): React.JSX.Element | null {
  const { t } = useTranslation()
  const client = useQueryClient()
  const { data: starred } = useFavoriteWorlds(world.platform)
  if (useSignedInAccount(world.platform) === null) return null
  const on = starred?.some(({ worldId }) => worldId === world.worldId) === true

  return (
    <FavoriteMenu
      key={`${world.platform}:${world.worldId}`}
      name={world.name}
      shape="square"
      placement="below"
      anchored={false}
      local={{
        on,
        writable: true,
        fullText: t('favorites.worldsFull', { count: FAVORITE_WORLDS_MAX }),
        toggle: () => saveFavoriteWorld(client, world, !on)
      }}
      games={[{ platform: world.platform, kind: 'world', world }]}
    />
  )
}
