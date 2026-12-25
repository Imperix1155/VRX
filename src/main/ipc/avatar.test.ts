import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ask, expectRefused } from './__testutils__/ipcTestKit'
import { AVATAR_MAX_URL_LENGTH } from '../services/avatarCache'
import { registerAvatarHandlers } from './avatar'

const service = vi.hoisted(() => ({ get: vi.fn(), getPicture: vi.fn(), peek: vi.fn() }))
vi.mock('../services/avatarCache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/avatarCache')>()),
  avatarCache: service
}))

const URL = 'https://files.vrchat.cloud/avatar.png'
const PICTURE = 'data:image/png;base64,eA=='

beforeEach(() => {
  vi.resetAllMocks()
  registerAvatarHandlers()
})

describe('get-avatar', () => {
  it.each(['original', 'avatar'])('answers with the %s copy, or none', async (rendition) => {
    service.get.mockResolvedValueOnce(PICTURE).mockResolvedValueOnce(null)
    expect(await ask('get-avatar', { url: URL, rendition })).toBe(PICTURE)
    expect(service.get).toHaveBeenCalledExactlyOnceWith(URL, rendition)
    expect(await ask('get-avatar', { url: URL, rendition })).toBeNull()
  })

  it('takes the sharp way for a card-sized picture', async () => {
    service.getPicture.mockResolvedValue(PICTURE)
    expect(await ask('get-avatar', { url: URL, rendition: 'picture' })).toBe(PICTURE)
    expect(service.getPicture).toHaveBeenCalledExactlyOnceWith(URL)
    expect(service.get).not.toHaveBeenCalled()
  })

  it.each(['original', 'picture'])(
    'looks only among kept copies when asked to (%s)',
    async (rendition) => {
      service.peek.mockResolvedValue(PICTURE)
      expect(await ask('get-avatar', { url: URL, rendition, keptOnly: true })).toBe(PICTURE)
      expect(service.peek).toHaveBeenCalledExactlyOnceWith(URL, rendition)
      expect(service.get).not.toHaveBeenCalled()
      expect(service.getPicture).not.toHaveBeenCalled()
    }
  )

  it.each([
    null,
    'bare-string',
    { rendition: 'original' },
    { url: 42, rendition: 'original' },
    { url: 'x'.repeat(AVATAR_MAX_URL_LENGTH + 1), rendition: 'original' },
    { url: URL },
    { url: URL, rendition: 'full' },
    { url: URL, rendition: 'original', keptOnly: 'yes' }
  ])('refuses any other request (%#)', async (request) => {
    await expectRefused('get-avatar', request)
    for (const method of Object.values(service)) expect(method).not.toHaveBeenCalled()
  })

  it('fails when the cache fails', async () => {
    service.get.mockRejectedValue(new Error('boom'))
    await expect(ask('get-avatar', { url: URL, rendition: 'avatar' })).rejects.toThrow('boom')
  })
})
