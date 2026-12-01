import { createHash } from 'node:crypto'
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const originalHash = 'f0a0017fec48692a8eb8922b6eaff8d12f4a4eb1af4e42f23efa3e8797dff2c3'
const patchedHash = '968817967b968d69ced42afbf041a8d11bbe7ecd7e7855769291bbad5d83a4ad'
const digest = (source) => createHash('sha256').update(source).digest('hex')

// tar 8 extract() returns a promise and reads `input` or `file`. node-gyp 12.4.0
// pipes the header download into the value extract() used to return.
const streamImport = "const { Transform, promises: { pipeline } } = require('stream')"
const streamImportPatched =
  "const { PassThrough, Transform, promises: { pipeline } } = require('stream')"
const pipedExtract = `            await pipeline(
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
const inputExtract = `            const headerDownload = new PassThrough()
            await Promise.all([
              pipeline(
                res.body,
                // content checksum
                new ShaSum((_, checksum) => {
                  const filename = path.basename(release.tarballUrl).trim()
                  contentShasums[filename] = checksum
                  log.verbose('content checksum', filename, checksum)
                }),
                headerDownload
              ),
              tar.extract({
                input: headerDownload,
                strip: 1,
                cwd: tarExtractDir,
                filter: isValid,
                onwarn
              })
            ])`

export function patchedSource(source) {
  if (digest(source) === patchedHash) return source
  if (digest(source) !== originalHash) {
    throw new Error('Unexpected node-gyp install source; review required')
  }
  const patched = source
    .replace(streamImport, streamImportPatched)
    .replace(pipedExtract, inputExtract)
  if (patched === source || digest(patched) !== patchedHash) {
    throw new Error('node-gyp tar patch output mismatch')
  }
  return patched
}

export function patchNodeGypTar(checkOnly = false) {
  const target = require.resolve('node-gyp/lib/install.js')
  const manifest = require('node-gyp/package.json')
  const tarManifest = require('tar/package.json')
  const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'))
  const copies = Object.entries(lock.packages).filter(([packagePath]) =>
    packagePath.endsWith('node_modules/node-gyp')
  )
  const tarCopies = Object.entries(lock.packages).filter(([packagePath]) =>
    packagePath.endsWith('node_modules/tar')
  )
  if (
    manifest.version !== '12.4.0' ||
    copies.length !== 1 ||
    copies[0][0] !== 'node_modules/node-gyp' ||
    copies[0][1].version !== '12.4.0' ||
    copies[0][1].dev !== true ||
    tarManifest.version !== '8.0.4' ||
    tarCopies.length !== 1 ||
    tarCopies[0][0] !== 'node_modules/tar' ||
    tarCopies[0][1].version !== '8.0.4' ||
    tarCopies[0][1].dev !== true
  ) {
    throw new Error('Unexpected node-gyp or tar graph; review required')
  }
  const source = readFileSync(target, 'utf8')
  if (checkOnly) {
    if (digest(source) !== patchedHash) {
      throw new Error('node-gyp tar patch missing; run npm ci')
    }
    return
  }
  const patched = patchedSource(source)
  if (patched !== source) writeFileSync(target, patched)
}

if (
  process.argv[1] &&
  realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])
) {
  patchNodeGypTar(process.argv.includes('--check'))
}
