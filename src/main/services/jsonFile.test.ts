import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { JsonFile } from './jsonFile'
import { MemoryJson } from './__testutils__/memoryJson'

const schema = z.object({ storeFormatVersion: z.literal(2), names: z.array(z.string().max(5)) })
type Names = z.infer<typeof schema>
const empty: Names = { storeFormatVersion: 2, names: [] }
const saved: Names = { storeFormatVersion: 2, names: ['Ada'] }
const next: Names = { storeFormatVersion: 2, names: ['Ada', 'Bo'] }

function open(storage: MemoryJson): { file: JsonFile<Names>; log: ReturnType<typeof vi.fn> } {
  const log = vi.fn()
  return { file: new JsonFile(storage, schema, empty, log), log }
}

function failure(code: string): Error {
  return Object.assign(new Error(`${code}: '/srv/vrx-data/fixture.json'`), { code })
}

describe('JsonFile', () => {
  it('starts empty without a file, and keeps what it wrote', () => {
    const storage = new MemoryJson()
    const { file } = open(storage)
    expect(file.read()).toEqual(empty)
    expect(storage.writes).toBe(0)

    file.write(next)
    expect(file.read()).toEqual(next)
    expect(open(storage).file.read()).toEqual(next)
  })

  it('writes nothing that breaks the schema', () => {
    const storage = new MemoryJson(saved)
    const { file } = open(storage)
    expect(() => file.write({ storeFormatVersion: 2, names: ['too long'] })).toThrow()
    expect(file.read()).toEqual(saved)
    expect(storage.writes).toBe(0)
  })

  it('keeps the old content when a save fails, and logs the code only', () => {
    const storage = new MemoryJson(saved)
    const { file, log } = open(storage)
    storage.writeError = failure('ENOSPC')
    expect(() => file.write(next)).toThrow('ENOSPC')
    expect(file.read()).toEqual(saved)
    expect(log.mock.calls).toEqual([['fixture: could not save the file', 'ENOSPC']])

    storage.writeError = null
    file.write(next)
    expect(storage.value).toEqual(next)
  })

  it.each([
    ['{"storeFormatVersion":2,"names":["A'],
    [{ storeFormatVersion: 2, names: 'Ada' }],
    [['Ada']]
  ])('moves a damaged file aside and starts fresh (%j)', (damaged) => {
    const storage = new MemoryJson(damaged)
    const { file, log } = open(storage)
    expect(file.read()).toEqual(empty)
    expect(storage.aside).toEqual([damaged])
    expect(log).toHaveBeenCalledWith(
      'fixture: damaged file kept as fixture.corrupt-*.json; starting fresh'
    )
    file.write(next)
    expect(storage.value).toEqual(next)
  })

  it.each([[{ storeFormatVersion: 3, names: {} }], ['{"storeFormatVersion": 3,"names":["A']])(
    'never touches a file from a newer version (%j)',
    (newer) => {
      const storage = new MemoryJson(newer)
      const { file } = open(storage)
      expect(() => file.read()).toThrow('newer version')
      expect(() => file.write(next)).toThrow('newer version')
      expect(storage.value).toEqual(newer)
      expect(storage.aside).toEqual([])
    }
  )

  it('keeps a file it cannot read, and reads it once it can', () => {
    const storage = new MemoryJson(saved)
    storage.readError = failure('EACCES')
    const { file, log } = open(storage)
    expect(() => file.read()).toThrow('EACCES')
    expect(() => file.write(next)).toThrow('EACCES')
    expect(storage.value).toEqual(saved)
    expect(log.mock.calls).toEqual([['fixture: could not read the file; keeping it', 'EACCES']])

    storage.readError = null
    expect(file.read()).toEqual(saved)
  })

  it('writes nothing over a damaged file it could not move', () => {
    const storage = new MemoryJson('not json')
    const { file, log } = open(storage)
    vi.spyOn(storage, 'setAside').mockImplementation(() => {
      throw failure('EBUSY')
    })
    expect(() => file.write(next)).toThrow('EBUSY')
    expect(storage.value).toBe('not json')
    expect(log).toHaveBeenCalledWith('fixture: could not read the file; keeping it', 'EBUSY')
  })
})
