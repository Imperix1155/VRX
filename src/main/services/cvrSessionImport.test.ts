import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { importCvrSession, type CvrSessionImportPaths } from './cvrSessionImport'

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return { ...actual, readdir: vi.fn(actual.readdir) }
})

const GAME_DATA = join('steamapps', 'common', 'ChilloutVR', 'ChilloutVR_Data')
const CVRX_USER = { username: 'cvrx-user', accessKey: 'cvrx-key' }

let root: string
let game: string
let steam: string

const write = (path: string, contents: string): void => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, contents)
}

const importOn = (
  platform: NodeJS.Platform = 'linux',
  environment: CvrSessionImportPaths['environment'] = {}
): ReturnType<typeof importCvrSession> =>
  importCvrSession({
    appDataPath: join(root, 'app-data'),
    homePath: join(root, 'home'),
    platform,
    environment
  })

const cvrxFile = (name: string, data: object, FileVersion = 1): void => {
  write(join(root, 'app-data', 'CVRX', 'CVRConfigs', name), JSON.stringify({ FileVersion, data }))
}

/** What CVRX keeps: the game it starts and the account it has active. */
const cvrxConfig = (data: object = {}): void => {
  cvrxFile('config.json', { CVRExecutable: join(game, 'ChilloutVR.exe'), ...data })
}

const cvrxAccounts = (...accounts: Array<{ username: string; accessKey: string }>): void => {
  const saved = accounts.map(({ username, accessKey }, index) => [
    `account-${index}`,
    { Username: username, AccessKey: accessKey, ImageUrl: 'ignored' }
  ])
  cvrxFile('credentials.json', Object.fromEntries(saved))
}

const profileXml = (username: string, accessKey: string): string =>
  `<LoginProfile><Username>${username}</Username><AccessKey>${accessKey}</AccessKey></LoginProfile>`

const gameProfile = (contents: string, name = 'autologin.profile'): void => {
  write(join(game, 'ChilloutVR_Data', name), contents)
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vrx-cvr-import-'))
  game = join(root, 'game')
  steam = join(root, 'home', '.local', 'share', 'Steam')
  vi.mocked(readdir).mockClear()
})

afterEach(() => {
  rmSync(root, { recursive: true })
})

