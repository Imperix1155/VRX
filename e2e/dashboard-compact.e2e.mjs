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

async function signIn(page, copy) {
  const started = page.getByRole('button', { name: copy.getStarted })
  const dashboard = page.getByRole('heading', { name: copy.dashboard })
  // The splash has no buttons while settings hydrate. A count of 0 there is
  // a brand-new profile too, and returning skips sign-in. The Japanese case
  // launches and checks at once, so a busy runner is still on the splash and
  // the shell button never appears. Wait for the welcome button or the
  // signed-in heading, then skip only the heading.
  await started.or(dashboard).waitFor()
  if ((await started.count()) === 0) return
  await started.click()
  await page.getByLabel(copy.username).fill('tester')
  await page.locator('input[type=password]').first().fill('password')
  await page.getByRole('button', { name: copy.connect }).first().click()
  await page.getByText(copy.connectedAs).waitFor()
  await page.getByLabel(copy.email).fill('tester@example.com')
  await page.locator('input[type=password]').last().fill('password')
  await page.getByRole('button', { name: copy.connect }).last().click()
  await page.getByText(copy.bothConnected).waitFor()
  const open = page.getByRole('button', { name: copy.openVrx })
  for (let step = 0; (await open.count()) === 0; step++) {
    if (step === 12) throw new Error('the welcome setup never reached the open button')
    await page.getByRole('button', { name: copy.continue }).click()
  }
  await open.click()
  await page.getByRole('heading', { name: copy.dashboard }).waitFor()
}

const EN = {
  getStarted: 'Get started',
  username: 'Username or email',
  connect: 'Connect',
  connectedAs: 'Connected as Tester VRC',
  email: 'Email address',
  bothConnected: /Both connected/,
  openVrx: 'Open VRX',
  continue: 'Continue',
  dashboard: 'Dashboard',
  settings: 'Settings',
  reorder: 'Reorder',
  reorderHeading: 'Reorder sections',
  done: 'Done'
}

const JA = {
  getStarted: 'はじめる',
  username: 'ユーザー名またはメールアドレス',
  connect: '接続',
  connectedAs: 'Tester VRC として接続中',
  email: 'メールアドレス',
  bothConnected: /両方とも接続しました/,
  openVrx: 'VRXを開く',
  continue: '次へ',
  dashboard: 'ダッシュボード',
  settings: '設定',
  reorder: '並べ替え',
  reorderHeading: 'セクションの並べ替え',
  done: '完了'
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
  await page.getByText('Hiding a section keeps its page.', { exact: false }).waitFor()
}

async function box(locator, label) {
  const value = await locator.boundingBox()
  if (value === null) throw new Error(`no box for ${label}`)
  return value
}

async function assertReorderCompactHeader(page) {
  await page.locator('[data-compact-toggle="hot"]').scrollIntoViewIfNeeded()
  for (const section of ['hot', 'popular']) {
    const card = page.locator(`[data-reorder-section="${section}"]`)
    const header = card.locator('[data-reorder-header]')
    const title = card.locator('[data-reorder-item]')
    const compact = card.locator(`[data-compact-toggle="${section}"]`)
    const width = card.locator('[data-reorder-width]')
    const cardBox = await box(card, `${section} card`)
    const headerBox = await box(header, `${section} header`)
    const titleBox = await box(title, `${section} title`)
    const compactBox = await box(compact, `${section} compact`)
    const widthBox = await box(width, `${section} width`)
    const compactMid = compactBox.y + compactBox.height / 2
    const widthMid = widthBox.y + widthBox.height / 2
    expect(Math.abs(compactMid - widthMid), `${section} compact aligns with width`).toBeLessThan(4)
    expect(compactBox.x + compactBox.width, `${section} compact sits left of width`).toBeLessThan(
      widthBox.x + 0.5
    )
    expect(
      titleBox.x + titleBox.width,
      `${section} title stays left of compact`
    ).toBeLessThanOrEqual(compactBox.x + 1)
    expect(compactBox.y, `${section} compact is in the header`).toBeGreaterThanOrEqual(
      headerBox.y - 1
    )
    expect(
      compactBox.y + compactBox.height,
      `${section} compact stays in the header`
    ).toBeLessThanOrEqual(headerBox.y + headerBox.height + 1)
    expect(compactBox.x, `${section} compact stays in the card`).toBeGreaterThanOrEqual(cardBox.x)
    expect(
      compactBox.x + compactBox.width,
      `${section} compact right edge stays in the card`
    ).toBeLessThanOrEqual(cardBox.x + cardBox.width + 0.5)
    expect(widthBox.x + widthBox.width, `${section} width stays in the card`).toBeLessThanOrEqual(
      cardBox.x + cardBox.width + 0.5
    )
    expect(compactBox.y, `${section} compact is not at the bottom`).toBeLessThan(
      cardBox.y + cardBox.height / 2
    )
    expect(await compact.isVisible(), `${section} compact is visible`).toBe(true)
    expect(await width.isVisible(), `${section} width is visible`).toBe(true)
    const titleText = card.locator('[data-reorder-title]')
    const titleTextBox = await box(titleText, `${section} title text`)
    expect(titleTextBox.width, `${section} title remains visible`).toBeGreaterThan(8)
    const off = card.locator('[data-reorder-off]')
    if ((await off.count()) > 0) {
      const offBox = await box(off, `${section} off`)
      expect(offBox.x, `${section} off stays in the card`).toBeGreaterThanOrEqual(cardBox.x)
      expect(
        offBox.x + offBox.width,
        `${section} off right edge stays in the card`
      ).toBeLessThanOrEqual(cardBox.x + cardBox.width + 0.5)
      expect(await off.isVisible(), `${section} off is visible`).toBe(true)
    }
  }
}

