#!/usr/bin/env node
/**
 * Write an electron-builder config that publishes exactly one channel.
 *
 * electron-builder.yml lists latest, beta, and dev. Publishing that array
 * would upload every channel file for one build, so a dev release could
 * offer itself to beta. This script copies the matching target (rc is the
 * latest target with its channel renamed) into a temp config whose publish
 * field is that single object.
 *
 * Usage: node scripts/select-publish-target.mjs <latest|beta|dev|rc> <dest.yml>
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { load, dump } from 'js-yaml'

export function selectPublishTarget(config, channel) {
  const source = channel === 'rc' ? 'latest' : channel
  const target = config.publish.find((entry) => entry.channel === source)
  if (target === undefined) throw new Error(`electron-builder.yml has no ${channel} channel`)
  return { ...target, channel }
}

export function configForChannel(config, channel) {
  return { ...config, publish: selectPublishTarget(config, channel) }
}

function main() {
  const [channel, dest] = process.argv.slice(2)
  if (!channel || !dest) {
    throw new Error('Usage: select-publish-target.mjs <latest|beta|dev|rc> <dest.yml>')
  }
  const config = load(readFileSync('electron-builder.yml', 'utf8'))
  writeFileSync(dest, dump(configForChannel(config, channel)))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main()
  } catch (error) {
    console.error(`::error::${error.message}`)
    process.exit(1)
  }
}
