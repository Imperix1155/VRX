// A hot-instance card must stay the same size whether the dashboard has one,
// two or three of them, at a small window, 1080p and an ultrawide. The
// picture's height is capped, and Popular now still starts on screen at the
// small window.
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launchVrx, removeUserData } from './app.mjs'
import { startFakePlatforms } from './fake-platforms.mjs'

const VIEWPORTS = [
  { width: 1024, height: 680, name: '1024x680' },
  { width: 1024, height: 700, name: '1024x700' },
  { width: 1920, height: 1080, name: '1920x1080' },
  { width: 3440, height: 1440, name: '3440x1440' }
]

// CI can write its temp directory. A local run can point this at a folder
// it wants to keep (`VRX_E2E_ARTIFACTS`).
const ARTIFACTS = process.env.VRX_E2E_ARTIFACTS || join(tmpdir(), 'vrx-e2e-artifacts')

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
  // One ChilloutVR friend is in a public instance. At a minimum of 1 that
  // is another hot card, so the count under test would not be the VRChat count.
  const state = fake.state()
  for (const friend of state.cvr.friends) friend.online = false
  fake.cvrEvent(10, [])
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
  it('keeps one, two and three hot pictures inside the size range at every window', async () => {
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
    // Hot Instances is above Popular now. Two friends in one instance make
    // the section show, and its start has to be on screen at 1024×680.
    placeTogether()
    await page.locator('[data-section="hot"]').waitFor()
    const hotTop = await page
      .locator('[data-section="hot"]')
      .evaluate((el) => el.getBoundingClientRect().top)
    const viewportHeight = await page.evaluate(() => window.innerHeight)
    expect(hotTop).toBeGreaterThan(0)
    expect(hotTop).toBeLessThan(viewportHeight)
    await page.getByRole('spinbutton', { name: 'Min. friends for a hot instance' }).press('Home')
    await page.getByRole('radio', { name: 'VRC', exact: true }).click()

    /** @type {Record<string, { width: number, height: number, pictureHeight: number }>} */
    const first = {}
    /** @type {{ viewport: string, count: number, sectionWidth: number, boxes: { width: number, height: number, pictureHeight: number }[] }[]} */
    const measured = []
    mkdirSync(ARTIFACTS, { recursive: true })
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
            const columns = Math.max(1, Math.floor((debug.width + 16) / (320 + 16)))
            const expected = Math.min(count, columns)
            return boxes.length === expected
              ? 'ok'
              : JSON.stringify({ count, expected, seen: boxes.length, debug })
          })
          .toBe('ok')
        const boxes = await pictureCards()
        expect(boxes.length).toBeLessThanOrEqual(count)
        const [sample] = boxes
        const sectionWidth = await page
          .locator('[data-section="hot"] .dashboard-cards')
          .evaluate((el) => el.clientWidth)
        const filled = boxes.reduce((sum, box) => sum + box.width, 0) + 16 * (boxes.length - 1)
        expect(Math.abs(filled - sectionWidth)).toBeLessThanOrEqual(24)
        for (const box of boxes) {
          expect(Math.abs(box.width - sample.width)).toBeLessThanOrEqual(4)
          expect(box.width).toBeGreaterThanOrEqual(300)
          expect(box.pictureHeight).toBeGreaterThan(40)
          // 16.75rem. A wide card crops instead of growing past this.
          expect(box.pictureHeight).toBeLessThanOrEqual(272)
          expect(box.height).toBeLessThanOrEqual(460)
        }
        if (viewport.width >= 3000 && count === 1) expect(sample.width).toBeGreaterThan(500)
        if (count === 1) first[viewport.name] = sample
        else expect(sample.width).toBeLessThanOrEqual(first[viewport.name].width + 4)
        measured.push({ viewport: viewport.name, count, sectionWidth, boxes })
        writeFileSync(`${ARTIFACTS}/dashboard-card-sizes.json`, JSON.stringify(measured, null, 2))
      }
    }
  })

  it('fills a half-and-half row, hides an empty partner, and photographs the layout', async () => {
    const { page } = vrx
    await signIn()
    mkdirSync(ARTIFACTS, { recursive: true })
    if ((await page.locator('[data-dashboard-reorder]').count()) > 0) {
      await page.getByRole('main').getByRole('button', { name: 'Done' }).click()
      await page.locator('[data-dashboard-reorder]').waitFor({ state: 'detached' })
    }
    // A retry keeps the same app. Put the saved layout and Hide empty back
    // before measuring, so a failed attempt cannot change the next one.
    await page.locator('[data-dashboard-page]').getByRole('button', { name: 'Settings' }).click()
    const hideEmpty = page.getByRole('radiogroup', { name: 'Hide empty sections' })
    await hideEmpty.waitFor()
    const hideOn = hideEmpty.getByRole('radio', { name: 'On' })
    if ((await hideOn.getAttribute('aria-checked')) !== 'true') await hideOn.click()
    await page
      .getByRole('navigation')
      .getByRole('button', { name: 'Dashboard', exact: true })
      .click()
    await page.locator('[data-section="quick-launch"]').waitFor()
    fake.vrcEvent('hide-notification', 'not_e2e_layout')
    await page.locator('[data-dashboard-page]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Reorder' }).click()
    const reset = page.getByRole('main').getByRole('button', { name: 'Reset order' })
    if ((await reset.getAttribute('aria-disabled')) !== 'true') await reset.click()
    await page.getByRole('main').getByRole('button', { name: 'Done' }).click()
    await page.locator('[data-dashboard-reorder]').waitFor({ state: 'detached' })
    await page.setViewportSize({ width: 3440, height: 1440 })
    await page.getByRole('radio', { name: 'ALL', exact: true }).click()
    placeFriends(0)
    await page.locator('[data-section="quick-launch"]').waitFor()

    const setWidth = async (section, name) => {
      await page
        .locator(`[data-section="${section}"]`)
        .click({ button: 'right', position: { x: 24, y: 24 } })
      await page.getByRole('menuitemradio', { name }).click()
    }
    await setWidth('quick-launch', 'Half')
    await setWidth('wearing-now', 'Half')
    const quick = await page.locator('[data-section="quick-launch"]').boundingBox()
    const worn = await page.locator('[data-section="wearing-now"]').boundingBox()
    expect(Math.abs((quick?.y ?? 0) - (worn?.y ?? 0))).toBeLessThan(12)
    expect(Math.abs((quick?.width ?? 0) - (worn?.width ?? 0))).toBeLessThan(40)
    await page.screenshot({ path: `${ARTIFACTS}/half-row-3440.png` })

    await page
      .locator('[data-section="quick-launch"]')
      .click({ button: 'right', position: { x: 24, y: 24 } })
    await page.getByRole('menu').screenshot({ path: `${ARTIFACTS}/section-menu.png` })
    await page.keyboard.press('Escape')

    // No invites: Latest invites is hidden. Hot, set to half, expands.
    await page.locator('[data-dashboard-page]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Reorder' }).click()
    await page.locator('[data-dashboard-reorder]').waitFor()
    const focusWidth = async (section, presses) => {
      await page.locator(`[data-reorder-section="${section}"] [data-reorder-item]`).focus()
      for (let i = 0; i < presses; i++) await page.keyboard.press('ArrowLeft')
    }
    await focusWidth('invites', 2)
    await focusWidth('hot', 2)
    // Wearing now is the right half. Pressing its edge and letting go
    // without moving must leave the saved width at half.
    const wornTile = page.locator('[data-reorder-section="wearing-now"]')
    expect(await wornTile.getAttribute('data-asked')).toBe('3')
    const wornBox = await wornTile.boundingBox()
    const edgeX = (wornBox?.x ?? 0) + (wornBox?.width ?? 0) - 4
    const edgeY = (wornBox?.y ?? 0) + (wornBox?.height ?? 0) / 2
    await page.mouse.move(edgeX, edgeY)
    await page.mouse.down()
    await page.mouse.up()
    expect(await wornTile.getAttribute('data-asked')).toBe('3')
    for (const viewport of [
      { width: 1920, height: 1080, name: '1920' },
      { width: 3440, height: 1440, name: '3440' }
    ]) {
      await page.setViewportSize(viewport)
      const hotTile = page.locator('[data-reorder-section="hot"]')
      const tile = await hotTile.boundingBox()
      const grabX = 40
      const grabY = (tile?.height ?? 0) / 2
      const pointerX = (tile?.x ?? 0) + grabX
      const pointerY = (tile?.y ?? 0) + grabY + 180
      await page.mouse.move((tile?.x ?? 0) + grabX, (tile?.y ?? 0) + grabY)
      await page.mouse.down()
      await page.mouse.move(pointerX, pointerY, { steps: 12 })
      const ghost = await page.locator('[data-reorder-ghost]').boundingBox()
      expect(Math.abs((ghost?.x ?? 0) + grabX - pointerX)).toBeLessThan(4)
      expect(Math.abs((ghost?.y ?? 0) + grabY - pointerY)).toBeLessThan(4)
      await page.screenshot({ path: `${ARTIFACTS}/reorder-drag-${viewport.name}.png` })
      await page.keyboard.press('Escape')
      await page.mouse.up()
      const edge = await page.locator('[data-reorder-section="popular"]').boundingBox()
      const startX = (edge?.x ?? 0) + (edge?.width ?? 0) - 8
      const startY = (edge?.y ?? 0) + (edge?.height ?? 0) / 2
      await page.mouse.move(startX, startY)
      await page.mouse.down()
      await page.mouse.move((edge?.x ?? 0) + (edge?.width ?? 0) * 0.55, startY, { steps: 12 })
      expect(await page.locator('[data-snap-preview]').count()).toBeGreaterThan(0)
      await page.screenshot({ path: `${ARTIFACTS}/reorder-resize-${viewport.name}.png` })
      await page.keyboard.press('Escape')
      await page.mouse.up()
    }
    await page.getByRole('main').getByRole('button', { name: 'Done' }).click()
    await page.locator('[data-dashboard-reorder]').waitFor({ state: 'detached' })

    placeFriends(2)
    await page.locator('[data-section="hot"]').waitFor()
    const hotBox = await page.locator('[data-section="hot"]').boundingBox()
    const grid = await page.locator('[data-dashboard-sections]').boundingBox()
    expect((hotBox?.width ?? 0) / (grid?.width ?? 1)).toBeGreaterThan(0.9)
    await page.screenshot({ path: `${ARTIFACTS}/invites-absent-hot-full-3440.png` })

    fake.vrcEvent('notification', {
      id: 'not_e2e_layout',
      type: 'invite',
      senderUserId: uid(101),
      senderUsername: 'Ada',
      details: { worldName: 'The Great Pug' }
    })
    await page.locator('[data-section="invites"]').waitFor()
    const invites = await page.locator('[data-section="invites"]').boundingBox()
    const hotShared = await page.locator('[data-section="hot"]').boundingBox()
    expect(Math.abs((invites?.y ?? 0) - (hotShared?.y ?? 1))).toBeLessThan(20)
    await page.screenshot({ path: `${ARTIFACTS}/invites-present-3440.png` })

    await page.locator('[data-dashboard-page]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Reorder' }).click()
    const resetShots = page.getByRole('main').getByRole('button', { name: 'Reset order' })
    if ((await resetShots.getAttribute('aria-disabled')) !== 'true') await resetShots.click()
    await page.getByRole('main').getByRole('button', { name: 'Done' }).click()
    await page.locator('[data-dashboard-reorder]').waitFor({ state: 'detached' })
    // The card-count shots are VRChat only, matching the size test. A
    // ChilloutVR friend in a public instance would add a card.
    await page.getByRole('radio', { name: 'VRC', exact: true }).click()

    for (const viewport of [
      { width: 3440, height: 1440, name: '3440' },
      { width: 1920, height: 1080, name: '1920' },
      { width: 1024, height: 700, name: '1024' }
    ]) {
      await page.setViewportSize(viewport)
      for (const count of [1, 2, 4]) {
        placeFriends(count)
        await expect
          .poll(
            async () => {
              const boxes = await pictureCards()
              const width = await page
                .locator('[data-section="hot"] .dashboard-cards')
                .evaluate((el) => el.clientWidth)
              const columns = Math.max(1, Math.floor((width + 16) / (320 + 16)))
              return boxes.length === Math.min(count, columns) ? 'ok' : `${boxes.length}/${columns}`
            },
            { timeout: 8_000 }
          )
          .toBe('ok')
        await page.screenshot({ path: `${ARTIFACTS}/hot-${count}-${viewport.name}.png` })
      }
    }

    await page.setViewportSize({ width: 1440, height: 900 })
    await page.locator('[data-dashboard-page]').getByRole('button', { name: 'Settings' }).click()
    const hideOff = page.getByRole('radiogroup', { name: 'Hide empty sections' })
    await hideOff.getByRole('radio', { name: 'Off' }).click()
    expect(await hideOff.getByRole('radio', { name: 'Off' }).getAttribute('aria-checked')).toBe(
      'true'
    )
    await page
      .getByRole('navigation')
      .getByRole('button', { name: 'Dashboard', exact: true })
      .click()
    await page.locator('[data-dashboard-page]').waitFor()
    placeFriends(0)
    await page.locator('[data-section="hot"]').scrollIntoViewIfNeeded()
    await page.screenshot({ path: `${ARTIFACTS}/hide-empty-off.png` })
    await page.getByText('No hot instances currently').waitFor()
    await page.getByRole('radio', { name: 'VRC', exact: true }).click()
    await page.screenshot({ path: `${ARTIFACTS}/filter-vrc.png` })
    await page.getByRole('radio', { name: 'ALL', exact: true }).click()
  })

  it('grows a right-hand third into a half and drops a block beside another', async () => {
    const { page } = vrx
    await signIn()
    mkdirSync(ARTIFACTS, { recursive: true })
    if ((await page.locator('[data-dashboard-reorder]').count()) > 0) {
      await page.getByRole('main').getByRole('button', { name: 'Done' }).click()
      await page.locator('[data-dashboard-reorder]').waitFor({ state: 'detached' })
    }
    await page.locator('[data-dashboard-page]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Reorder' }).click()
    await page.locator('[data-dashboard-reorder]').waitFor()
    const reset = page.getByRole('main').getByRole('button', { name: 'Reset order' })
    if ((await reset.getAttribute('aria-disabled')) !== 'true') await reset.click()

    const focusItem = (section) =>
      page.locator(`[data-reorder-section="${section}"] [data-reorder-item]`).focus()
    await focusItem('hot')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowUp')
    await focusItem('quick-launch')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await focusItem('hot')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    expect(
      await page.locator('[data-reorder-section="quick-launch"]').getAttribute('data-asked')
    ).toBe('3')
    expect(await page.locator('[data-reorder-section="hot"]').getAttribute('data-asked')).toBe('2')

    for (const viewport of [
      { width: 1920, height: 1080, name: '1920' },
      { width: 3440, height: 1440, name: '3440' }
    ]) {
      await page.setViewportSize(viewport)
      const hotTile = page.locator('[data-reorder-section="hot"]')
      const fill = page.locator('[data-auto-fill="hot"]')
      await hotTile.scrollIntoViewIfNeeded()
      const hot = await hotTile.boundingBox()
      const hatch = await fill.boundingBox()
      const grid = await page.locator('[data-dashboard-reorder] .dashboard-grid').boundingBox()
      expect(hatch?.x ?? 0).toBeGreaterThan((hot?.x ?? 0) + (hot?.width ?? 0) - 8)
      expect((hot?.x ?? 0) + (hot?.width ?? 0)).toBeLessThan(
        (grid?.x ?? 0) + (grid?.width ?? 0) - 40
      )
      const y = (hot?.y ?? 0) + (hot?.height ?? 0) / 2
      await page.mouse.move((hot?.x ?? 0) + (hot?.width ?? 0) - 6, y)
      await page.mouse.down()
      await page.mouse.move((grid?.x ?? 0) + (grid?.width ?? 0) - 8, y, { steps: 14 })
      expect(await hotTile.innerText()).toContain('Half')
      await page.screenshot({ path: `${ARTIFACTS}/reorder-grow-half-${viewport.name}.png` })
      await page.mouse.up()
      expect(await hotTile.getAttribute('data-asked')).toBe('3')
      if (viewport.name !== '3440') {
        await focusItem('hot')
        await page.keyboard.press('ArrowLeft')
        expect(await hotTile.getAttribute('data-asked')).toBe('2')
      }
    }

    if ((await reset.getAttribute('aria-disabled')) !== 'true') await reset.click()
    for (const viewport of [
      { width: 1920, height: 1080, name: '1920' },
      { width: 3440, height: 1440, name: '3440' }
    ]) {
      await page.setViewportSize(viewport)
      const quickTile = page.locator('[data-reorder-section="quick-launch"]')
      const hotTile = page.locator('[data-reorder-section="hot"]')
      await quickTile.scrollIntoViewIfNeeded()
      const quick = await quickTile.boundingBox()
      const hot = await hotTile.boundingBox()
      const startX = (hot?.x ?? 0) + 48
      const startY = (hot?.y ?? 0) + (hot?.height ?? 0) / 2
      const dropX = (quick?.x ?? 0) + (quick?.width ?? 0) * 0.85
      const dropY = (quick?.y ?? 0) + (quick?.height ?? 0) / 2
      await page.mouse.move(startX, startY)
      await page.mouse.down()
      await page.mouse.move(dropX, dropY, { steps: 16 })
      expect(await quickTile.getAttribute('data-drop-side')).toBe('right')
      expect(await page.locator('[data-drop-marker]').count()).toBe(1)
      await page.screenshot({ path: `${ARTIFACTS}/reorder-beside-${viewport.name}.png` })
      await page.mouse.up()
      const sharedQuick = await quickTile.boundingBox()
      const sharedHot = await hotTile.boundingBox()
      expect(Math.abs((sharedQuick?.y ?? 0) - (sharedHot?.y ?? 0))).toBeLessThan(12)
      expect(await quickTile.getAttribute('data-asked')).toBe('3')
      expect(await hotTile.getAttribute('data-asked')).toBe('3')
      if (viewport.name !== '3440' && (await reset.getAttribute('aria-disabled')) !== 'true') {
        await reset.click()
      }
    }
    await page.getByRole('main').getByRole('button', { name: 'Done' }).click()
    await page.locator('[data-dashboard-reorder]').waitFor({ state: 'detached' })
  })
})
