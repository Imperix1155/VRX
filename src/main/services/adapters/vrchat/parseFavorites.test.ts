import { describe, expect, it } from 'vitest'
import {
  parseVrcAddedFavorite,
  parseVrcFavoriteGroups,
  parseVrcFriendFavorites,
  parseVrcGroupKey,
  parseVrcWorldFavorites
} from './parseFavorites'

const FRIEND = 'usr_aaaaaaaa-1234-1234-1234-123456789abc'
const WORLD = 'wrld_4cf554b4-430c-4f8f-b53e-1f294eed230b'
const OTHER = 'wrld_4cf554b4-430c-4f8f-b53e-1f294eed230c'
const ENTRY = 'fvrt_11111111-2222-3333-4444-555555555555'

describe('the groups for favorites in a VRChat account', () => {
  it('are as many as VRChat allows, or as VRCX shows when it does not say', () => {
    const odd = {
      maxFavoriteGroups: { friend: 1, world: 99 },
      maxFavoritesPerGroup: { friend: -1 }
    }
    expect(parseVrcFavoriteGroups(odd, [])).toEqual({
      friend: [{ key: 'friend:group_0', name: null, capacity: 150 }],
      world: ['worlds1', 'worlds2', 'worlds3', 'worlds4'].map((name) => ({
        key: `world:${name}`,
        name: null,
        capacity: 100
      }))
    })
    const none = parseVrcFavoriteGroups(null, [])
    expect([none.friend.length, none.world.length]).toEqual([3, 4])
    const more = { maxFavoritesPerGroup: { friend: 300, world: 5_000 } }
    const { friend, world } = parseVrcFavoriteGroups(more, [])
    expect([friend[0]!.capacity, world[0]!.capacity]).toEqual([300, 100])
  })

  it('carry the names the user gave them; one with an unusual name takes a free place', () => {
    const { friend } = parseVrcFavoriteGroups(null, [
      { type: 'friend', name: 'custom', displayName: null },
      { type: 'friend', name: 'group_1', displayName: ' Raid  night ' },
      { type: 'friend', name: 'odd name' },
      { type: 'avatar', name: 'avatars1' },
      null
    ])
    expect(friend).toMatchObject([
      { key: 'friend:custom', name: null },
      { key: 'friend:group_1', name: 'Raid night' },
      { key: 'friend:group_2', name: null }
    ])
  })

  it('include those of VRC+ only where the account has them', () => {
    const plus = [{ type: 'vrcPlusWorld', name: 'vrcPlusWorlds1', displayName: 'Plus' }]
    const { world } = parseVrcFavoriteGroups(null, plus)
    expect(world).toHaveLength(5)
    expect(world.at(-1)).toEqual({
      key: 'vrcPlusWorld:vrcPlusWorlds1',
      name: 'Plus',
      capacity: 100
    })
  })

  it('cannot be read from a reply that is no list', () => {
    expect(() => parseVrcFavoriteGroups({}, { odd: true })).toThrow('no list')
  })

  it('are written to only under a key VRX made', () => {
    expect(parseVrcGroupKey('friend:group_0')).toEqual({ type: 'friend', name: 'group_0' })
    for (const odd of ['avatar:avatars1', 'world:../x', 'world', 'world:a:b', '']) {
      expect(parseVrcGroupKey(odd)).toBeNull()
    }
  })
})

describe('what is in them', () => {
  it('is every group a friend is in, with the id to take them out by', () => {
    const favorite = { id: ENTRY, type: 'friend', favoriteId: FRIEND, tags: ['group_0'] }
    const friends = parseVrcFriendFavorites([
      favorite,
      { ...favorite, id: 'odd', tags: ['group_1', 'group_2'] },
      { ...favorite, type: 'world' },
      { ...favorite, favoriteId: 'odd id' },
      { ...favorite, tags: [] },
      null
    ])
    expect([...friends]).toEqual([
      [
        FRIEND,
        [
          { key: 'friend:group_0', entryId: ENTRY },
          { key: 'friend:group_1', entryId: null }
        ]
      ]
    ])
  })

  it('is one group for a world, which may be one of VRC+', () => {
    const { world: groups } = parseVrcFavoriteGroups(null, [
      { type: 'vrcPlusWorld', name: 'vrcPlusWorlds1' }
    ])
    const worlds = parseVrcWorldFavorites(
      [
        { id: WORLD, favoriteGroup: 'worlds1', favoriteId: ENTRY },
        { id: WORLD, favoriteGroup: 'worlds2', favoriteId: ENTRY },
        { id: OTHER, favoriteGroup: 'vrcPlusWorlds1', favoriteId: 'odd' },
        { id: 'odd', favoriteGroup: 'worlds1', favoriteId: ENTRY },
        { id: WORLD, favoriteGroup: 'no name' }
      ],
      groups
    )
    expect([...worlds]).toEqual([
      [WORLD, [{ key: 'world:worlds1', entryId: ENTRY }]],
      [OTHER, [{ key: 'vrcPlusWorld:vrcPlusWorlds1', entryId: null }]]
    ])
  })

  it('is told by the id a new one got, when the reply is about it', () => {
    expect(parseVrcAddedFavorite({ id: ENTRY, favoriteId: FRIEND }, FRIEND)).toBe(ENTRY)
    for (const odd of [{ id: ENTRY, favoriteId: WORLD }, { id: 'x', favoriteId: FRIEND }, null]) {
      expect(parseVrcAddedFavorite(odd, FRIEND)).toBeNull()
    }
  })
})
