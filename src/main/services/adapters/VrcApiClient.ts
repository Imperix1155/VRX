import type { z } from 'zod'
import type { Platform } from '@shared/types'
import { VRC_API_BASE } from '@shared/constants'
import { BaseAdapter, type AdapterRequestOptions } from './BaseAdapter'
import type { RequestLease } from './RequestLease'
import type { VrcWrite } from './vrchat/actionRequest'

/**
 * VRChat-required User-Agent. VRChat rate-limits / blocks clients without a
 * descriptive UA carrying contact info. Hardened/finalized in VRX-129; the
 * contact is the public repo (no personal info). The version is injected at
 * build time from package.json via __APP_VERSION__.
 */
export const VRC_USER_AGENT = `VRX/${__APP_VERSION__} (https://github.com/Imperix1155/VRX)` as const

/**
 * Low-level VRChat API client (VRX-41) — the typed HTTP layer every VRChat
 * adapter method builds on. Sits between the rate-limited request engine
 * (`BaseAdapter`, VRX-17) and the concrete `VrcAdapter` (login/getFriends/…,
 * later issues):
 *
 *   BaseAdapter  → request<T>: rate limit, timeout, redirect:'error', 429
 *                  backoff, Zod validation, circuit breaker, typed errors
 *   VrcApiClient → get/post/put/delete against VRC_API_BASE with the auth cookie +
 *                  User-Agent attached (THIS class)
 *   VrcAdapter   → the IPlatformAdapter methods (extends this; later)
 *
 * Abstract: it leaves the `IPlatformAdapter` methods for `VrcAdapter`. The auth
 * cookie is held in memory only and set after login (VRX-42); this class does
 * not acquire it.
 */
export abstract class VrcApiClient extends BaseAdapter {
  readonly platform: Platform = 'vrchat'

  private authCookie: string | null = null

  /** Concrete adapters bind authenticated operations to their account boundary. */
  protected sessionRequestLease(): RequestLease | undefined {
    return undefined
  }

  /** Set (or clear) the VRChat `auth` session cookie sent on every request. */
  protected setAuthCookie(cookie: string | null): void {
    this.authCookie = cookie
  }

  /**
   * The current auth Cookie header value, for the main-process avatar fetch
   * (VRX-202 — the image endpoint 401s unauthenticated). Main-process only:
   * never log it, never hand it to the renderer; avatarCache sends it to
   * `api.vrchat.cloud` exclusively (AVATAR_COOKIE_HOST).
   */
  getAuthCookieHeader(): string | null {
    return this.authCookie
  }

  /** GET `path` (relative to VRC_API_BASE), validated against `schema`. */
  protected get<T>(
    path: string,
    schema: z.ZodType<T>,
    options?: AdapterRequestOptions
  ): Promise<T> {
    return this.request(
      VRC_API_BASE + path,
      schema,
      () => ({
        method: 'GET',
        headers: this.headers()
      }),
      { ...options, lease: options?.lease ?? this.sessionRequestLease() }
    )
  }

  /** POST `body` as JSON to `path` (relative to VRC_API_BASE), validated against `schema`. */
  protected post<T>(
    path: string,
    body: unknown,
    schema: z.ZodType<T>,
    options?: AdapterRequestOptions
  ): Promise<T> {
    return this.request(
      VRC_API_BASE + path,
      schema,
      () => ({
        method: 'POST',
        headers: this.headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body)
      }),
      { ...options, lease: options?.lease ?? this.sessionRequestLease() }
    )
  }

  /** PUT to `path` (relative to VRC_API_BASE) with no body, validated against `schema`. */
  protected put<T>(
    path: string,
    schema: z.ZodType<T>,
    options?: AdapterRequestOptions
  ): Promise<T> {
    return this.request(
      VRC_API_BASE + path,
      schema,
      () => ({
        method: 'PUT',
        headers: this.headers()
      }),
      { ...options, lease: options?.lease ?? this.sessionRequestLease() }
    )
  }

  /**
   * A write whose reply says nothing worth reading. Returns the HTTP status so
   * the caller can tell a refusal (4xx) from a failure; 429 handling and
   * admission stay in `rawRequest`.
   */
  protected async sendWrite(
    { method, path, body }: VrcWrite,
    options: AdapterRequestOptions
  ): Promise<number> {
    const response = await this.rawRequest(
      VRC_API_BASE + path,
      () =>
        body === undefined
          ? { method, headers: this.headers() }
          : {
              method,
              headers: this.headers({ 'Content-Type': 'application/json' }),
              body: JSON.stringify(body)
            },
      options
    )
    await response.body?.cancel().catch(() => {})
    return response.status
  }

  /** DELETE `path` (relative to VRC_API_BASE), validated against `schema`. */
  protected delete<T>(
    path: string,
    schema: z.ZodType<T>,
    options?: AdapterRequestOptions
  ): Promise<T> {
    return this.request(
      VRC_API_BASE + path,
      schema,
      () => ({
        method: 'DELETE',
        headers: this.headers()
      }),
      { ...options, lease: options?.lease ?? this.sessionRequestLease() }
    )
  }

  /** PUT `body` as JSON to `path` (relative to VRC_API_BASE), validated against `schema`. */
  protected putJson<T>(
    path: string,
    body: unknown,
    schema: z.ZodType<T>,
    options?: AdapterRequestOptions
  ): Promise<T> {
    return this.request(
      VRC_API_BASE + path,
      schema,
      () => ({
        method: 'PUT',
        headers: this.headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body)
      }),
      { ...options, lease: options?.lease ?? this.sessionRequestLease() }
    )
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    const base: Record<string, string> = { 'User-Agent': VRC_USER_AGENT }
    if (this.authCookie) base['Cookie'] = this.authCookie
    return { ...base, ...extra }
  }
}
