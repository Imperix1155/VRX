/** Each platform's one saved session: only ever encrypted, and never a wrong one restored. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PLATFORMS } from '@shared/types'
import { MemoryJson } from './__testutils__/memoryJson'
import { credentialStore } from './credentials'

const os = vi.hoisted(() => ({
  isEncryptionAvailable: vi.fn(() => true),
  getSelectedStorageBackend: vi.fn(() => 'gnome_libsecret'),
  encryptString: vi.fn((session: string) => Buffer.from(`os:${session}`)),
  decryptString: vi.fn((saved: Buffer) => saved.toString().replace('os:', ''))
}))
vi.mock('electron', () => ({ safeStorage: os }))

const local = vi.hoisted(() => ({
  LOCAL_CREDENTIAL_PREFIX: '!vrx-local-v1!',
  encryptLocalCredential: vi.fn(
    (slot: string, session: string) => `!vrx-local-v1!${btoa(`${slot}/${session}`)}`
  ),
  decryptLocalCredential: vi.fn((slot: string, saved: string) =>
    atob(saved.replace('!vrx-local-v1!', '')).replace(`${slot}/`, '')
  )
}))
vi.mock('./localCredentialEncryption', () => local)

/** What the operating system's encryption leaves in a slot. */
const byOs = (session: string): string => Buffer.from(`os:${session}`).toString('base64')
const failure = (message: string) => (): never => {
  throw new Error(message)
}

const originalPlatform = process.platform
const runOn = (platform: string): unknown =>
  Object.defineProperty(process, 'platform', { value: platform })

let file: MemoryJson
beforeEach(() => {
  runOn('win32')
  file = new MemoryJson()
})
afterEach(() => {
  runOn(originalPlatform)
  os.isEncryptionAvailable.mockReturnValue(true)
  os.getSelectedStorageBackend.mockReturnValue('gnome_libsecret')
  vi.clearAllMocks()
})

/** The `n`th write from now fails. */
function failWrite(n: number): void {
  const write = file.write.bind(file)
  const spy = vi.spyOn(file, 'write')
  for (let i = 1; i < n; i++) spy.mockImplementationOnce(write)
  spy.mockImplementationOnce(failure('disk full'))
}

describe('a saved session', () => {
  it.each(PLATFORMS)('is kept encrypted for %s and read back', (platform) => {
    const store = credentialStore(file, platform)
    expect(store.load()).toBeUndefined()
    store.save('secret-session')
    expect(file.value).toEqual({ [`${platform}:primary`]: byOs('secret-session') })
    expect(credentialStore(file, platform).load()).toBe('secret-session')
  })

  it('leaves the other platform alone', () => {
    const vrchat = credentialStore(file, 'vrchat')
    const chilloutvr = credentialStore(file, 'chilloutvr')
    vrchat.save('one')
    chilloutvr.save('two')
    vrchat.delete()
    expect(file.value).toEqual({ 'chilloutvr:primary': byOs('two') })
    expect([vrchat.load(), chilloutvr.load()]).toEqual([undefined, 'two'])
  })

  it('never comes back when the one replacing it cannot be saved', () => {
    const store = credentialStore(file, 'vrchat')
    store.save('account-a')
    failWrite(2)
    expect(() => store.save('account-b')).toThrow('disk full')
    expect(store.load()).toBeUndefined()
    // Only a failed encryption asks for the local one.
    expect(local.encryptLocalCredential).not.toHaveBeenCalled()

    store.save('account-a')
    os.encryptString.mockImplementationOnce(failure('no key'))
    local.encryptLocalCredential.mockImplementationOnce(failure('no local key'))
    expect(() => store.save('account-b')).toThrow('no local key')
    expect(store.load()).toBeUndefined()
  })

  it('is still there after a sign-out that could not be written, which says so', () => {
    const store = credentialStore(file, 'vrchat')
    store.save('secret-session')
    failWrite(1)
    expect(() => store.delete()).toThrow('disk full')
    expect(store.load()).toBe('secret-session')
  })

  it('can go without any encryption', () => {
    const store = credentialStore(file, 'vrchat')
    store.save('secret-session')
    os.isEncryptionAvailable.mockReturnValue(false)
    store.delete()
    expect(file.value).toEqual({})
  })
})

