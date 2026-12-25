import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { load } from 'js-yaml'
import { FileMatcher } from 'app-builder-lib/out/fileMatcher.js'

const config = load(readFileSync('electron-builder.yml', 'utf8'))
const root = process.cwd()
const fileStat = statSync('package.json')
const matching = (patterns) =>
  new FileMatcher(root, '/package', (value) => value, patterns).createFilter()

// As electron-builder reads the list: it names the app's own files, and only
// its exclusions apply to the production dependencies.
const ownFile = matching([...config.files, 'package.json'])
const moduleFile = matching(['**/*', ...config.files.filter((pattern) => pattern.startsWith('!'))])
const isPackaged = (file) =>
  (file.startsWith('node_modules/') ? moduleFile : ownFile)(resolve(root, file), fileStat)

describe('packaged application file boundary', () => {
  it.each([
    'coverage/index.html',
    'test-results/result.json',
    'src/main/index.ts',
    'src/main/services/adapters/__testutils__/adapterTestKit.ts',
    'out/credential-probe/index.js',
    'electron-vite.credential-probe.config.ts',
    'scripts/credential-persistence-probe.ts',
    'scripts/git-hooks/pre-commit',
    'docs/design.html',
    'dist/design-guide/index.html',
    'e2e/fake-platforms.mjs',
    'local-notes/notes.txt',
    '.claude/settings.local.json',
    '.cursor/skills/poteto-mode/SKILL.md',
    '.env',
    '.npmrc',
    'README.md',
    'CHANGELOG.md',
    'package-lock.json',
    'tsconfig.node.tsbuildinfo',
    // Built into out/renderer already.
    'node_modules/@tanstack/react-query/build/modern/index.js',
    'node_modules/i18next/dist/cjs/i18next.js',
    'node_modules/zustand/index.js',
    'node_modules/zod/src/v4/classic/tests/string.test.ts'
  ])('excludes %s', (file) => {
    expect(isPackaged(file)).toBe(false)
  })

  it.each([
    'out/main/index.js',
    'out/preload/index.js',
    'out/renderer/index.html',
    'out/renderer/assets/main.js',
    'resources/icon.png',
    'resources/icon.ico',
    'resources/icon-16@2x.png',
    'package.json',
    'LICENSE',
    'node_modules/electron-updater/out/main.js',
    'node_modules/electron-updater/README.md',
    'node_modules/zod/index.js'
  ])('retains %s', (file) => {
    expect(isPackaged(file)).toBe(true)
  })

  it('leaves out no library that main or the preload imports', () => {
    const windowOnly = /^node_modules\/\{(.+)\}\/\*\*$/.exec(
      config.files.find((pattern) => pattern.startsWith('!node_modules/')).slice(1)
    )[1]
    const imported = ['src/main', 'src/preload', 'src/shared'].flatMap((folder) =>
      readdirSync(folder, { recursive: true })
        .filter((file) => /\.ts$/.test(file) && !/\.test\.ts$/.test(file))
        .flatMap((file) => readFileSync(join(folder, file), 'utf8').split('\n'))
        .map((line) => /from '([^'.][^']*)'/.exec(line)?.[1])
        .filter(Boolean)
    )
    for (const name of windowOnly.split(',')) {
      expect(
        imported.filter((source) => source === name || source.startsWith(`${name}/`)),
        name
      ).toEqual([])
    }
  })
})

describe('packaged Electron fuses', () => {
  it('pins the packaged runtime fuses', () => {
    expect(config.electronFuses).toEqual({
      runAsNode: false,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      enableCookieEncryption: true,
      onlyLoadAppFromAsar: true,
      grantFileProtocolExtraPrivileges: true
    })
  })
})

describe('AppImage launch arguments', () => {
  it('adds no arguments to the desktop entry', () => {
    expect(config.appImage.executableArgs).toEqual([])
  })
})

describe('macOS packaging metadata', () => {
  it('declares no unused privacy usage descriptions', () => {
    expect(config.mac.extendInfo).toBeUndefined()
  })

  it('keeps the inherited entitlements minimal', () => {
    const entitlements = readFileSync('build/entitlements.mac.plist', 'utf8')
    const keys = [...entitlements.matchAll(/<key>([^<]+)<\/key>/g)].map((match) => match[1])
    expect(keys).toEqual([
      'com.apple.security.cs.allow-jit',
      'com.apple.security.cs.allow-unsigned-executable-memory'
    ])
  })
})
