import { createHash } from 'node:crypto'
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const originalHash = 'f0a0017fec48692a8eb8922b6eaff8d12f4a4eb1af4e42f23efa3e8797dff2c3'
const patchedHash = '4a3f2519f242d93f25e3f840cabd83de4228da85acdb87447c3f00cf6d8144d1'
const digest = (source) => createHash('sha256').update(source).digest('hex')

const streamExtract = `            await pipeline(
              res.body,
              // content checksum
              new ShaSum((_, checksum) => {
                const filename = path.basename(release.tarballUrl).trim()
                contentShasums[filename] = checksum
                log.verbose('content checksum', filename, checksum)
              }),
              tar.extract({
                strip: 1,
                cwd: tarExtractDir,
                filter: isValid,
                onwarn
              })
            )`

const inputExtract = `            // tar 8 extract() reads file or input. It does not return a stream.
            const { extractHashedDownload } = await import(
              '../../../scripts/node-gyp-tar-extract.mjs'
            )
            await extractHashedDownload(
              res.body,
              new ShaSum((_, checksum) => {
                const filename = path.basename(release.tarballUrl).trim()
                contentShasums[filename] = checksum
                log.verbose('content checksum', filename, checksum)
              }),
              tar,
              {
                strip: 1,
                cwd: tarExtractDir,
                filter: isValid,
                onwarn
              }
            )`

export function patchedInstallSource(source) {
  if (digest(source) === patchedHash) return source
  if (digest(source) !== originalHash) {
    throw new Error('Unexpected node-gyp install.js source; review required')
  }
  if (!source.includes(streamExtract)) {
    throw new Error('node-gyp install.js is missing the tar stream extract')
  }
  const patched = source.replace(streamExtract, inputExtract)
  if (digest(patched) !== patchedHash) throw new Error('node-gyp tar patch output mismatch')
  return patched
}

export function patchNodeGypTar(checkOnly = false) {
  const target = require.resolve('node-gyp/lib/install.js')
  const manifest = require('node-gyp/package.json')
  const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'))
  const copies = Object.entries(lock.packages).filter(([path]) =>
    path.endsWith('node_modules/node-gyp')
  )
  if (
    manifest.version !== '12.4.0' ||
    copies.length !== 1 ||
    copies[0][0] !== 'node_modules/node-gyp' ||
    copies[0][1].version !== '12.4.0' ||
    copies[0][1].dev !== true
  ) {
    throw new Error('Unexpected node-gyp graph; review required')
  }
  const source = readFileSync(target, 'utf8')
  if (checkOnly) {
    if (digest(source) !== patchedHash) {
      throw new Error('node-gyp tar patch missing; run npm ci')
    }
    return
  }
  const patched = patchedInstallSource(source)
  if (patched !== source) writeFileSync(target, patched)
}

if (
  process.argv[1] &&
  realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])
) {
  patchNodeGypTar(process.argv.includes('--check'))
}
