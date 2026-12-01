import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { Readable } from 'node:stream'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { patchedSource, patchNodeGypTar } from './patch-node-gyp-tar.mjs'

const require = createRequire(import.meta.url)
const tar = require('tar')
const headerArchs = ['ia32', 'x64', 'arm64']

const sha256 = (body) => createHash('sha256').update(body).digest('hex')

describe('node-gyp tar 8 header extract', () => {
  it('requires the patched install and rejects unexpected source', () => {
    expect(() => patchNodeGypTar(true)).not.toThrow()
    const installed = readFileSync(require.resolve('node-gyp/lib/install.js'), 'utf8')
    expect(patchedSource(installed)).toBe(installed)
    expect(() => patchedSource(`${installed}\n`)).toThrow(/Unexpected node-gyp install source/)
  })

  it('extracts headers through the patched installer download', async () => {
    const root = mkdtempSync(join(tmpdir(), 'vrx-node-gyp-install-'))
    const downloadPath = require.resolve('node-gyp/lib/download.js')
    const installPath = require.resolve('node-gyp/lib/install.js')
    const processRelease = require('node-gyp/lib/process-release')
    const downloadModule = require(downloadPath)
    const originalDownload = downloadModule.download
    const savedPlatform = process.platform
    const removed = []
    const gyp = {
      opts: { 'dist-url': 'https://example.test/dist' },
      devDir: join(root, 'dev'),
      package: { installVersion: 11 },
      version: '12.4.0',
      commands: {
        async remove(args) {
          removed.push(args)
        }
      }
    }
    const release = processRelease([], gyp, process.version, process.release)
    const filename = basename(new URL(release.tarballUrl).pathname)
    const archive = join(root, filename)
    const packed = join(root, 'src', 'node-v1')
    mkdirSync(join(packed, 'include'), { recursive: true })
    writeFileSync(join(packed, 'include', 'node.h'), 'int x;\n')
    writeFileSync(join(packed, 'README.md'), 'skip\n')
    await tar.create({ file: archive, gzip: true, cwd: join(root, 'src'), portable: true }, [
      'node-v1'
    ])
    const archiveBytes = readFileSync(archive)
    const libs = headerArchs.map((arch) => ({
      arch,
      url: release[arch].libUrl,
      path: release[arch].libPath,
      body: Buffer.from(`node.lib ${arch}\n`)
    }))
    const bodies = new Map([
      [release.tarballUrl, archiveBytes],
      ...libs.map((lib) => [lib.url, lib.body])
    ])
    const sums = [
      `${sha256(archiveBytes)}  ${filename}`,
      ...libs.map((lib) => `${sha256(lib.body)}  ${lib.path}`)
    ].join('\n')
    downloadModule.download = async (_gyp, url) => {
      const target = String(url)
      if (target === release.shasumsUrl) {
        return { status: 200, text: async () => `${sums}\n` }
      }
      const body = bodies.get(target)
      if (!body) {
        const error = new Error(`unexpected node-gyp download ${target}`)
        error.code = 'ENOTFOUND'
        throw error
      }
      return { status: 200, body: Readable.from([body]) }
    }
    // install.js reads process.platform once, when the module loads. Load it as
    // Windows so this run also fetches node.lib, which is the path that failed
    // on windows-latest. A real Windows process is already win32.
    Object.defineProperty(process, 'platform', {
      value: 'win32',
      writable: true,
      configurable: true,
      enumerable: true
    })
    delete require.cache[installPath]
    try {
      const install = require(installPath)
      await install(gyp, [])
      const installed = join(gyp.devDir, release.versionDir)
      const lib = libs.find((item) => item.arch === process.arch)
      expect(readFileSync(join(installed, 'include', 'node.h'), 'utf8')).toBe('int x;\n')
      expect(() => readFileSync(join(installed, 'README.md'))).toThrow()
      expect(readFileSync(join(installed, 'installVersion'), 'utf8')).toBe('11\n')
      expect(lib, process.arch).toBeDefined()
      expect(readFileSync(join(installed, process.arch, `${release.name}.lib`))).toEqual(lib.body)
      expect(removed).toEqual([])
    } finally {
      Object.defineProperty(process, 'platform', {
        value: savedPlatform,
        writable: true,
        configurable: true,
        enumerable: true
      })
      downloadModule.download = originalDownload
      delete require.cache[installPath]
      rmSync(root, { recursive: true, force: true })
    }
  })
})
