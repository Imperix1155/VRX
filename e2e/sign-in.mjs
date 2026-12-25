// Signing in to the fake platforms the way a new user does.

const WORDS = {
  en: {
    start: 'Get started',
    username: 'Username or email',
    connect: 'Connect',
    connectedAs: 'Connected as Tester VRC',
    email: 'Email address',
    bothConnected: /Both connected/,
    next: 'Continue',
    open: 'Open VRX',
    dashboard: 'Dashboard'
  },
  ja: {
    start: 'はじめる',
    username: 'ユーザー名またはメールアドレス',
    connect: '接続',
    connectedAs: 'Tester VRC として接続中',
    email: 'メールアドレス',
    bothConnected: /両方とも接続しました/,
    next: '次へ',
    open: 'VRXを開く',
    dashboard: 'ダッシュボード'
  }
}

/**
 * Walks the welcome setup and signs in to both platforms. Does nothing when
 * the app is past it, as it is for a test that runs a second time.
 */
export async function signIn(page, language = 'en') {
  const words = WORDS[language]
  const start = page.getByRole('button', { name: words.start })
  const dashboard = page.getByRole('heading', { name: words.dashboard })
  // The splash shows neither while the settings load.
  await start.or(dashboard).waitFor()
  if ((await start.count()) === 0) return
  await start.click()

  await page.getByLabel(words.username).fill('tester')
  await page.locator('input[type=password]').first().fill('password')
  await page.getByRole('button', { name: words.connect }).first().click()
  await page.getByText(words.connectedAs).waitFor()

  await page.getByLabel(words.email).fill('tester@example.com')
  await page.locator('input[type=password]').last().fill('password')
  await page.getByRole('button', { name: words.connect }).last().click()
  await page.getByText(words.bothConnected).waitFor()

  // Pages, Dashboard, Alerts, Look, then the summary's "Open VRX". The loop
  // presses Continue until that button shows, however many steps the setup
  // has, and says so plainly if it never does.
  const open = page.getByRole('button', { name: words.open })
  for (let step = 0; (await open.count()) === 0; step++) {
    if (step === 12) throw new Error('the welcome setup never reached its last button')
    await page.getByRole('button', { name: words.next }).click()
  }
  await open.click()
  await dashboard.waitFor()
}

/** The top bar's written connection state (the dot beside it is color only). */
export const waitUntilLive = (page) =>
  page
    .getByTestId('topbar-status')
    .getByText('VRChat: Live; ChilloutVR: Live')
    .waitFor({ state: 'attached' })
