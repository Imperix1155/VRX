import type { Friend } from '@shared/types'

export interface Ring {
  colorVar: string
  labelKey: string
}

const STATUS_RING: Record<NonNullable<Friend['status']>, Ring> = {
  'join-me': { colorVar: '--st-joinme', labelKey: 'friends.status.joinMe' },
  online: { colorVar: '--st-online', labelKey: 'friends.status.online' },
  'ask-me': { colorVar: '--st-askme', labelKey: 'friends.status.askMe' },
  dnd: { colorVar: '--st-dnd', labelKey: 'friends.status.dnd' }
}

const AWAY_RING: Record<Exclude<Friend['presence']['state'], 'in-game'>, Ring> = {
  active: { colorVar: '--active', labelKey: 'friends.presence.active' },
  offline: { colorVar: '--offline', labelKey: 'friends.presence.offline' }
}

/**
 * The color and the word for how a friend is doing (DESIGN.md §5). Only someone in
 * a world shows a status: a friend who went offline keeps their last one. In a world
 * without a status, as everyone on ChilloutVR is, they count as Online.
 */
export function ringFor({ presence, platform, status }: Friend): Ring {
  if (presence.state !== 'in-game') return AWAY_RING[presence.state]
  return STATUS_RING[(platform === 'vrchat' && status) || 'online']
}
