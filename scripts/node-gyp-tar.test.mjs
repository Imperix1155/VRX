import { createHash } from 'node:crypto'
import {
  createReadStream,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { patchedSource, patchNodeGypTar } from './patch-node-gyp-tar.mjs'

const require = createRequire(import.meta.url)
const tar = require('tar')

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
    const gyp = {
      opts: { 'dist-url': 'https://example.test/dist' },
      devDir: join(root, 'dev'),
      package: { installVersion: 11 },
      version: '12.4.0'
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
    const checksum = createHash('sha256').update(readFileSync(archive)).digest('hex')
    downloadModule.download = async (_gyp, url) => {
      if (String(url).endsWith('SHASUMS256.txt')) {
        return { status: 200, text: async () => `${checksum}  ${filename}\n` }
      }
      return { status: 200, body: createReadStream(archive) }
    }
    delete require.cache[installPath]
    try {
      const install = require(installPath)
      await install(gyp, [])
      const installed = join(gyp.devDir, release.versionDir)
      expect(readFileSync(join(installed, 'include', 'node.h'), 'utf8')).toBe('int x;\n')
      expect(() => readFileSync(join(installed, 'README.md'))).toThrow()
      expect(readFileSync(join(installed, 'installVersion'), 'utf8')).toBe('11\n')
    } finally {
      downloadModule.download = originalDownload
      delete require.cache[installPath]
      rmSync(root, { recursive: true, force: true })
    }
  })
})
