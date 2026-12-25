import { z } from 'zod'
import { API_TIMEOUT_MS } from '@shared/constants'
import type {
  AdapterEvent,
  AuthStatus,
  Credentials,
  InstanceInfo,
  JoinMode,
  LoginResult,
  Platform
} from '@shared/types'
import type { FriendRoster, IPlatformAdapter, Unsubscribe } from './IPlatformAdapter'
import {
  AuthError,
  CircuitOpenError,
  HttpStatusError,
  NetworkError,
  RateLimitError,
  RequestCancelledError
} from './errors'
import { ApiAdmissionController } from './ApiAdmissionController'
import type { RequestPriority } from './ApiAdmissionController'
import { assertRequestLease, type RequestLease } from './RequestLease'
export type { RequestPriority } from './ApiAdmissionController'

const MAX_429_RETRIES = 3
const CIRCUIT_OPEN_THRESHOLD = 3
const CIRCUIT_RESET_MS = 60_000

export interface AdapterRequestOptions {
  priority?: RequestPriority
  /**
   * Which failures count toward the circuit breaker: every failure (`true`, the
   * default), none (`false`), or only 401/403 answers (`'auth'`, for metadata
   * lookups where a missing or unreadable item is an expected answer).
   */
  recordCircuitFailure?: boolean | 'auth'
  /**
   * Send even while the breaker is open. Only the sign-in status check sets
   * it: that check runs on demand and at most once a minute, and it is what
   * tells a session the platform ended from a platform VRX has paused.
   */
  ignoreOpenCircuit?: boolean
  signal?: AbortSignal
  lease?: RequestLease
  retry?: 'bounded' | 'none'
  beforeDispatch?: () => void
}

export type RequestInitSource = RequestInit | (() => RequestInit)

/**
 * Where an adapter keeps its one session between runs. Main hands in the
 * encrypted one (`credentials.ts`), so an adapter stays free of Electron.
 */
export interface CredentialStore {
  load(): string | undefined
  save(session: string): void
  /** Throws when the session could not be removed. */
  delete(): void
}

/**
 * Abstract base class for platform adapters (VRX-17).
 *
 * Provides `protected request<T>()` with: a priority-aware dispatcher that
 * preserves the 1 req/sec + jitter wire ceiling, AbortSignal.timeout,
 * redirect:'error', 429 exponential backoff (honors Retry-After), Zod
 * validation, and a circuit breaker (opens after 3 consecutive non-429
 * failures; resets on success or after CIRCUIT_RESET_MS).
 *
 * Main injects one admission controller shared with every platform API path.
 */
export abstract class BaseAdapter implements IPlatformAdapter {
  abstract readonly platform: Platform

  private consecutiveFailures = 0
  private lastFailureAt = 0

  /**
   * Whether a 403 from `request` counts toward the circuit breaker. A 403 can
   * be a per-resource permission denial from a healthy service, so a subclass
   * that answers 403s itself (CVR confirms the session with one reauth) opts
   * out; repeated private-instance denials then cannot open the breaker and
   * block valid requests. 401s always count.
   */
  protected readonly forbiddenOpensCircuit: boolean = true

  protected constructor(protected readonly admission = new ApiAdmissionController()) {}

  /**
   * Low-level request: priority-aware rate limiting (1 req/sec + jitter),
   * AbortSignal.timeout, redirect:'error', 429 backoff/retry, and the circuit
   * breaker — returning the raw `Response` WITHOUT interpreting its status or
   * body. Non-429 statuses (200/401/500/…) come back as-is for the caller to
   * interpret; only a thrown fetch (network failure) records a circuit failure.
   *
   * Auth flows use this directly so a 401 is a clean "wrong password" result —
   * NOT an `AuthError` plus a circuit-breaker lockout after 3 wrong attempts.
   */
  protected async rawRequest(
    url: string,
    options: RequestInitSource = {},
    requestOptions: AdapterRequestOptions = {}
  ): Promise<Response> {
    const {
      recordCircuitFailure = true,
      priority = 'default',
      retry = 'bounded',
      beforeDispatch
    } = requestOptions
    assertRequestLease(requestOptions.lease)
    const signalsForCaller = [
      requestOptions.signal,
      requestOptions.lease?.signal,
      typeof options === 'function' ? undefined : options.signal
    ].filter((value): value is AbortSignal => value != null)
    const signal = signalsForCaller.length ? AbortSignal.any(signalsForCaller) : undefined
    if (signal?.aborted) throw new RequestCancelledError()
    const assertCircuitClosed = (): void => {
      if (requestOptions.ignoreOpenCircuit !== true && this.circuitOpen) {
        throw new CircuitOpenError()
      }
    }
    assertCircuitClosed()
    const rateLimitRevision = this.admission.rateLimitRevision
    for (let attempt = 0; ; attempt++) {
      do {
        await this.admission.acquire({
          priority,
          signal,
          isRetry: attempt > 0,
          rejectOnCooldown: retry === 'none'
        })
        if (signal?.aborted) throw new RequestCancelledError()
        assertRequestLease(requestOptions.lease)
        // The breaker may have opened while this request waited its turn.
        assertCircuitClosed()
        if (retry === 'none' && rateLimitRevision !== this.admission.rateLimitRevision) {
          throw new RateLimitError(this.admission.cooldownRemainingMs)
        }
        beforeDispatch?.()
        // A response can extend cooldown between permit resolution and this
        // continuation. No captured headers may leave during that new wait.
      } while (this.admission.cooldownRemainingMs > 0)
      const init = typeof options === 'function' ? options() : options
      if (init.signal?.aborted) throw new RequestCancelledError()
      const signals = [AbortSignal.timeout(API_TIMEOUT_MS)]
      if (signal) signals.push(signal)
      if (init.signal) signals.push(init.signal)
      let response: Response
      try {
        response = await fetch(url, {
          ...init,
          redirect: 'error',
          signal: AbortSignal.any(signals)
        })
      } catch (error) {
        if (signal?.aborted || init.signal?.aborted) throw new RequestCancelledError()
        if (recordCircuitFailure === true) this.recordFailure()
        throw new NetworkError('Request failed', error)
      }
      if (response.status === 429) {
        this.admission.rateLimited(response.headers.get('Retry-After'))
        await response.body?.cancel().catch(() => {})
        if (signal?.aborted) throw new RequestCancelledError()
        if (retry === 'none' || attempt >= MAX_429_RETRIES) {
          throw new RateLimitError(this.admission.cooldownRemainingMs)
        }
        continue
      }
      if (signal?.aborted) {
        await response.body?.cancel().catch(() => {})
        throw new RequestCancelledError()
      }
      assertRequestLease(requestOptions.lease)
      if (response.ok) this.admission.succeeded()
      return response
    }
  }