describe('a file VRX did not leave this way', () => {
  it.each([
    ['cut-short text', '{"vrchat:primary": "abc'],
    ['a slot that is no text', { 'vrchat:primary': 42 }],
    [
      "an older version's mark for a failed save",
      { 'vrchat:primary': '!vrx-credential-invalidated-v1!' }
    ],
    [
      "an older version's mark for a sign-out",
      { 'vrchat:primary': '!vrx-credential-signed-out-v1!' }
    ]
  ])('restores nothing from %s, and takes the next session', (_label, value) => {
    file.value = value
    const store = credentialStore(file, 'vrchat')
    expect(store.load()).toBeUndefined()
    expect(os.decryptString).not.toHaveBeenCalled()
    store.save('secret-session')
    expect(file.value).toEqual({ 'vrchat:primary': byOs('secret-session') })
  })

  it('stays as it is while it cannot be read', () => {
    file.readError = new Error('EBUSY')
    const store = credentialStore(file, 'vrchat')
    expect(() => store.load()).toThrow('EBUSY')
    expect(() => store.save('secret-session')).toThrow('EBUSY')
    expect(file.writes).toBe(0)
  })
})

describe('without encryption by the operating system', () => {
  it.each([
    ['on Windows', () => os.isEncryptionAvailable.mockReturnValue(false)],
    [
      'on Linux, whose basic_text encrypts nothing',
      () => {
        runOn('linux')
        os.getSelectedStorageBackend.mockReturnValue('basic_text')
      }
    ]
  ])('keeps the session with the local one %s', (_label, without) => {
    without()
    const store = credentialStore(file, 'vrchat')
    store.save('secret-session')
    expect(os.encryptString).not.toHaveBeenCalled()
    expect(JSON.stringify(file.value)).toContain('!vrx-local-v1!')
    expect(JSON.stringify(file.value)).not.toContain('secret-session')
    expect(store.load()).toBe('secret-session')
  })

  it('does so too when it fails only once it is used', () => {
    os.encryptString.mockImplementationOnce(failure('native failure'))
    const store = credentialStore(file, 'vrchat')
    store.save('secret-session')
    expect(JSON.stringify(file.value)).toContain('!vrx-local-v1!')
    expect(store.load()).toBe('secret-session')
  })

  it("moves the session to the operating system's at the next save it can", () => {
    const store = credentialStore(file, 'vrchat')
    os.isEncryptionAvailable.mockReturnValue(false)
    store.save('secret-session')
    os.isEncryptionAvailable.mockReturnValue(true)
    expect(store.load()).toBe('secret-session')
    store.save('secret-session')
    expect(file.value).toEqual({ 'vrchat:primary': byOs('secret-session') })
  })

  it.each([
    ['is gone', () => os.isEncryptionAvailable.mockReturnValue(false), 'unavailable'],
    [
      'became basic_text',
      () => {
        runOn('linux')
        os.getSelectedStorageBackend.mockReturnValue('basic_text')
      },
      'unavailable'
    ],
    ['is locked', () => os.decryptString.mockImplementationOnce(failure('locked')), 'locked']
  ])('never reads what it protected in another way once it %s', (_label, lose, message) => {
    const store = credentialStore(file, 'vrchat')
    store.save('secret-session')
    lose()
    expect(() => store.load()).toThrow(message)
    expect(local.decryptLocalCredential).not.toHaveBeenCalled()
    expect(file.value).toEqual({ 'vrchat:primary': byOs('secret-session') })
  })
})

it('asks for the storage backend on Linux only, where there is one', () => {
  credentialStore(file, 'vrchat').save('secret-session')
  expect(os.getSelectedStorageBackend).not.toHaveBeenCalled()
  runOn('linux')
  credentialStore(file, 'vrchat').save('secret-session')
  expect(os.getSelectedStorageBackend).toHaveBeenCalled()
  expect(file.value).toEqual({ 'vrchat:primary': byOs('secret-session') })
})
