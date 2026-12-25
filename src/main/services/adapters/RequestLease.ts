import type { Platform } from '@shared/types'
import { RequestCancelledError } from './errors'

/** Main-only ownership of an operation; never carries credentials across IPC. */
export interface RequestLease {
  readonly generation: number
  readonly signal: AbortSignal
  isCurrent(): boolean
}

/** An image captures this once; the cookie is read only after dispatch admission. */
export interface AvatarRequestLease extends RequestLease {
  getCookie(): string | null
}

/**
 * What every main-only capability of an adapter (avatars, community reads,
 * favorites and the rest) shares. The service that calls it owns the lease and
 * passes it to each request, so nothing crosses an account boundary.
 */
export interface LeasedAdapter {
  readonly platform: Platform
  /** A lease on the signed-in session, or null while there is no durable one. */
  captureLease(): RequestLease | null
}

export function isLiveLease(lease: RequestLease): boolean {
  return lease.isCurrent() && !lease.signal.aborted
}

export function assertRequestLease(lease: RequestLease | undefined): void {
  if (lease && !isLiveLease(lease)) throw new RequestCancelledError()
}
