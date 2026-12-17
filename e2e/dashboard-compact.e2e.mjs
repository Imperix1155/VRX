// Compact is a saved choice per section. This drives the built app: the
// Settings switch, the Reorder button, the dashboard cards, and a restart.
import { mkdirSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launchVrx, removeUserData } from './app.mjs'
import { e2eArtifactsDir } from './paths.mjs'
import { startFakePlatforms } from './fake-platforms.mjs'

const SHOTS = e2eArtifactsDir()

let fake
let vrx

beforeAll(async () => {
  mkdirSync(SHOTS, { recursive: true })
  fake = await startFakePlatforms()
  vrx = await launchVrx({ fakePort: fake.port, keepUserData: true })
})

afterAll(async () => {
  await vrx?.close()
  if (vrx) removeUserData(vrx.userData)
  await fake?.close()
})

async function signIn(page) {
  const started = page.getByRole('button', { name: 'Get started' })
  if ((await started.count()) === 0) return
  await started.click()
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

async function size(page, width, height) {
  await page.setViewportSize({ width, height })
}

async function openDashboardSettings(page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click()
  await page.getByRole('heading', { name: 'Settings' }).waitFor()
  await page
    .getByRole('radiogroup', { name: 'Settings category' })
    .getByRole('radio', { name: 'Dashboard' })
    .click()
  await page.getByText('Turn sections on or off.', { exact: false }).waitFor()
}

describe('Dashboard compact sections', () => {
  it('toggles Compact in Settings and Reorder, and keeps it across a restart', async () => {
    const { page } = vrx
    await signIn(page)

    // One friend is enough to show a Hot Instances card.
    await openDashboardSettings(page)
    const threshold = page.getByRole('spinbutton', { name: 'Hot instance threshold' })
    if ((await threshold.getAttribute('aria-valuenow')) !== '1') {
      await page.getByRole('button', { name: 'Decrease' }).click()
    }
    await expect.poll(() => threshold.getAttribute('aria-valuenow')).toBe('1')

    const hotCompact = page.getByRole('radiogroup', { name: 'Compact, Hot Instances' })
    const popularCompact = page.getByRole('radiogroup', { name: 'Compact, Popular now' })
    await hotCompact.getByRole('radio', { name: 'Off' }).click()
    await popularCompact.getByRole('radio', { name: 'On' }).click()
    await size(page, 1920, 1080)
    await page.screenshot({ path: `${SHOTS}/settings-sections-1920x1080.png` })
    await size(page, 3440, 1440)
    await page.screenshot({ path: `${SHOTS}/settings-sections-3440x1440.png` })

    // Hot Instances is the picture cards, Popular now is the short cards.
    await page.getByRole('button', { name: 'Dashboard', exact: true }).first().click()
    await page.getByRole('heading', { name: 'Dashboard' }).waitFor()
    const reorderDone = page.getByRole('main').getByRole('button', { name: 'Done' })
    if ((await reorderDone.count()) > 0) await reorderDone.click()
    await page.locator('[data-hot-card-layout="picture"]').first().waitFor()
    await page.locator('[data-explore-card-layout="bar"]').first().waitFor()
    await size(page, 1920, 1080)
    await page.screenshot({ path: `${SHOTS}/dashboard-both-looks-1920x1080.png` })
    await size(page, 3440, 1440)
    await page.screenshot({ path: `${SHOTS}/dashboard-both-looks-3440x1440.png` })

    await openDashboardSettings(page)
    await hotCompact.getByRole('radio', { name: 'On' }).click()
    await popularCompact.getByRole('radio', { name: 'Off' }).click()

    await page.getByRole('button', { name: 'Reorder', exact: true }).click()
    await page.getByRole('heading', { name: 'Reorder sections' }).waitFor()
    await expect
      .poll(() => page.getByRole('button', { name: 'Compact · On' }).getAttribute('aria-pressed'))
      .toBe('true')
    await size(page, 3440, 1440)
    await page.screenshot({ path: `${SHOTS}/dashboard-reorder-3440x1440.png` })
    await page.getByRole('main').getByRole('button', { name: 'Done' }).click()

    await page.locator('[data-hot-card-layout="bar"]').first().waitFor()
    await expect.poll(() => page.locator('[data-hot-card-layout="picture"]').count()).toBe(0)
    await expect.poll(() => page.locator('[data-explore-card-layout="bar"]').count()).toBe(0)
    await page.getByRole('button', { name: /Sunset Lounge on VRChat/ }).waitFor()
    await size(page, 3440, 1440)
    await page.screenshot({ path: `${SHOTS}/dashboard-swapped-looks-3440x1440.png` })
    await size(page, 1920, 1080)
    await page.screenshot({ path: `${SHOTS}/dashboard-swapped-looks-1920x1080.png` })

    const userData = vrx.userData
    await vrx.close()
    vrx = await launchVrx({ fakePort: fake.port, userData, keepUserData: true })
    await vrx.page.getByRole('heading', { name: 'Dashboard' }).waitFor()
    await vrx.page.locator('[data-hot-card-layout="bar"]').first().waitFor()
    await expect.poll(() => vrx.page.locator('[data-hot-card-layout="picture"]').count()).toBe(0)
    await expect.poll(() => vrx.page.locator('[data-explore-card-layout="bar"]').count()).toBe(0)
  })
})