describe('importCvrSession', () => {
  it('finds nothing when neither the game nor CVRX saved a sign-in', async () => {
    await expect(importOn()).resolves.toBeNull()
  })

  it("prefers the game's own sign-in to the one CVRX saved", async () => {
    cvrxConfig({ ActiveUsername: CVRX_USER.username })
    cvrxAccounts(CVRX_USER)
    await expect(importOn()).resolves.toEqual(CVRX_USER)

    gameProfile(`<?xml version="1.0" encoding="utf-8"?>${profileXml('a&amp;b', '&lt;&quot;key')}`)
    await expect(importOn()).resolves.toEqual({ username: 'a&b', accessKey: '<"key' })
  })

  it('looks in every Steam library', async () => {
    const library = join(root, 'other-drive', 'SteamLibrary')
    write(
      join(steam, 'steamapps', 'libraryfolders.vdf'),
      `"libraryfolders" { "0" { "path" "${library.replaceAll('\\', '\\\\')}" } }`
    )
    write(join(library, GAME_DATA, 'AutoLogin-main.profile'), profileXml('other', 'drive'))
    await expect(importOn()).resolves.toEqual({ username: 'other', accessKey: 'drive' })
  })

  it.each([
    ['linux', {}, ['home', '.var', 'app', 'com.valvesoftware.Steam', '.local', 'share', 'Steam']],
    ['darwin', {}, ['app-data', 'Steam']],
    ['win32', 'ProgramFiles(x86)', ['programs', 'Steam']],
    ['win32', 'ProgramFiles', ['programs', 'Steam']]
  ] as const)('knows where Steam is on %s %s', async (platform, variable, folder) => {
    write(join(root, ...folder, GAME_DATA, 'autologin.profile'), profileXml('user', 'key'))
    const environment = typeof variable === 'string' ? { [variable]: join(root, 'programs') } : {}
    await expect(importOn(platform, environment)).resolves.toEqual({
      username: 'user',
      accessKey: 'key'
    })
  })

  it('does not choose between two sign-ins, unless CVRX has one of them active', async () => {
    cvrxConfig()
    gameProfile(profileXml('first', 'key-1'), 'autologin-a.profile')
    gameProfile(profileXml('second', 'key-2'), 'autologin-b.profile')
    await expect(importOn()).resolves.toBeNull()
    cvrxConfig({ ActiveUsername: 'second' })
    await expect(importOn()).resolves.toEqual({ username: 'second', accessKey: 'key-2' })
  })

  it('takes the same sign-in, found twice, once', async () => {
    cvrxConfig()
    gameProfile(profileXml('user', 'key'))
    write(join(steam, GAME_DATA, 'autologin.profile'), profileXml('user', 'key'))
    await expect(importOn()).resolves.toEqual({ username: 'user', accessKey: 'key' })
  })

  it('does not choose between the accounts CVRX saved, unless one is active', async () => {
    cvrxAccounts(CVRX_USER, { username: 'other', accessKey: 'other-key' })
    await expect(importOn()).resolves.toBeNull()
    cvrxConfig({ ActiveUsername: CVRX_USER.username })
    await expect(importOn()).resolves.toEqual(CVRX_USER)
  })

  it.each([
    ['a missing field', '<LoginProfile><Username>user</Username></LoginProfile>'],
    ['a field that is there twice', profileXml('user', 'key').repeat(2)],
    ['a field with elements in it', profileXml('<b>user</b>', 'key')],
    ['CDATA', profileXml('<![CDATA[user]]>', 'key')],
    ['an entity of its own', `<!DOCTYPE x [<!ENTITY key "k">]>${profileXml('user', '&key;')}`],
    ['a control character', profileXml('user&#13;', 'key')],
    ['an unfinished entity', profileXml('user&amp', 'key')],
    ['an empty field', profileXml('', 'key')],
    ['a key no header can carry', profileXml('user', 'key-☃')],
    ['more than any profile holds', profileXml('user', 'key') + ' '.repeat(1_048_576)]
  ])('ignores a profile with %s', async (_what, contents) => {
    cvrxConfig()
    gameProfile(contents)
    await expect(importOn()).resolves.toBeNull()
  })

  it('ignores CVRX files that are not as CVRX writes them', async () => {
    write(join(root, 'app-data', 'CVRX', 'CVRConfigs', 'credentials.json'), '{not-json')
    await expect(importOn()).resolves.toBeNull()
    cvrxFile('credentials.json', { a: { Username: 'user', AccessKey: 'key' } }, 2)
    await expect(importOn()).resolves.toBeNull()
    cvrxFile('credentials.json', { a: { Username: 'user', AccessKey: 1 }, b: 'user' })
    await expect(importOn()).resolves.toBeNull()
  })

  it.runIf(process.platform !== 'win32')('does not follow a linked profile', async () => {
    cvrxConfig()
    write(join(root, 'elsewhere'), profileXml('user', 'key'))
    mkdirSync(join(game, 'ChilloutVR_Data'), { recursive: true })
    symlinkSync(join(root, 'elsewhere'), join(game, 'ChilloutVR_Data', 'autologin.profile'))
    await expect(importOn()).resolves.toBeNull()
  })

  it.each([
    ['another program', () => join(game, 'Other.exe')],
    ['a relative path', () => join('game', 'ChilloutVR.exe')],
    ['a program on a server', () => '//server/share/ChilloutVR.exe']
  ])('looks nowhere when CVRX starts %s', async (_what, executable) => {
    cvrxConfig({ CVRExecutable: executable() })
    await expect(importOn('win32')).resolves.toBeNull()
    expect(readdir).not.toHaveBeenCalled()
  })

  it('never opens a Steam library on a server', async () => {
    const server = ['', '', 'server', 'share'].join('\\')
    write(
      join(root, 'programs', 'Steam', 'steamapps', 'libraryfolders.vdf'),
      `"path" "${server.replaceAll('\\', '\\\\')}" "path" "//server/share"`
    )
    await importOn('win32', { ProgramFiles: join(root, 'programs') })
    expect(vi.mocked(readdir).mock.calls).toEqual([[join(root, 'programs', 'Steam', GAME_DATA)]])
  })

  it('does not wait for a drive that does not answer', async () => {
    cvrxAccounts(CVRX_USER)
    vi.mocked(readdir).mockReturnValueOnce(new Promise(() => undefined))
    await expect(importOn()).resolves.toEqual(CVRX_USER)
  })
})
