import { describe, expect, it } from 'vitest'
import type { z } from 'zod'
import { CVRAuthError } from '../errors'
import type { CvrFetcher } from './fetchCvrFriends'
import { createCvrInstanceResolver } from './resolveCvrInstance'
import { INSTANCE_CACHE_TTL_MS } from '@shared/constants'

// ─── Fixtures ─────────────────────────────────────────────────────────────────

// Instance tags built via interpolation so a literal "#123456" doesn't trip the
// design-token raw-color guard (same pattern as worldName.test.ts).
const withTag = (name: string, tag: string): string => `${name} (#${tag})`

const fullDetail = {
  id: 'i+abc123',
  name: withTag('SunDown', '816332'),
  world: {
    id: 'wrld-guid-1',
    name: 'SunDown',
    imageUrl: 'https://files.abinteractive.net/w/1.png'
  },
  group: null,
  currentPlayerCount: 7,
  instanceSettingPrivacy: 0
}

/** Fetcher stub that validates through the schema like CvrApiClient.get does. */
function makeFetcher(payload: unknown): { fetcher: CvrFetcher; calls: string[] } {
  const calls: string[] = []
  const fetcher: CvrFetcher = <T>(path: string, schema: z.ZodType<T>): Promise<T> => {
    calls.push(path)
    return Promise.resolve(schema.parse(payload))
  }
  return { fetcher, calls }
}

// ─── resolve ──────────────────────────────────────────────────────────────────

describe('createCvrInstanceResolver', () => {
  it('resolves and maps world fields (clean name, true world id, image, count)', async () => {
    const { fetcher, calls } = makeFetcher(fullDetail)
    const resolver = createCvrInstanceResolver({ fetcher })

    const resolved = await resolver.resolve('i+abc123')
    expect(resolved).toEqual({
      instanceId: 'i+abc123',
      worldId: 'wrld-guid-1',
      worldName: 'SunDown',
      worldImageUrl: 'https://files.abinteractive.net/w/1.png',
      groupId: null,
      groupName: null,
      groupImageUrl: null,
      playerCount: 7,
      members: null
    })
    expect(calls).toEqual(['/instances/i%2Babc123']) // URI-encoded path (VRX-51 class)
  })

  it('degrades enrichment fields to null when world is missing (defensive parse)', async () => {
    const { fetcher } = makeFetcher({ id: 'i+bare' })
    const resolver = createCvrInstanceResolver({ fetcher })

    const resolved = await resolver.resolve('i+bare')
    expect(resolved).toEqual({
      instanceId: 'i+bare',
      worldId: null,
      worldName: null,
      worldImageUrl: null,
      groupId: null,
      groupName: null,
      groupImageUrl: null,
      playerCount: null,
      members: null
    })
  })

  it('reads the member list entry by entry, skipping what it cannot use', async () => {
    const { fetcher } = makeFetcher({
      id: 'i+members',
      members: [
        { id: 'AAAAAAAA-0000-4000-8000-000000000001', name: ' Pal ', rank: 'User' },
        { id: 'not-a-guid', name: 'Odd' },
        { id: 'aaaaaaaa-0000-4000-8000-000000000002', name: '   ' },
        'nonsense',
        { id: 'aaaaaaaa-0000-4000-8000-000000000003', name: 'Stranger' }
      ]
    })
    const resolved = await createCvrInstanceResolver({ fetcher }).resolve('i+members')
    expect(resolved?.members).toEqual([
      { platformUserId: 'aaaaaaaa-0000-4000-8000-000000000001', displayName: 'Pal' },
      { platformUserId: 'aaaaaaaa-0000-4000-8000-000000000003', displayName: 'Stranger' }
    ])

    const odd = makeFetcher({ id: 'i+odd', members: 'everyone' })
    expect(
      (await createCvrInstanceResolver({ fetcher: odd.fetcher }).resolve('i+odd'))?.members
    ).toBeNull()
  })

  it('serves from cache within the TTL and re-fetches after it expires', async () => {
    let now = 1_000_000
    const { fetcher, calls } = makeFetcher(fullDetail)
    const resolver = createCvrInstanceResolver({ fetcher, clock: () => now })

    await resolver.resolve('i+abc123')
    now += INSTANCE_CACHE_TTL_MS - 1
    await resolver.resolve('i+abc123')
    expect(calls).toHaveLength(1) // within TTL — no second fetch (VRX-59 AC)

    now += 2 // cross the TTL boundary
    await resolver.resolve('i+abc123')
    expect(calls).toHaveLength(2)
  })

  it('propagates a 403 once, then serves the negative cache instead of re-requesting', async () => {
    const forbidden = new CVRAuthError('forbidden', 403)
    let calls = 0
    const fetcher: CvrFetcher = <T>(): Promise<T> => {
      calls += 1
      return Promise.reject(forbidden)
    }
    const resolver = createCvrInstanceResolver({ fetcher })

    await expect(resolver.resolve('i+private')).rejects.toBe(forbidden)
    await expect(resolver.resolve('i+private')).resolves.toBeNull()
    expect(calls).toBe(1)
  })
})

// ─── Group enrichment (VRX-263) ───────────────────────────────────────────────

describe('group field parsing', () => {
  it('extracts group id, trimmed name, and image from a populated group object', async () => {
    const { fetcher } = makeFetcher({
      ...fullDetail,
      group: {
        id: 'grp-abc',
        name: '  Pixel Pals  ',
        image: 'https://files.chilloutvr.net/g/1.png',
        moderators: [{ id: 'mod-1' }]
      }
    })
    const resolver = createCvrInstanceResolver({ fetcher })
    const resolved = await resolver.resolve('i+abc123')

    expect(resolved).toMatchObject({
      groupId: 'grp-abc',
      groupName: 'Pixel Pals',
      groupImageUrl: 'https://files.chilloutvr.net/g/1.png'
    })
  })

  it('degrades a null group to all-null group fields', async () => {
    const { fetcher } = makeFetcher(fullDetail)
    const resolver = createCvrInstanceResolver({ fetcher })
    const resolved = await resolver.resolve('i+abc123')

    expect(resolved).toMatchObject({
      groupId: null,
      groupName: null,
      groupImageUrl: null
    })
  })

  it('degrades a malformed group object to null (instance still resolves)', async () => {
    const { fetcher } = makeFetcher({
      ...fullDetail,
      group: { nope: true }
    })
    const resolver = createCvrInstanceResolver({ fetcher })
    const resolved = await resolver.resolve('i+abc123')

    expect(resolved).toMatchObject({
      groupId: null,
      groupName: null,
      groupImageUrl: null,
      worldId: 'wrld-guid-1'
    })
  })

  it('treats a whitespace/empty group name as nameless (VRX-260 nameless-frame law)', async () => {
    const { fetcher } = makeFetcher({
      ...fullDetail,
      group: { id: 'grp-abc', name: '   ', image: 'https://files.chilloutvr.net/g/1.png' }
    })
    const resolver = createCvrInstanceResolver({ fetcher })
    const resolved = await resolver.resolve('i+abc123')

    expect(resolved).toMatchObject({
      groupId: null,
      groupName: null,
      groupImageUrl: null
    })
  })
})
