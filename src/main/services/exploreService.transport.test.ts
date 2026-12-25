import { afterEach, describe, expect, it, vi } from 'vitest'
import { AccountSession } from './accountSession'
import { ApiAdmissionController } from './adapters/ApiAdmissionController'
import { cvrKit, vrcKit, VRC_COOKIE, VRC_ME } from './adapters/__testutils__/accountKit'
import { AvatarCache } from './avatarCache'
import { ExploreService } from './exploreService'
import { JoinCoordinator } from './joinCoordinator'

const API = 'https://api.vrchat.cloud/api/1'
const worldId = (n: number): string => `wrld_00000000-0000-0000-0000-00000000000${n}`

afterEach(() => {
  vi.useRealTimers()
})

describe('Explore, the account and its pictures together', () => {
  it('share one line to VRChat: a second between any two requests', async () => {
    vi.useFakeTimers()
    const admission = new ApiAdmissionController({ minimumIntervalMs: 1_000, random: () => 0 })
    // The kit made last is the one that answers.
    const cvr = cvrKit()
    const { adapter, web } = vrcKit({ saved: VRC_COOKIE, admission })
    const startedAt: number[] = []
    const answer = globalThis.fetch
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      if (url.startsWith(API)) startedAt.push(performance.now())
      return answer(url, init)
    })
    web.on(
      'GET /worlds/active?n=12',
      [1, 2, 3, 4, 5, 6].map((n) => ({
        id: worldId(n),
        name: `W${n}`,
        thumbnailImageUrl: `${API}/image/file_${n}/1/256`,
        occupants: n
      }))
    )
    for (const n of [1, 2, 3, 4, 5, 6]) {
      const to = (Location: string): object => ({ status: 302, headers: { Location } })
      web.on(`GET /image/file_${n}/1/256`, null, to(`${API}/image/hop_${n}`))
      web.on(`GET /image/hop_${n}`, null, to(`https://cdn.example.test/${n}.png`))
      web.on(`GET https://cdn.example.test/${n}.png`, 'picture', {
        headers: { 'Content-Type': 'image/png' }
      })
    }
    await Promise.all([adapter.getAuthStatus(), vi.advanceTimersByTimeAsync(2_000)])

    const account = new AccountSession()
    account.setAccount('vrchat', VRC_ME)
    const pictures = new AvatarCache({
      apiAdmission: admission,
      vrcSessionProvider: () => adapter.pictureSession()
    })
    const service = new ExploreService({
      adapters: { vrchat: adapter, chilloutvr: cvr.adapter },
      accountSession: account,
      admissions: { vrchat: admission, chilloutvr: cvr.admission },
      joinCoordinator: new JoinCoordinator(() => performance.now()),
      isJoinAllowed: () => true,
      getImage: (url) => pictures.get(url),
      openExternal: async () => undefined,
      onChanged: () => undefined
    })
    service.setActive(['vrchat'])
    await service.getSnapshot('vrchat', 'manual')
    await vi.advanceTimersByTimeAsync(2_000)
    const { worlds } = await service.getSnapshot('vrchat', 'snapshot')
    expect(worlds).toHaveLength(6)
    for (const { worldRef } of worlds) {
      const image = service.getImage('vrchat', worldRef)
      await vi.advanceTimersByTimeAsync(2_000)
      await expect(image).resolves.toMatchObject({ ok: true })
    }
    expect(startedAt).toHaveLength(14)
    const gaps = startedAt.slice(1).map((at, i) => at - startedAt[i]!)
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(1_000)
    service.dispose()
  })
})
