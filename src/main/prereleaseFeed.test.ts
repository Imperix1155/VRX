import { createRequire } from 'node:module'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { GitHubProvider } from 'electron-updater/out/providers/GitHubProvider.js'
import { installPrereleaseFeed } from './prereleaseFeed'

type ProviderUpdater = ConstructorParameters<typeof GitHubProvider>[1]
type ProviderRuntime = ConstructorParameters<typeof GitHubProvider>[2]

function updaterFor(
  version: string,
  allowDowngrade = false,
  channel: 'beta' | 'dev' = 'dev'
): ProviderUpdater {
  return {
    currentVersion: { raw: version, version },
    channel,
    allowPrerelease: true,
    allowDowngrade,
    fullChangelog: false
  } as unknown as ProviderUpdater
}

function runtimeFor(
  platform: 'win32' | 'linux',
  request: (options: { path?: string }) => Promise<string>
): ProviderRuntime {
  return { platform, executor: { request } } as unknown as ProviderRuntime
}

const { HttpError } = createRequire(
  createRequire(import.meta.url).resolve('electron-updater/out/providers/GitHubProvider.js')
)('builder-util-runtime') as { HttpError: new (statusCode: number, message?: string) => Error }

beforeAll(() => {
  installPrereleaseFeed(GitHubProvider)
})

afterEach(() => {
  vi.unstubAllEnvs()
})

function atom(versions: readonly string[]): string {
  return `<feed>${versions
    .map(
      (version) =>
        `<entry><title>${version}</title><link href="https://github.com/example/app/releases/tag/v${version}"/><content>Fixture notes</content></entry>`
    )
    .join('')}</feed>`
}