  /**
   * Typed request: `rawRequest` + status/JSON/Zod interpretation. A non-2xx
   * response (401/403 → `AuthError`, else `NetworkError`), an unparseable body,
   * or a schema mismatch records a circuit failure unless the caller passes
   * `recordCircuitFailure: false` (lookups where a 404 is an expected answer).
   * `'auth'` keeps only the 401/403 count. A 403 counts only while
   * `forbiddenOpensCircuit`. A fully-validated response resets the count.
   */
  protected async request<T>(
    url: string,
    schema: z.ZodType<T>,
    options: RequestInitSource = {},
    requestOptions: AdapterRequestOptions = {}
  ): Promise<T> {
    const response = await this.rawRequest(url, options, requestOptions)
    this.assertRequestCurrent(options, requestOptions)
    const recordCircuitFailure = requestOptions.recordCircuitFailure ?? true

    if (response.status === 401 || response.status === 403) {
      await response.body?.cancel().catch(() => {})
      this.assertRequestCurrent(options, requestOptions)
      if (
        recordCircuitFailure !== false &&
        (response.status === 401 || this.forbiddenOpensCircuit)
      ) {
        this.recordFailure()
      }
      throw new AuthError(undefined, response.status)
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      this.assertRequestCurrent(options, requestOptions)
      if (recordCircuitFailure === true) this.recordFailure()
      throw new HttpStatusError(response.status)
    }

    let data: unknown
    try {
      data = await response.json()
    } catch {
      this.assertRequestCurrent(options, requestOptions)
      if (recordCircuitFailure === true) this.recordFailure()
      throw new NetworkError('Failed to parse response body')
    }

    this.assertRequestCurrent(options, requestOptions)
    const parsed = schema.safeParse(data)
    if (!parsed.success) {
      if (recordCircuitFailure === true) this.recordFailure()
      throw new NetworkError(`Response validation failed: ${parsed.error.message}`)
    }

    this.consecutiveFailures = 0
    return parsed.data
  }

  private get circuitOpen(): boolean {
    return (
      this.consecutiveFailures >= CIRCUIT_OPEN_THRESHOLD &&
      performance.now() - this.lastFailureAt < CIRCUIT_RESET_MS
    )
  }

  private recordFailure(): void {
    this.consecutiveFailures++
    this.lastFailureAt = performance.now()
    if (this.consecutiveFailures === CIRCUIT_OPEN_THRESHOLD) this.onCircuitOpened()
  }

  /** Called once each time the breaker opens, so an adapter can log the pause. */
  protected onCircuitOpened(): void {
    // Nothing by default; the platform adapters log it.
  }

  private assertRequestCurrent(
    options: RequestInitSource,
    requestOptions: AdapterRequestOptions
  ): void {
    assertRequestLease(requestOptions.lease)
    if (
      requestOptions.signal?.aborted ||
      (typeof options !== 'function' && options.signal?.aborted)
    ) {
      throw new RequestCancelledError()
    }
  }

  /**
   * Clear the circuit breaker. For a DELIBERATE user action (an interactive
   * login) that must always reach the wire: background/data-call failures can
   * open the shared breaker, and a user typing correct credentials should not
   * be fast-failed as "cannot connect" for the reset window (VRX-190/VRX-189).
   * Rate limiting (1 req/sec) and 429 backoff still protect the API.
   */
  protected resetCircuit(): void {
    this.consecutiveFailures = 0
  }

  abstract getAuthStatus(): Promise<AuthStatus>
  abstract login(credentials: Credentials): Promise<LoginResult>
  /** Complete a `needs2fa` login (VRX-159). Platforms without 2-leg 2FA reject it. */
  abstract verify2fa(code: string): Promise<LoginResult>
  abstract clearSession(): void
  abstract getFriends(): Promise<FriendRoster>
  abstract buildJoinUrl(instance: InstanceInfo, mode: JoinMode): string | null
  abstract selfInvite(instanceId: string): Promise<void>
  abstract subscribe(handler: (event: AdapterEvent) => void): Unsubscribe
}
