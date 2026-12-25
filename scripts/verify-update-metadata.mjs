#!/usr/bin/env node
/**
 * Checks what a release tells installed copies of VRX before it can become
 * public: the update manifest names this version and exactly these installers,
 * with their real size and SHA-512, the first one on top; and the updater
 * settings packed into an installer point at this repository.
 *
 * Usage: node scripts/verify-update-metadata.mjs <manifest> <installer>... [<app-update.yml>...]
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { pathToFileURL } from 'node:url'
import { load } from 'js-yaml'

/** A file of the repository. YAML reads JSON too. */
const read = (file) => load(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'))

function manifestEntry(installer) {
  const bytes = readFileSync(installer)
  const sha512 = createHash('sha512').update(bytes).digest('base64')
  return { url: basename(installer), sha512, size: bytes.length }
}

export function verifyUpdateMetadata(manifestPath, ...paths) {
  const { name, version } = read('package.json')
  const files = paths.filter((path) => !path.endsWith('.yml')).map(manifestEntry)
  const manifest = load(readFileSync(manifestPath, 'utf8'))
  // The AppImage's `blockMapSize` is left out: when it is wrong, the updater
  // downloads the whole file instead of the changed parts.
  assert.deepEqual(
    {
      version: manifest.version,
      files: manifest.files.map(({ url, sha512, size }) => ({ url, sha512, size })),
      path: manifest.path,
      sha512: manifest.sha512
    },
    { version, files, path: files[0].url, sha512: files[0].sha512 }
  )

  const { provider, owner, repo, releaseType } = read('electron-builder.yml').publish[0]
  const expected = { provider, owner, repo, releaseType, updaterCacheDirName: `${name}-updater` }
  for (const path of paths.filter((path) => path.endsWith('.yml'))) {
    const settings = load(readFileSync(path, 'utf8'))
    for (const [key, value] of Object.entries(expected)) {
      assert.equal(settings[key], value, `${path}: ${key} must be ${value}`)
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  verifyUpdateMetadata(...process.argv.slice(2))
}