describe('dev channel stable promotion', () => {
  it.each(['win32', 'linux'] as const)(
    'moves 1.2.0-dev.1 to stable 1.2.0 and still finds stable when no dev tag exists (%s)',
    async (platform) => {
      vi.stubEnv('TEST_UPDATER_ARCH', 'x64')
      const suffix = platform === 'linux' ? '-linux' : ''
      for (const versions of [['1.2.0', '1.2.0-dev.1'], ['1.2.0']]) {
        const requests: string[] = []
        const provider = new GitHubProvider(
          { provider: 'github', owner: 'example', repo: 'app' },
          updaterFor('1.2.0-dev.1'),
          runtimeFor(platform, async (options) => {
            const path = options.path ?? ''
            requests.push(path)
            if (path.endsWith('.atom')) return atom(versions)
            if (path === `/example/app/releases/download/v1.2.0/latest${suffix}.yml`) {
              return 'version: 1.2.0\nfiles: []'
            }
            throw new Error(`Unexpected metadata request: ${path}`)
          })
        )
        expect((await provider.getLatestVersion()).version).toBe('1.2.0')
        expect(requests.some((path) => path.includes('beta'))).toBe(false)
        expect(requests.some((path) => path.endsWith('/latest'))).toBe(false)
      }
    }
  )

  it.each(['win32', 'linux'] as const)(
    'prefers a newer dev build, and a stable release behind a newer beta (%s)',
    async (platform) => {
      vi.stubEnv('TEST_UPDATER_ARCH', 'x64')
      const suffix = platform === 'linux' ? '-linux' : ''
      const cases = [
        {
          installed: '1.2.0-dev.1',
          versions: ['1.3.0-dev.1', '1.2.0', '1.2.0-beta.9'],
          expected: '1.3.0-dev.1',
          file: `dev${suffix}.yml`
        },
        {
          installed: '1.1.0-dev.1',
          versions: ['1.3.0-beta.1', '1.2.0', '1.1.0-dev.2'],
          expected: '1.2.0',
          file: `latest${suffix}.yml`
        },
        {
          installed: '1.2.0-dev.1',
          versions: ['1.2.0-dev.2', '1.2.0-beta.9', '1.1.0'],
          expected: '1.2.0-dev.2',
          file: `dev${suffix}.yml`
        }
      ]
      for (const item of cases) {
        const requests: string[] = []
        const provider = new GitHubProvider(
          { provider: 'github', owner: 'example', repo: 'app' },
          updaterFor(item.installed),
          runtimeFor(platform, async (options) => {
            const path = options.path ?? ''
            requests.push(path)
            if (path.endsWith('.atom')) return atom(item.versions)
            if (path === `/example/app/releases/download/v${item.expected}/${item.file}`) {
              return `version: ${item.expected}\nfiles: []`
            }
            if (path.endsWith('/latest')) throw new HttpError(404, 'Not Found')
            throw new Error(`Unexpected metadata request: ${path}`)
          })
        )
        expect((await provider.getLatestVersion()).version).toBe(item.expected)
        expect(requests.some((path) => path.includes('beta'))).toBe(false)
      }
    }
  )

  it.each(['win32', 'linux'] as const)(
    'reports no update when the running build is newer than every published release (%s)',
    async (platform) => {
      vi.stubEnv('TEST_UPDATER_ARCH', 'x64')
      const cases = [
        { installed: '1.2.0', versions: ['1.1.1', '1.0.2'], allowDowngrade: false },
        {
          installed: '1.2.1-dev.1',
          versions: ['1.1.1', '1.2.0', '1.2.0-dev.4'],
          allowDowngrade: false
        },
        { installed: '1.2.1-dev.1', versions: ['1.1.1'], allowDowngrade: true }
      ]
      for (const item of cases) {
        const requests: string[] = []
        const provider = new GitHubProvider(
          { provider: 'github', owner: 'example', repo: 'app' },
          updaterFor(item.installed, item.allowDowngrade),
          runtimeFor(platform, async (options) => {
            const path = options.path ?? ''
            requests.push(path)
            if (path.endsWith('.atom')) return atom(item.versions)
            throw new Error(`Unexpected metadata request: ${path}`)
          })
        )
        const latest = await provider.getLatestVersion()
        expect(latest.version).toBe(item.installed)
        expect(latest.files).toEqual([])
        expect(requests.some((path) => path.includes('/releases/download/'))).toBe(false)
        expect(requests.some((path) => path.includes('v1.1.1'))).toBe(false)
      }
    }
  )

  // GitHub's feed holds 10 releases, so a run of dev builds pushes everything
  // else out of it.
  it.each(['win32', 'linux'] as const)(
    'finds the latest stable release behind ten builds of another channel (%s)',
    async (platform) => {
      vi.stubEnv('TEST_UPDATER_ARCH', 'x64')
      const suffix = platform === 'linux' ? '-linux' : ''
      const devBuilds = Array.from({ length: 10 }, (_, index) => `1.7.0-dev.${10 - index}`)
      const betaBuilds = Array.from({ length: 10 }, (_, index) => `1.7.0-beta.${10 - index}`)
      const cases = [
        { channel: 'beta', installed: '1.5.2', versions: devBuilds, expected: '1.6.0' },
        { channel: 'beta', installed: '1.6.0-beta.1', versions: devBuilds, expected: '1.6.0' },
        { channel: 'beta', installed: '1.6.0', versions: devBuilds, expected: null },
        { channel: 'dev', installed: '1.6.0-dev.3', versions: betaBuilds, expected: '1.6.0' }
      ] as const
      for (const item of cases) {
        const provider = new GitHubProvider(
          { provider: 'github', owner: 'example', repo: 'app' },
          updaterFor(item.installed, false, item.channel),
          runtimeFor(platform, async (options) => {
            const path = options.path ?? ''
            if (path.endsWith('.atom')) return atom(item.versions)
            if (path.endsWith('/releases/latest')) return JSON.stringify({ tag_name: 'v1.6.0' })
            if (path === `/example/app/releases/download/v1.6.0/latest${suffix}.yml`) {
              return 'version: 1.6.0\nfiles: []'
            }
            throw new Error(`Unexpected metadata request: ${path}`)
          })
        )
        expect((await provider.getLatestVersion()).version).toBe(item.expected ?? item.installed)
      }
    }
  )

  it.each(['win32', 'linux'] as const)(
    'keeps a beta install on beta builds, never a dev one (%s)',
    async (platform) => {
      vi.stubEnv('TEST_UPDATER_ARCH', 'x64')
      const suffix = platform === 'linux' ? '-linux' : ''
      const provider = new GitHubProvider(
        { provider: 'github', owner: 'example', repo: 'app' },
        updaterFor('1.6.0', false, 'beta'),
        runtimeFor(platform, async (options) => {
          const path = options.path ?? ''
          if (path.endsWith('.atom')) return atom(['1.7.0-dev.4', '1.7.0-beta.2', '1.7.0-beta.1'])
          if (path === `/example/app/releases/download/v1.7.0-beta.2/beta${suffix}.yml`) {
            return 'version: 1.7.0-beta.2\nfiles: []'
          }
          throw new Error(`Unexpected metadata request: ${path}`)
        })
      )
      expect((await provider.getLatestVersion()).version).toBe('1.7.0-beta.2')
    }
  )
})
