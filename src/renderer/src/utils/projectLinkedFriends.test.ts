import { describe, expect, it } from 'vitest'
import { PLATFORMS, type Friend, type PresenceState } from '@shared/types'
import { fullFriend, linkedPerson, withPresence } from '../test-utils/friendFixture'
import {
  countOnlinePeople,
  projectLinkedFriends,
  resolveLinkedProfile,
  targetOf,
  type LinkedRow,
  type ProjectionInput
} from './projectLinkedFriends'

const vrc = fullFriend('Violet', 'vrchat')
const cvr = fullFriend('Coral', 'chilloutvr')
const pair = linkedPerson(vrc, cvr)

function project(friends: Friend[], more: Partial<ProjectionInput> = {}): LinkedRow[] {
  return projectLinkedFriends({ friends, people: [pair], filter: 'all', search: '', ...more })
}

const STATES: PresenceState[] = ['in-game', 'active', 'offline']
const EVERY_PAIR = STATES.flatMap((on) => STATES.map((other) => [on, other] as const))

describe('projectLinkedFriends', () => {
  it.each(EVERY_PAIR)('shows a person who is %s on VRChat and %s on ChilloutVR', (on, other) => {
    const friends = [withPresence(vrc, on), withPresence(cvr, other)]
    const rows = project(friends)
    const states = [on, other]
    const isApart = states.includes('in-game') && states.includes('active')
    expect(rows.every((row) => row.personKey === 'person:pair' && row.person === pair)).toBe(true)
    if (isApart) {
      // One row in each group, each for its own account.
      expect(rows.map(({ section }) => section)).toEqual(['in-game', 'online'])
      expect(rows.map(({ accounts, combined }) => [accounts, combined])).toEqual(
        (on === 'in-game' ? friends : friends.toReversed()).map((friend) => [[friend], false])
      )
    } else {
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ key: 'person:pair', combined: true, accounts: friends })
      const best = STATES.find((state) => states.includes(state))
      expect(rows[0]?.section).toBe(best === 'active' ? 'online' : best)
    }
    const isOnline = on !== 'offline' || other !== 'offline'
    expect(countOnlinePeople({ friends, people: [pair], filter: 'all', search: '' })).toBe(
      isOnline ? 1 : 0
    )
  })

  it.each(EVERY_PAIR)('shows one account under a filter, whoever is %s and %s', (on, other) => {
    const friends = [withPresence(vrc, on), withPresence(cvr, other)]
    for (const [index, filter] of PLATFORMS.entries()) {
      const rows = project(friends, { filter })
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({
        accounts: [friends[index]],
        combined: false,
        person: pair,
        name: friends[index]?.displayName,
        platformMark: filter
      })
    }
  })

  it('gives picture and status to the more present account, or to the preferred one', () => {
    const people = [linkedPerson(vrc, cvr, { preferredPlatform: 'chilloutvr' })]
    const headerOf = (on: PresenceState, other: PresenceState): string | undefined =>
      project([withPresence(vrc, on), withPresence(cvr, other)], { people })[0]?.header.platform
    expect(headerOf('in-game', 'offline')).toBe('vrchat')
    expect(headerOf('offline', 'in-game')).toBe('chilloutvr')
    expect(headerOf('in-game', 'in-game')).toBe('chilloutvr')
    expect(headerOf('offline', 'offline')).toBe('chilloutvr')
  })

  it('marks a person with the one platform they are on, or with VRX', () => {
    const markOf = (...friends: Friend[]): string | undefined => project(friends)[0]?.platformMark
    expect(markOf(withPresence(vrc, 'in-game'), withPresence(cvr, 'offline'))).toBe('vrchat')
    expect(markOf(withPresence(vrc, 'offline'), withPresence(cvr, 'in-game'))).toBe('chilloutvr')
    expect(markOf(withPresence(vrc, 'offline'), withPresence(cvr, 'offline'))).toBe('vrx')
    expect(markOf(withPresence(vrc, 'in-game'), withPresence(cvr, 'in-game'))).toBe('vrx')
    expect(markOf(withPresence(cvr, 'offline'))).toBe('chilloutvr')
  })

  it('calls a person by the user’s name, then the preferred account’s, then the saved one', () => {
    const nameWith = (more: object, ...friends: Friend[]): string | undefined =>
      project(friends, { people: [linkedPerson(vrc, cvr, more)] })[0]?.name
    const both = [withPresence(vrc, 'offline'), withPresence(cvr, 'offline')]
    expect(nameWith({ customName: 'Vi' }, ...both)).toBe('Vi')
    expect(nameWith({}, ...both)).toBe('Violet')
    expect(nameWith({ preferredPlatform: 'chilloutvr' }, ...both)).toBe('Coral')
    expect(nameWith({ preferredPlatform: 'chilloutvr' }, vrc)).toBe('Saved name')
  })

  it('leaves a friend whose counterpart is not listed, or not signed in, on their own', () => {
    expect(project([vrc])).toMatchObject([{ key: 'person:pair', accounts: [vrc] }])
    const people = [linkedPerson(vrc, null)]
    const rows = project([vrc, cvr], { people })
    expect(rows.map(({ key, accounts }) => [key, accounts])).toEqual([
      ['chilloutvr:usr_coral', [cvr]],
      ['person:pair', [vrc]]
    ])
    expect(rows[0]).toMatchObject({ person: null, combined: false, header: cvr, name: 'Coral' })
  })

  it('takes nobody for linked because of a name', () => {
    const twin = { ...cvr, displayName: vrc.displayName }
    expect(project([vrc, twin], { people: [] }).map(({ person }) => person)).toEqual([null, null])
  })

  it('finds a person by any of their names, and says which when the row shows another', () => {
    const friends = [withPresence(vrc, 'offline'), withPresence(cvr, 'offline')]
    const people = [linkedPerson(vrc, cvr, { customName: 'Buddy', defaultName: 'Old name' })]
    const find = (search: string, more?: Partial<ProjectionInput>): unknown =>
      project(friends, { people, search, ...more }).map(({ name, matchedName }) => [
        name,
        matchedName
      ])
    expect(find('')).toEqual([['Buddy', undefined]])
    expect(find('bud')).toEqual([['Buddy', undefined]])
    expect(find('viol')).toEqual([['Buddy', 'Violet']])
    expect(find('cor')).toEqual([['Buddy', 'Coral']])
    expect(find('old')).toEqual([['Buddy', 'Old name']])
    expect(find('nobody')).toEqual([])
    // Also the row of one account: the names belong to the person.
    expect(find('cor', { filter: 'vrchat' })).toEqual([['Violet', 'Coral']])
    expect(find('bud', { filter: 'vrchat' })).toEqual([['Violet', 'Buddy']])
  })

  it('searches friends who are not linked by their name, on the chosen platform', () => {
    const friends = [vrc, cvr, fullFriend('Cora', 'vrchat')]
    const find = (more: Partial<ProjectionInput>): string[] =>
      project(friends, { people: [], ...more }).map(({ name }) => name)
    expect(find({ search: 'cor' })).toEqual(['Coral', 'Cora'])
    expect(find({ search: 'cor', filter: 'vrchat' })).toEqual(['Cora'])
    expect(find({ filter: 'chilloutvr' })).toEqual(['Coral'])
  })

  it('sorts by group, then by the name that shows, then always the same way', () => {
    const named = (displayName: string, id: string, state: PresenceState): Friend => ({
      ...withPresence(vrc, state),
      displayName,
      platformUserId: id
    })
    const friends = [
      named('zed', '1', 'in-game'),
      named('Anna', '2', 'offline'),
      named('  Mia ', '3', 'in-game'),
      named('émile', '5', 'in-game'),
      named('Emile', '4', 'in-game'),
      named('Bo', '6', 'active')
    ]
    const order = (list: Friend[]): string[] =>
      project(list, { people: [] }).map(({ header }) => header.platformUserId)
    expect(order(friends)).toEqual(['4', '5', '3', '1', '6', '2'])
    expect(order(friends.toReversed())).toEqual(order(friends))
  })

  it('keeps every other friend’s row as it was when one changes', () => {
    const before = project([vrc, cvr], { people: [] })
    const moved = withPresence(vrc, 'in-game')
    const after = project([moved, cvr], { people: [] })
    const rowOf = (rows: LinkedRow[], friend: Friend): LinkedRow | undefined =>
      rows.find(({ header }) => header === friend)
    expect(rowOf(after, cvr)).toBe(rowOf(before, cvr))
    expect(rowOf(after, moved)?.section).toBe('in-game')
  })

  it('counts the people online as the list shows them', () => {
    const solo = withPresence(fullFriend('Solo', 'vrchat'), 'active')
    const gone = withPresence(fullFriend('Gone', 'chilloutvr'), 'offline')
    // The pair takes two rows here and is one person.
    const friends = [withPresence(vrc, 'active'), solo, withPresence(cvr, 'in-game'), gone]
    const count = (filter: ProjectionInput['filter']): number =>
      countOnlinePeople({ friends, people: [pair], filter, search: '' })
    expect(project(friends)).toHaveLength(4)
    expect([count('all'), count('vrchat'), count('chilloutvr')]).toEqual([2, 2, 1])
  })
})

