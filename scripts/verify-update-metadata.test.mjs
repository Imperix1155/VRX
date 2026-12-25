import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dump } from 'js-yaml'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { verifyUpdateMetadata } from './verify-update-metadata.mjs'

const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const SETUP = `vrx-${version}-setup.exe`
const APP_IMAGE = `vrx-${version}-x86_64.AppImage`
const DEB = `vrx_${version}_amd64.deb`
const SETTINGS = {
  owner: 'Imperix1155',
  repo: 'VRX',
  provider: 'github',
  releaseType: 'draft',
  channel: 'latest',
  updaterCacheDirName: 'vrx-updater'
}

let folder
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'vrx-update-metadata-'))
})
afterEach(() => rmSync(folder, { recursive: true }))

function write(name, content) {
  writeFileSync(join(folder, name), content)
  return join(folder, name)
}

/** The manifest electron-builder writes for installers holding their own name. */
function manifestFor(...names) {
  const files = names.map((name) => ({
    url: name,
    sha512: createHash('sha512').update(name).digest('base64'),
    size: name.length
  }))
  return { version, files, path: files[0].url, sha512: files[0].sha512, releaseDate: '2026-01-01' }
}

const verify = (manifest, installers, ...settings) =>
  verifyUpdateMetadata(
    write('latest.yml', dump(manifest)),
    ...installers.map((name) => write(name, name)),
    ...settings.map((each, index) => write(`app-update-${index}.yml`, dump(each)))
  )

describe('verifyUpdateMetadata', () => {
  it('accepts a manifest naming this version and the exact installers', () => {
    expect(() => verify(manifestFor(SETUP), [SETUP])).not.toThrow()
    const linux = manifestFor(APP_IMAGE, DEB)
    linux.files[0].blockMapSize = 136_898
    expect(() => verify(linux, [APP_IMAGE, DEB], SETTINGS, SETTINGS)).not.toThrow()
  })

  it.each([
    ['another version', (manifest) => (manifest.version = '0.0.1')],
    ['another installer', (manifest) => (manifest.files[0].url += '.corrupt')],
    ['a wrong size', (manifest) => (manifest.files[1].size += 1)],
    ['a wrong digest', (manifest) => (manifest.files[1].sha512 = 'wrong')],
    ['another installer on top', (manifest) => (manifest.path = DEB)],
    ['a wrong digest on top', (manifest) => (manifest.sha512 = 'wrong')],
    ['a missing installer', (manifest) => manifest.files.pop()],
    ['an installer nobody checked', (manifest) => manifest.files.unshift({ url: 'stale.AppImage' })]
  ])('rejects %s', (_label, change) => {
    const manifest = manifestFor(APP_IMAGE, DEB)
    change(manifest)
    expect(() => verify(manifest, [APP_IMAGE, DEB], SETTINGS)).toThrow()
  })

  it.each([
    ['another repository', { ...SETTINGS, owner: 'someone-else' }],
    ['another cache folder', { ...SETTINGS, updaterCacheDirName: '../../Documents' }],
    ['no updater settings', {}]
  ])('rejects %s in a packed installer', (_label, settings) => {
    const manifest = manifestFor(APP_IMAGE, DEB)
    expect(() => verify(manifest, [APP_IMAGE, DEB], SETTINGS, settings)).toThrow('must be')
  })
})
