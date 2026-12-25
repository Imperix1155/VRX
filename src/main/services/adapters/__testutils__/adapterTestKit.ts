/**
 * Shared adapter-test fixtures (2026-07 audit W6) — kills the noopSleep /
 * json-Response / adapter-stub copies that had drifted across the adapter and
 * IPC test files. TEST-ONLY: imported exclusively from *.test.ts files; never
 * ship this from production code.
 */
import { vi } from 'vitest'
import type { Platform } from '@shared/types'
import type { CredentialStore } from '../AccountAdapter'
import { ApiAdmissionController } from '../ApiAdmissionController'
import type { IPlatformAdapter } from '../IPlatformAdapter'

/** Instant sleep — skips the rate-limiter's real timers in unit tests. */
export const noopSleep = (): Promise<void> => Promise.resolve()

/** Paired virtual clock/sleep for tests that do not exercise real-time pacing. */
export function instantAdmission(
  sleepFn: (ms: number) => Promise<void> = noopSleep
): ApiAdmissionController {
  let time = Date.now()
  return new ApiAdmissionController({
    now: () => Math.max(Date.now(), time),
    sleep: async (ms, signal) => {
      const until = Math.max(Date.now(), time) + ms
      await sleepFn(ms)
      if (!signal.aborted) time = Math.max(time, until)
    }
  })
}

/** A credential store in memory that tells what it holds and what it was asked. */
export interface FakeStore<T> extends CredentialStore {
  held: () => T | undefined
  /** Every session it was asked to keep, a refused one included. */
  saved: T[]
  deleted: number
  failNextSave: () => void
}

/** The adapter's session is text; `T` is what a test wants to read of it. */
export function fakeCredentialStore<T>(
  initial: T | undefined,
  toText: (session: T) => string,
  fromText: (text: string) => T
): FakeStore<T> {
  let text = initial === undefined ? undefined : toText(initial)
  let refuseNext = false
  const store: FakeStore<T> = {
    held: () => (text === undefined ? undefined : fromText(text)),
    saved: [],
    deleted: 0,
    failNextSave: () => {
      refuseNext = true
    },
    load: () => text,
    save: (session) => {
      store.saved.push(fromText(session))
      if (refuseNext) {
        refuseNext = false
        throw new Error('credential write failed')
      }
      text = session
    },
    delete: () => {
      text = undefined
      store.deleted++
    }
  }
  return store
}

/**
 * A full `IPlatformAdapter` of `vi.fn()`s with benign defaults — for tests that
 * exercise code AROUND an adapter (IPC handlers, registries) rather than the
 * adapter itself. Override the members under test.
 */
export function stubPlatformAdapter(overrides: Partial<IPlatformAdapter> = {}): IPlatformAdapter {
  return {
    platform: 'vrchat',
    captureLease: vi.fn(() => null),
    getAuthStatus: vi.fn().mockResolvedValue({
      platform: 'vrchat',
      state: 'unauthenticated',
      accountId: null,
      displayName: null
    }),
    login: vi.fn().mockResolvedValue({ ok: true }),
    verify2fa: vi.fn().mockResolvedValue({ ok: true }),
    clearSession: vi.fn(),
    getFriends: vi.fn().mockResolvedValue({ friends: [], completeness: 'complete' }),
    buildJoinUrl: vi.fn().mockReturnValue(null),
    selfInvite: vi.fn().mockResolvedValue(undefined),
    subscribe: vi.fn().mockReturnValue(() => {}),
    ...overrides
  }
}

/** Both platforms' stand-ins, or the test's own for one of them. */
export function stubPlatformAdapters(
  own: Partial<Record<Platform, IPlatformAdapter>> = {}
): Record<Platform, IPlatformAdapter> {
  return {
    vrchat: stubPlatformAdapter(),
    chilloutvr: stubPlatformAdapter({ platform: 'chilloutvr' }),
    ...own
  }
}
