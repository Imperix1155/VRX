import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { extractHashedDownload } from './node-gyp-tar-extract.mjs'
import { patchNodeGypTar, patchedInstallSource } from './patch-node-gyp-tar.mjs'

const require = createRequire(import.meta.url)
const tar = require('tar')

class ShaSum extends Transform {
  constructor(callback) {
    super()
    this._callback = callback
    this._digester = createHash('sha256')
  }

  _transform(chunk, _, callback) {
    this._digester.update(chunk)
    callback(null, chunk)
  }

  _flush(callback) {
    this._callback(null, this._digester.digest('hex'))
    callback()
  }
}

describe('node-gyp tar download', () => {
  it('extracts a hashed download with tar input', async () => {
    const root = mkdtempSync(join(tmpdir(), 'vrx-node-gyp-tar-'))
    try {
      const packed = join(root, 'node-v1')
      mkdirSync(join(packed, 'include'), { recursive: true })
      writeFileSync(join(packed, 'include', 'node.h'), 'int x;\n')
      writeFileSync(join(packed, 'skip.txt'), 'no\n')
      const archive = join(root, 'node.tar')
      await tar.create({ file: archive, portable: true, cwd: root }, ['node-v1'])
      const dest = join(root, 'out')
      mkdirSync(dest)
      let checksum = ''
      const warnings = []
      await extractHashedDownload(
        Readable.from([readFileSync(archive)]),
        new ShaSum((_, sum) => {
          checksum = sum
        }),
        tar,
        {
          strip: 1,
          cwd: dest,
          filter: (entryPath) => entryPath.endsWith('.h') || entryPath.endsWith('.gypi'),
          onwarn: (code) => warnings.push(code)
        }
      )
      expect(checksum).toMatch(/^[a-f0-9]{64}$/)
      expect(readFileSync(join(dest, 'include', 'node.h'), 'utf8')).toBe('int x;\n')
      expect(() => readFileSync(join(dest, 'skip.txt'))).toThrow(/ENOENT/)
      expect(warnings).toEqual([])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('extracts a gzip header download delivered in several chunks', async () => {
    const root = mkdtempSync(join(tmpdir(), 'vrx-node-gyp-tar-gz-'))
    try {
      const packed = join(root, 'node-v1')
      mkdirSync(join(packed, 'include'), { recursive: true })
      writeFileSync(join(packed, 'include', 'node.h'), 'int y;\n')
      writeFileSync(join(packed, 'skip.txt'), 'no\n')
      const archive = join(root, 'node-v1-headers.tar.gz')
      await tar.create({ file: archive, gzip: true, portable: true, cwd: root }, ['node-v1'])
      const bytes = readFileSync(archive)
      const pieces = []
      for (let offset = 0; offset < bytes.length; offset += 5)
        pieces.push(bytes.subarray(offset, offset + 5))
      expect(pieces.length).toBeGreaterThan(1)
      const dest = join(root, 'out')
      mkdirSync(dest)
      let checksum = ''
      const warnings = []
      await extractHashedDownload(
        Readable.from(pieces),
        new ShaSum((_, sum) => {
          checksum = sum
        }),
        tar,
        {
          strip: 1,
          cwd: dest,
          filter: (entryPath) => entryPath.endsWith('.h') || entryPath.endsWith('.gypi'),
          onwarn: (code) => warnings.push(code)
        }
      )
      expect(checksum).toBe(createHash('sha256').update(bytes).digest('hex'))
      expect(warnings).toEqual([])
      expect(readFileSync(join(dest, 'include', 'node.h'), 'utf8')).toBe('int y;\n')
      expect(() => readFileSync(join(dest, 'skip.txt'))).toThrow(/ENOENT/)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('requires the patched node-gyp install.js', () => {
    expect(() => patchNodeGypTar(true)).not.toThrow()
    const installed = readFileSync(require.resolve('node-gyp/lib/install.js'), 'utf8')
    expect(patchedInstallSource(installed)).toBe(installed)
    expect(() => patchedInstallSource(`${installed}\n`)).toThrow('Unexpected')
    const fromInstall = createRequire(require.resolve('node-gyp/lib/install.js'))
    expect(fromInstall.resolve('../../../scripts/node-gyp-tar-extract.mjs')).toBe(
      require.resolve('./node-gyp-tar-extract.mjs')
    )
  })
})
