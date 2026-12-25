import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isOffLimitsFolder, type OffLimitsPaths } from './offLimitsFolder'

let root: string
let paths: OffLimitsPaths

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vrx-off-limits-'))
  paths = { appDataPath: join(root, 'appData'), homePath: join(root, 'home') }
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

function folder(...parts: string[]): string {
  const path = join(root, ...parts)
  mkdirSync(path, { recursive: true })
  return path
}

describe('folders VRX never writes to', () => {
  it.each([
    ['VRCX', ['appData', 'VRCX']],
    ['a folder inside VRCX', ['appData', 'VRCX', 'backups']],
    ['CVRX', ['appData', 'CVRX', 'CVRConfigs']],
    ['the games\u2019 own data on Windows', ['home', 'AppData', 'LocalLow', 'VRChat', 'VRChat']],
    ['a game in any Steam library', ['games', 'SteamApps', 'common', 'ChilloutVR']]
  ])('refuses %s', async (_label, parts) => {
    expect(await isOffLimitsFolder(folder(...parts), paths)).toBe(true)
  })

  it.each([
    ['a folder of the user\u2019s own', ['home', 'Documents', 'VRX backups']],
    ['one that only starts with the same letters', ['appData', 'VRCX backups']],
    ['the folder that holds VRCX\u2019s', ['appData']],
    ['the drive a Steam library is on', ['games']]
  ])('allows %s', async (_label, parts) => {
    folder('appData', 'VRCX')
    folder('games', 'steamapps')
    expect(await isOffLimitsFolder(folder(...parts), paths)).toBe(false)
  })

  it('follows a link to where it leads', async () => {
    const vrcx = folder('appData', 'VRCX')
    folder('home')
    const link = join(root, 'home', 'backups')
    symlinkSync(vrcx, link, 'junction')
    expect(await isOffLimitsFolder(link, paths)).toBe(true)
  })
})