async function setSpan(page, section, presses) {
  await page.locator(`[data-reorder-section="${section}"] [data-reorder-item]`).focus()
  for (let i = 0; i < presses; i++) await page.keyboard.press('ArrowLeft')
}

async function openReorder(page, copy) {
  const done = page.getByRole('main').getByRole('button', { name: copy.done })
  if ((await done.count()) > 0) return
  await page.getByRole('button', { name: copy.dashboard, exact: true }).first().click()
  await page.getByRole('heading', { name: copy.dashboard }).waitFor()
  await page.locator('[data-dashboard-page]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: copy.reorder }).click()
  await page.getByRole('heading', { name: copy.reorderHeading }).waitFor()
}

describe('Dashboard compact sections', () => {
  it('toggles Compact in Settings and Reorder, and keeps it across a restart', async () => {
    const { page } = vrx
    await signIn(page, EN)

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
      .poll(() => page.locator('[data-compact-toggle="hot"]').getAttribute('aria-pressed'))
      .toBe('true')

    const hotToggle = page.locator('[data-compact-toggle="hot"]')
    await size(page, 1920, 1080)
    await assertReorderCompactHeader(page)
    await page.screenshot({ path: `${SHOTS}/dashboard-reorder-header-1920x1080.png` })

    await size(page, 900, 670)
    await assertReorderCompactHeader(page)
    await page.screenshot({ path: `${SHOTS}/dashboard-reorder-header-900x670.png` })
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'))
    await assertReorderCompactHeader(page)
    await page.screenshot({ path: `${SHOTS}/dashboard-reorder-header-dark-900x670.png` })
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'))

    await setSpan(page, 'hot', 2)
    await expect
      .poll(() => page.locator('[data-reorder-section="hot"]').getAttribute('data-asked'))
      .toBe('3')
    await assertReorderCompactHeader(page)
    await page.screenshot({ path: `${SHOTS}/dashboard-reorder-header-half-900x670.png` })

    await setSpan(page, 'popular', 3)
    await expect
      .poll(() => page.locator('[data-reorder-section="popular"]').getAttribute('data-asked'))
      .toBe('2')
    await assertReorderCompactHeader(page)
    await page.screenshot({ path: `${SHOTS}/dashboard-reorder-header-third-900x670.png` })

    await page.getByRole('main').getByRole('button', { name: 'Done' }).click()
    await openDashboardSettings(page)
    await page
      .getByRole('radiogroup', { name: 'Hot Instances', exact: true })
      .getByRole('radio', { name: 'Off' })
      .click()
    await page
      .getByRole('radiogroup', { name: 'Popular now', exact: true })
      .getByRole('radio', { name: 'Off' })
      .click()
    await page.getByRole('button', { name: 'Reorder', exact: true }).click()
    await page.getByRole('heading', { name: 'Reorder sections' }).waitFor()
    await size(page, 900, 670)
    await setSpan(page, 'hot', 3)
    await setSpan(page, 'popular', 3)
    await expect
      .poll(() => page.locator('[data-reorder-section="hot"]').getAttribute('data-asked'))
      .toBe('2')
    await expect
      .poll(() => page.locator('[data-reorder-section="popular"]').getAttribute('data-asked'))
      .toBe('2')
    await assertReorderCompactHeader(page)
    await expect
      .poll(() => page.locator('[data-reorder-section="hot"] [data-reorder-off]').count())
      .toBe(1)
    await expect
      .poll(() => page.locator('[data-reorder-section="popular"] [data-reorder-off]').count())
      .toBe(1)
    await page.screenshot({ path: `${SHOTS}/dashboard-reorder-header-off-third-900x670.png` })

    const orderBefore = await page
      .locator('[data-dashboard-reorder] [data-reorder-section]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('data-reorder-section')))
    await hotToggle.click()
    await expect.poll(() => hotToggle.getAttribute('aria-pressed')).toBe('false')
    await hotToggle.focus()
    await page.keyboard.press('Enter')
    await expect.poll(() => hotToggle.getAttribute('aria-pressed')).toBe('true')
    await page.keyboard.press(' ')
    await expect.poll(() => hotToggle.getAttribute('aria-pressed')).toBe('false')
    await page.keyboard.press('Enter')
    await expect.poll(() => hotToggle.getAttribute('aria-pressed')).toBe('true')
    const orderAfter = await page
      .locator('[data-dashboard-reorder] [data-reorder-section]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('data-reorder-section')))
    expect(orderAfter).toEqual(orderBefore)

    await size(page, 3440, 1440)
    await page.screenshot({ path: `${SHOTS}/dashboard-reorder-3440x1440.png` })
    if ((await page.getByRole('main').getByRole('button', { name: 'Done' }).count()) > 0) {
      await page.getByRole('main').getByRole('button', { name: 'Done' }).click()
    }
    await openDashboardSettings(page)
    await page
      .getByRole('radiogroup', { name: 'Hot Instances', exact: true })
      .getByRole('radio', { name: 'On' })
      .click()
    await page
      .getByRole('radiogroup', { name: 'Popular now', exact: true })
      .getByRole('radio', { name: 'On' })
      .click()
    await page.getByRole('button', { name: 'Dashboard', exact: true }).first().click()
    await page.getByRole('heading', { name: 'Dashboard' }).waitFor()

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

  it('keeps the Reorder Compact header reachable in Japanese at narrow widths', async () => {
    await vrx?.close()
    if (vrx) removeUserData(vrx.userData)
    vrx = await launchVrx({ fakePort: fake.port, locale: 'ja-JP', keepUserData: true })
    const { page } = vrx
    await signIn(page, JA)
    await openReorder(page, JA)
    await size(page, 900, 670)
    await assertReorderCompactHeader(page)
    await page.screenshot({ path: `${SHOTS}/dashboard-reorder-header-ja-900x670.png` })
    await setSpan(page, 'hot', 2)
    await setSpan(page, 'popular', 3)
    await assertReorderCompactHeader(page)
    await page.screenshot({ path: `${SHOTS}/dashboard-reorder-header-ja-narrow-spans-900x670.png` })
    await page.getByRole('main').getByRole('button', { name: '完了' }).click()
    await page.getByRole('button', { name: '設定', exact: true }).first().click()
    await page.getByRole('heading', { name: '設定' }).waitFor()
    await page
      .getByRole('radiogroup', { name: '設定カテゴリ' })
      .getByRole('radio', { name: 'ダッシュボード' })
      .click()
    await page
      .getByRole('radiogroup', { name: 'ホットインスタンス', exact: true })
      .getByRole('radio', { name: 'オフ' })
      .click()
    await page
      .getByRole('radiogroup', { name: 'いま人気', exact: true })
      .getByRole('radio', { name: 'オフ' })
      .click()
    await page.getByRole('button', { name: '並べ替え', exact: true }).click()
    await page.getByRole('heading', { name: 'セクションの並べ替え' }).waitFor()
    await size(page, 900, 670)
    await setSpan(page, 'hot', 3)
    await setSpan(page, 'popular', 3)
    await assertReorderCompactHeader(page)
    await page.screenshot({ path: `${SHOTS}/dashboard-reorder-header-ja-off-third-900x670.png` })
    const compact = page.locator('[data-compact-toggle="hot"]')
    const before = await compact.getAttribute('aria-pressed')
    await compact.click()
    await expect.poll(() => compact.getAttribute('aria-pressed')).not.toBe(before)
  })
})
