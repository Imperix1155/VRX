import { expect, it, vi } from 'vitest'
import { WORLD_CACHE_TTL_MS } from '@shared/constants'
import { createWorldResolver, type WorldMeta } from './WorldResolver'

const read = (answer: unknown): Promise<WorldMeta | null> =>
  createWorldResolver({ fetcher: async () => answer }).resolve('wrld_abc')

it("reads a world's name and picture", async () => {
  const thumbnailImageUrl = 'https://example.com/pug.jpg'
  await expect(read({ name: 'The Great Pug', thumbnailImageUrl })).resolves.toEqual({
    name: 'The Great Pug',
    thumbnailUrl: thumbnailImageUrl
  })
})

it.each([[undefined], [null], [''], [42], ['http://example.com/pug.jpg']])(
  'keeps the name when the picture is %j',
  async (thumbnailImageUrl) => {
    await expect(read({ name: 'The Great Pug', thumbnailImageUrl })).resolves.toEqual({
      name: 'The Great Pug',
      thumbnailUrl: null
    })
  }
)

it.each([[null], [42], [{ totally: 'wrong' }], [{ name: ' ' }]])(
  'finds nothing to show in %j',
  async (answer) => {
    await expect(read(answer)).resolves.toBeNull()
  }
)

it('asks again a day later', async () => {
  let now = 0
  const fetcher = vi.fn(async () => ({ name: 'The Great Pug' }))
  const resolver = createWorldResolver({ fetcher, clock: () => now })
  await resolver.resolve('wrld_abc')
  now = WORLD_CACHE_TTL_MS - 1
  await resolver.resolve('wrld_abc')
  expect(fetcher.mock.calls).toEqual([['wrld_abc']])
  now = WORLD_CACHE_TTL_MS
  await resolver.resolve('wrld_abc')
  expect(fetcher).toHaveBeenCalledTimes(2)
})
