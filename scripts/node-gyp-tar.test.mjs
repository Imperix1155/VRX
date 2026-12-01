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
import { join } from 'node:path'
import { PassThrough, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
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

  it('extracts a filtered header archive from a download stream', async () => {
    const root = mkdtempSync(join(tmpdir(), 'vrx-node-gyp-tar-'))
    try {
      const source = join(root, 'src', 'node-v1')
      const archive = join(root, 'headers.tar.gz')
      const output = join(root, 'out')
      mkdirSync(join(source, 'include'), { recursive: true })
      writeFileSync(join(source, 'include', 'node.h'), 'int x;\n')
      writeFileSync(join(source, 'README.md'), 'skip\n')
      await tar.create({ file: archive, gzip: true, cwd: join(root, 'src'), portable: true }, [
        'node-v1'
      ])
      mkdirSync(output)
      const download = new PassThrough()
      let checksum = ''
      class ShaSum extends Transform {
        constructor() {
          super()
          this.digest = createHash('sha256')
        }
        _transform(chunk, _encoding, callback) {
          this.digest.update(chunk)
          callback(null, chunk)
        }
        _flush(callback) {
          checksum = this.digest.digest('hex')
          callback()
        }
      }
      await Promise.all([
        pipeline(createReadStream(archive), new ShaSum(), download),
        tar.extract({
          input: download,
          strip: 1,
          cwd: output,
          filter: (file) => file.endsWith('.h'),
          onwarn: () => {}
        })
      ])
      expect(readFileSync(join(output, 'include', 'node.h'), 'utf8')).toBe('int x;\n')
      expect(() => readFileSync(join(output, 'README.md'))).toThrow()
      expect(checksum).toMatch(/^[a-f0-9]{64}$/)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
