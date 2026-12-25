import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { JsonFile } from './jsonFile'
import { StoredJson } from './storedJson'

const userData = vi.hoisted(() => ({ dir: '' }))
vi.mock('electron', () => ({ app: { getPath: () => userData.dir } }))

/** The code the step that puts a new file in the old one's place fails with. */
const replacing = vi.hoisted(() => ({ fails: '' }))
vi.mock('atomically', async (original) => {
  const { writeFileSync } = await original<typeof import('atomically')>()
  return {
    writeFileSync: (...args: Parameters<typeof writeFileSync>) => {
      if (replacing.fails) throw Object.assign(new Error('refused'), { code: replacing.fails })
      writeFileSync(...args)
    }
  }
})

const schema = z.object({
  storeFormatVersion: z.literal(1),
  names: z.record(z.string(), z.string())
})
const open = (): JsonFile<z.infer<typeof schema>> =>
  new JsonFile(new StoredJson('names'), schema, { storeFormatVersion: 1, names: {} })
const path = (): string => join(userData.dir, 'names.json')

describe('StoredJson', () => {
  beforeEach(() => {
    userData.dir = mkdtempSync(join(tmpdir(), 'vrx-stored-json-'))
    replacing.fails = ''
  })
  afterEach(() => {
    rmSync(userData.dir, { recursive: true, force: true })
  })

  it('writes one private file that a later run reads back', () => {
    const file = open()
    expect(file.read().names).toEqual({})
    expect(readdirSync(userData.dir)).toEqual([])

    // A dot in a key is part of the key, never a path into the file.
    file.write({ storeFormatVersion: 1, names: { 'a.b': 'Ada' } })
    expect(JSON.parse(readFileSync(path(), 'utf8'))).toEqual({
      storeFormatVersion: 1,
      names: { 'a.b': 'Ada' }
    })
    if (process.platform !== 'win32') expect(statSync(path()).mode & 0o777).toBe(0o600)
    expect(open().read().names).toEqual({ 'a.b': 'Ada' })
  })

  it('renames a damaged file and writes a fresh one in its place', () => {
    writeFileSync(path(), '{"storeFormatVersion":1,"names":{"a":')
    const file = open()
    expect(file.read().names).toEqual({})
    file.write({ storeFormatVersion: 1, names: { b: 'Bo' } })

    const [aside] = readdirSync(userData.dir).filter((name) =>
      /^names\.corrupt-\d+\.json$/.test(name)
    )
    expect(readFileSync(join(userData.dir, aside!), 'utf8')).toBe(
      '{"storeFormatVersion":1,"names":{"a":'
    )
    expect(open().read().names).toEqual({ b: 'Bo' })
  })

  it('knows a damaged file was set aside, also by an earlier run', () => {
    expect(new StoredJson('names').wasSetAside()).toBe(false)
    writeFileSync(path(), 'damaged')
    new StoredJson('names').setAside()
    expect(new StoredJson('names').wasSetAside()).toBe(true)
    expect(new StoredJson('other').wasSetAside()).toBe(false)
  })

  it('tells no file, no JSON and a byte order mark apart', () => {
    const file = new StoredJson('names')
    expect(file.read()).toBeUndefined()
    writeFileSync(path(), 'not JSON')
    expect(file.read()).toBe('not JSON')
    writeFileSync(path(), '\uFEFF{"a":1}')
    expect(file.read()).toEqual({ a: 1 })
  })

  it('writes into the file itself only in a folder that cannot replace one', () => {
    const file = new StoredJson('names')
    file.write({ a: 1 })
    replacing.fails = 'EXDEV'
    file.write({ a: 2 })
    expect(file.read()).toEqual({ a: 2 })

    replacing.fails = 'ENOSPC'
    expect(() => file.write({ a: 3 })).toThrow('refused')
    expect(file.read()).toEqual({ a: 2 })
  })

  it('leaves the text of a newer, cut-short file alone', () => {
    const newer = '{"storeFormatVersion":2,"names":'
    writeFileSync(path(), newer)
    expect(() => open().read()).toThrow('newer version')
    expect(readFileSync(path(), 'utf8')).toBe(newer)
  })
})
