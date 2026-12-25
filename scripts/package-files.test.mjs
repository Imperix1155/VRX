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
    // Built into out/main already.
    'node_modules/atomically/dist/index.js',
    'node_modules/when-exit/dist/node/index.js',
    'node_modules/zod/index.js',
    'node_modules/electron-updater/out/main.test.js'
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
    'node_modules/electron-updater/README.md'
  ])('retains %s', (file) => {
    expect(isPackaged(file)).toBe(true)
  })

  it('packs every library main and the preload load when they run, and what those need', () => {
    const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages
    const [, builtIn] = /externalizeDepsPlugin\(\{ exclude: \[(.+?)\]/.exec(
      readFileSync('electron.vite.config.ts', 'utf8')
    )
    const loaded = new Set(
      ['src/main', 'src/preload', 'src/shared']
        .flatMap((folder) =>
          readdirSync(folder, { recursive: true })
            .filter((file) => /\.ts$/.test(file) && !/\.test\.ts$/.test(file))
            .map((file) => readFileSync(join(folder, file), 'utf8'))
        )
        .flatMap((text) => [...text.matchAll(/from '((?:@[^/']+\/)?[^/'.]+)/g)])
        .map(([, name]) => name)
        // Electron runs the app; it is not packed with it.
        .filter((name) => name !== 'electron' && `node_modules/${name}` in lock)
        .filter((name) => !builtIn.includes(`'${name}'`))
    )
    // The loop also visits what it adds.
    for (const name of loaded) {
      expect(isPackaged(`node_modules/${name}/package.json`), name).toBe(true)
      const needs = lock[`node_modules/${name}`]?.dependencies ?? {}
      for (const needed of Object.keys(needs)) loaded.add(needed)
    }
    expect([...loaded]).toEqual(expect.arrayContaining(['electron-updater', 'ws', 'xmlchars']))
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
