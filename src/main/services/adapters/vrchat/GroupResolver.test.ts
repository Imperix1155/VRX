import { expect, it, vi } from 'vitest'
import { createGroupResolver, GROUP_CACHE_TTL_MS, type GroupMeta } from './GroupResolver'

const read = (answer: unknown): Promise<GroupMeta | null> =>
  createGroupResolver({ fetcher: async () => answer }).resolve('grp_1')

it("reads a group's name and icon", async () => {
  await expect(read({ name: ' Pixel Pals ', iconUrl: 'https://x/icon.png' })).resolves.toEqual({
    name: 'Pixel Pals',
    iconUrl: 'https://x/icon.png'
  })
})

it('uses the bounded rendition of an uploaded icon', async () => {
  const file = 'file_0a1b2c3d-0000-4000-8000-00000000000b'
  const iconUrl = `https://api.vrchat.cloud/api/1/file/${file}/2/file`
  await expect(read({ name: 'Big Icon', iconUrl })).resolves.toEqual({
    name: 'Big Icon',
    iconUrl: `https://api.vrchat.cloud/api/1/image/${file}/2/512`
  })
})

it.each([[undefined], [null], [''], [42]])(
  'keeps the name when the icon is %j',
  async (iconUrl) => {
    await expect(read({ name: 'No Icon', iconUrl })).resolves.toEqual({
      name: 'No Icon',
      iconUrl: null
    })
  }
)

it.each([[null], [{ iconUrl: 'https://x/icon.png' }], [{ name: '' }], [{ name: '   ' }]])(
  'finds nothing to show in %j',
  async (answer) => {
    await expect(read(answer)).resolves.toBeNull()
  }
)

it('asks again a day later', async () => {
  let now = 0
  const fetcher = vi.fn(async () => ({ name: 'Pixel Pals' }))
  const resolver = createGroupResolver({ fetcher, clock: () => now })
  await resolver.resolve('grp_1')
  now = GROUP_CACHE_TTL_MS - 1
  await resolver.resolve('grp_1')
  expect(fetcher.mock.calls).toEqual([['grp_1']])
  now = GROUP_CACHE_TTL_MS
  await resolver.resolve('grp_1')
  expect(fetcher).toHaveBeenCalledTimes(2)
})