describe('resolveLinkedProfile', () => {
  const custom = linkedPerson(vrc, cvr, { customName: 'Together' })

  it('shows the whole person through either of their friends', () => {
    for (const friend of [vrc, cvr]) {
      expect(resolveLinkedProfile(targetOf(friend, false), [vrc, cvr], [custom])).toEqual({
        person: custom,
        combined: true,
        accounts: [vrc, cvr],
        header: cvr,
        name: 'Together'
      })
    }
  })

  it('still shows them once the friend it started from has left the list', () => {
    const shown = resolveLinkedProfile(targetOf(vrc, false), [cvr], [custom])
    expect(shown).toMatchObject({ accounts: [cvr], header: cvr, name: 'Together' })
  })

  it('shows one account alone when asked, and nobody in its place', () => {
    const target = targetOf(vrc, true)
    expect(resolveLinkedProfile(target, [vrc, cvr], [custom])).toEqual({
      person: custom,
      combined: false,
      accounts: [vrc],
      header: vrc,
      name: 'Violet'
    })
    expect(resolveLinkedProfile(target, [cvr], [custom])).toBeNull()
  })

  it('shows the friend alone while there is no link, or not for these accounts', () => {
    const friendOnly = { person: null, combined: false, accounts: [vrc], name: 'Violet' }
    for (const people of [[], [linkedPerson(null, cvr)]]) {
      for (const alone of [true, false]) {
        expect(resolveLinkedProfile(targetOf(vrc, alone), [vrc, cvr], people)).toMatchObject(
          friendOnly
        )
      }
    }
  })

  it('shows nothing without a target', () => {
    expect(resolveLinkedProfile(null, [vrc, cvr], [custom])).toBeNull()
  })
})
