import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { METADATA_CACHE_MAX, type MetadataSnapshotEntry } from './adapters/MetadataResolver'
import type { GroupMeta } from './adapters/vrchat/GroupResolver'
import type { WorldMeta } from './adapters/vrchat/WorldResolver'
import { VrcMetadataStore } from './vrcMetadataStore'

const world = (id: string, expiresAt = 1_000): MetadataSnapshotEntry<WorldMeta> => ({
  id,
  meta: {
    name: `World ${id}`,
    thumbnailUrl: 'https://api.vrchat.cloud/api/1/image/file_x/1/256'
  },
  expiresAt
})
const group = (id: string): MetadataSnapshotEntry<GroupMeta> => ({
  id,
  meta: { name: `Group ${id}`, iconUrl: null },
  expiresAt: 1_000
})

let directory: string
const store = (): VrcMetadataStore => new VrcMetadataStore({ directory })

beforeEach(async () => {
  directory = join(await mkdtemp(join(tmpdir(), 'vrx-metadata-')), 'vrchat-metadata')
})
afterEach(async () => {
  await rm(join(directory, '..'), { recursive: true, force: true })
})

describe('VrcMetadataStore', () => {
  it('round-trips one account and keeps accounts apart', async () => {
    const known = { worlds: [world('wrld_1'), world('wrld_2', 2_000)], groups: [group('grp_1')] }
    await store().save('usr_a', known)
    expect(store().load('usr_a')).toEqual(known)
    expect(store().load('usr_b')).toBeNull()
  })

  it("rejects one account's file renamed to another account", async () => {
    await store().save('usr_a', { worlds: [world('wrld_1')], groups: [] })
    const a = join(directory, `${VrcMetadataStore.accountKey('usr_a')}.json`)
    const b = join(directory, `${VrcMetadataStore.accountKey('usr_b')}.json`)
    await writeFile(b, await readFile(a))
    expect(store().load('usr_b')).toBeNull()
  })

  /** Writes this file for `usr_a` by hand. */
  const put = async (file: object): Promise<void> => {
    await store().save('usr_a', { worlds: [], groups: [] })
    const account = VrcMetadataStore.accountKey('usr_a')
    const body = JSON.stringify({ version: 1, account, worlds: [], groups: [], ...file })
    await writeFile(join(directory, `${account}.json`), body)
  }

  it('drops malformed records but keeps the rest', async () => {
    const { meta } = world('wrld_x')
    await put({
      worlds: [
        world('wrld_ok'),
        { ...world('wrld_bad'), meta: { ...meta, name: 42 } },
        { ...world('wrld_http'), meta: { ...meta, thumbnailUrl: 'http://x' } },
        { ...world('wrld_when'), expiresAt: 'soon' }
      ],
      groups: [group('grp_ok'), 'nonsense']
    })
    expect(store().load('usr_a')).toEqual({ worlds: [world('wrld_ok')], groups: [group('grp_ok')] })
  })

  it('takes in no more than the caches hold', async () => {
    const worlds = Array.from({ length: METADATA_CACHE_MAX }, (_, at) => world(`wrld_${at}`))
    await put({ worlds })
    expect(store().load('usr_a')?.worlds).toHaveLength(METADATA_CACHE_MAX)
    await put({ worlds: [...worlds, world('wrld_more')] })
    expect(store().load('usr_a')).toBeNull()
  })

  it('ignores an unreadable, malformed or wrong-version file', async () => {
    const path = join(directory, `${VrcMetadataStore.accountKey('usr_a')}.json`)
    await store().save('usr_a', { worlds: [], groups: [] })
    for (const body of ['{', JSON.stringify({ version: 2 }), JSON.stringify([])]) {
      await writeFile(path, body)
      expect(store().load('usr_a')).toBeNull()
    }
  })

  it('clearAll deletes every account and fences a save already queued', async () => {
    const disk = store()
    await disk.save('usr_a', { worlds: [world('wrld_1')], groups: [] })
    await writeFile(join(directory, 'unrelated.txt'), 'x')
    const late = disk.save('usr_b', { worlds: [world('wrld_2')], groups: [] })
    disk.clearAll()
    await late
    expect(store().load('usr_a')).toBeNull()
    expect(store().load('usr_b')).toBeNull()
    expect(await readdir(directory)).toEqual(['unrelated.txt'])
  })

  it('treats a missing directory as nothing stored', () => {
    expect(store().load('usr_a')).toBeNull()
    expect(() => store().clearAll()).not.toThrow()
  })
})
