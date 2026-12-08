// A hot-instance card must stay the same size whether the dashboard has one,
// two or three of them, at a small window, 1080p and an ultrawide. The
// picture's height is capped, and Popular now still starts on screen at the
// small window.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launchVrx, removeUserData } from './app.mjs'
import { startFakePlatforms } from './fake-platforms.mjs'

const VIEWPORTS = [
  { width: 1024, height: 680, name: '1024x680' },
  { width: 1920, height: 1080, name: '1920x1080' },
  { width: 3440, height: 1440, name: '3440x1440' }
]

const uid = (n) => `usr_00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const WORLDS = [
  'wrld_11111111-1111-4111-8111-111111111111',
  'wrld_33333333-3333-4333-8333-333333333333',
  'wrld_44444444-4444-4444-8444-444444444444'
]
const PEOPLE = [uid(101), uid(102), uid(103), uid(105)]

let fake
let vrx

beforeAll(async () => {
  fake = await startFakePlatforms()
  vrx = await launchVrx({ fakePort: fake.port, keepUserData: true })
})

afterAll(async () => {
  await vrx?.close()
  if (vrx) removeUserData(vrx.userData)
  await fake?.close()
})

function placeTogether() {
  for (const id of [uid(101), uid(102)]) {
    fake.setVrcFriend({
      id,
      state: 'online',
      location: `${WORLDS[0]}:1~region(us)`,
      status: 'join me'
    })
  }
  for (const id of [uid(103), uid(105)]) {
    fake.setVrcFriend({ id, state: 'offline', location: 'offline', status: 'offline' })
  }
}

async function signIn() {
  const { page } = vrx
  if ((await page.getByRole('heading', { name: 'Dashboard' }).count()) > 0) return
  await page.getByRole('button', { name: 'Get started' }).click()
  await page.getByLabel('Username or email').fill('tester')
  await page.locator('input[type=password]').first().fill('password')
  await page.getByRole('button', { name: 'Connect' }).first().click()
  await page.getByText('Connected as Tester VRC').waitFor()
  await page.getByLabel('Email address').fill('tester@example.com')
  await page.locator('input[type=password]').last().fill('password')
  await page.getByRole('button', { name: 'Connect' }).last().click()
  await page.getByText(/Both connected/).waitFor()
  const open = page.getByRole('button', { name: 'Open VRX' })
  for (let step = 0; (await open.count()) === 0; step++) {
    if (step === 12) throw new Error('the welcome setup never reached "Open VRX"')
    await page.getByRole('button', { name: 'Continue' }).click()
  }
  await open.click()
  await page.getByRole('heading', { name: 'Dashboard' }).waitFor()
}

function placeFriends(count) {
  PEOPLE.forEach((id, index) => {
    const shown = index < count
    fake.setVrcFriend({
      id,
      state: shown ? 'online' : 'offline',
      location: shown ? `${WORLDS[index % WORLDS.length]}:${index + 1}~region(us)` : 'offline',
      status: shown ? 'join me' : 'offline'
    })
  })
}

async function pictureCards() {
  return vrx.page
    .locator('[data-section="hot"] [data-hot-card-layout="picture"]')
    .evaluateAll((els) =>
      els.map((el) => {
        const card = el.getBoundingClientRect()
        const picture = el.querySelector('.glass-clip-top')?.getBoundingClientRect()
        return {
          width: Math.round(card.width),
          height: Math.round(card.height),
          pictureHeight: Math.round(picture?.height ?? 0)
        }
      })
    )
}

describe('dashboard card size', () => {
  it('keeps one, two and three hot pictures the same size at every window', async () => {
    const { page } = vrx
    await signIn()

    await page.setViewportSize({ width: 1024, height: 680 })
    await page.getByTestId('topbar-status').getByText('VRChat: Live').waitFor()
    // A retry can arrive after this test already moved sections. Put the
    // default layout back before checking what starts on screen.
    await page.locator('[data-dashboard-page]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Reorder' }).click()
    const reset = page.getByRole('main').getByRole('button', { name: 'Reset order' })
    if ((await reset.getAttribute('aria-disabled')) !== 'true') await reset.click()
    await page.keyboard.press('Escape')
    await page.locator('[data-dashboard-reorder]').waitFor({ state: 'detached' })
    await page.getByRole('radio', { name: 'VRC', exact: true }).click()
    const popular = page.locator('[data-section="popular"]')
    await popular.waitFor()
    const top = await popular.evaluate((el) => el.getBoundingClientRect().top)
    const viewportHeight = await page.evaluate(() => window.innerHeight)
    expect(top).toBeGreaterThan(0)
    expect(top).toBeLessThan(viewportHeight)

    // Two friends in one instance make Hot Instances show at the default
    // minimum of 2. Home on the stepper sets that minimum to 1.
    placeTogether()
    await page.locator('[data-section="hot"]').waitFor()
    await page.getByRole('spinbutton', { name: 'Min. friends for a hot instance' }).press('Home')

    // Hot Instances is second by default, so it draws bars. Move it above
    // Popular now and the pictures are the ones that used to grow.
    await page.keyboard.press('Escape')
    await page.locator('[data-dashboard-page]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Reorder' }).click()
    const order = () =>
      page
        .locator('[data-reorder-section]')
        .evaluateAll((els) => els.map((el) => el.getAttribute('data-reorder-section')))
    if ((await order()).indexOf('hot') > (await order()).indexOf('popular')) {
      await page.locator('[data-reorder-section="hot"] [data-reorder-item]').focus()
      await page.keyboard.press('ArrowUp')
    }
    await page.keyboard.press('Escape')
    await page.locator('[data-dashboard-reorder]').waitFor({ state: 'detached' })

    /** @type {Record<string, { width: number, height: number, pictureHeight: number }>} */
    const first = {}
    for (const count of [1, 2, 3]) {
      placeFriends(count)
      for (const viewport of VIEWPORTS) {
        await page.setViewportSize(viewport)
        await expect
          .poll(async () => {
            const boxes = await pictureCards()
            const debug = await page.evaluate(() => ({
              layouts: [...document.querySelectorAll('[data-hot-card-layout]')].map((el) =>
                el.getAttribute('data-hot-card-layout')
              ),
              sections: [...document.querySelectorAll('[data-section]')].map(
                (el) => `${el.getAttribute('data-section')}:${el.getAttribute('data-span')}`
              ),
              width:
                document.querySelector('[data-section="hot"] .dashboard-cards')?.clientWidth ?? -1
            }))
            const columns = Math.max(1, Math.floor((debug.width + 16) / (256 + 16)))
            const expected = Math.min(count, columns)
            return boxes.length === expected
              ? 'ok'
              : JSON.stringify({ count, expected, seen: boxes.length, debug })
          })
          .toBe('ok')
        const boxes = await pictureCards()
        expect(boxes.length).toBeLessThanOrEqual(count)
        const [sample] = boxes
        for (const box of boxes) {
          expect(Math.abs(box.width - sample.width)).toBeLessThanOrEqual(2)
          expect(Math.abs(box.height - sample.height)).toBeLessThanOrEqual(2)
          expect(box.width).toBeLessThanOrEqual(360)
          expect(box.pictureHeight).toBeGreaterThan(40)
          expect(box.pictureHeight).toBeLessThanOrEqual(140)
        }
        if (count === 1) first[viewport.name] = sample
        else {
          expect(Math.abs(sample.width - first[viewport.name].width)).toBeLessThanOrEqual(2)
          expect(Math.abs(sample.height - first[viewport.name].height)).toBeLessThanOrEqual(2)
        }
      }
    }
  })
})
