import { safeStorage } from 'electron'
import { isRecord } from '@shared/isRecord'
import type { Platform } from '@shared/types'
import type { CredentialStore } from './adapters/AccountAdapter'
import type { JsonFileStorage } from './jsonFile'
import {
  LOCAL_CREDENTIAL_PREFIX,
  encryptLocalCredential,
  decryptLocalCredential
} from './localCredentialEncryption'

/** What older versions left in a slot after a sign-out or a failed save. */
const EMPTY_SLOT_MARKERS: readonly string[] = [
  '!vrx-credential-invalidated-v1!',
  '!vrx-credential-signed-out-v1!'
]

function requireEncryption(): void {
  if (
    !safeStorage.isEncryptionAvailable() ||
    (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')
  ) {
    throw new Error('Credential encryption is unavailable')
  }
}

function encrypt(slot: string, session: string): string {
  try {
    requireEncryption()
    return safeStorage.encryptString(session).toString('base64')
  } catch {
    // The approved local fallback, only for when the operating system's fails.
    return encryptLocalCredential(slot, session)
  }
}

function decrypt(slot: string, saved: string): string {
  if (saved.startsWith(LOCAL_CREDENTIAL_PREFIX)) return decryptLocalCredential(slot, saved)
  // What the operating system protects stays that way: failing to unlock it
  // never creates a local key or reads the bytes as something else.
  requireEncryption()
  return safeStorage.decryptString(Buffer.from(saved, 'base64'))
}

/** A platform's one saved session in `credentials.json`, encrypted. Nothing else keeps a secret. */
export function credentialStore(file: JsonFileStorage, platform: Platform): CredentialStore {
  const slot = `${platform}:primary`
  // A damaged file restores nothing, and the next write replaces it.
  const slots = (): Record<string, unknown> => {
    const saved = file.read()
    return isRecord(saved) ? saved : {}
  }
  // Without a value the slot goes: JSON has no `undefined`.
  const write = (value?: string): void => file.write({ ...slots(), [slot]: value })
  return {
    load: () => {
      const saved = slots()[slot]
      if (typeof saved !== 'string' || EMPTY_SLOT_MARKERS.includes(saved)) return undefined
      return decrypt(slot, saved)
    },
    save: (session) => {
      // The old session goes first, so no step that fails below can bring it back.
      write()
      write(encrypt(slot, session))
    },
    delete: () => write()
  }
}
