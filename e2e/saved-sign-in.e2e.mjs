// A sign-in outlives a restart, and nothing on disk shows it. On Linux VRX
// keeps it in the computer's keyring, or encrypts it itself where there is
// none; both are tried. CI runs these tests in a session with a keyring.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { launchVrx, removeUserData } from './app.mjs'
import { startFakePlatforms } from './fake-platforms.mjs'
import { signIn, waitUntilLive } from './sign-in.mjs'

/** Electron's name for each place on Linux, by the switch that picks it. */
const LINUX_PLACES = { 'gnome-libsecret': 'gnome_libsecret', basic: 'basic_text' }
const stores = process.platform === 'linux' ? Object.keys(LINUX_PLACES) : ['of the system']

let fake
beforeAll(async () => {
  fake = await startFakePlatforms()
})
afterAll(() => fake?.close())

it.each(stores)('keeps a sign-in in the store %s, unreadable, across a restart', async (store) => {
  const options = {
    fakePort: fake.port,
    keepUserData: true,
    args: process.platform === 'linux' ? [`--password-store=${store}`] : []
  }
  let vrx = await launchVrx(options)
  const { userData } = vrx
  try {
    await signIn(vrx.page)
    if (process.platform === 'linux') {
      const place = await vrx.app.evaluate(({ safeStorage }) =>
        safeStorage.getSelectedStorageBackend()
      )
      expect(place).toBe(LINUX_PLACES[store])
    }
    await vrx.close()

    const readable = readdirSync(userData, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      // What the fake platforms hand out as a session.
      .filter((file) => /authcookie_fake_|fakeaccesskey_/.test(readFileSync(file, 'latin1')))
    expect(readable).toEqual([])

    vrx = await launchVrx({ ...options, userData })
    await waitUntilLive(vrx.page)
  } finally {
    await vrx.close()
    removeUserData(userData)
  }
})
