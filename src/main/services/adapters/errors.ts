/** Why something VRX asked a platform for did not come. */

/**
 * Nobody is signed in, or the platform refused: with a 401 the whole sign-in,
 * with a 403 this one thing, while the sign-in still works.
 */
export class AuthError extends Error {
  constructor(public readonly status?: 401 | 403) {
    super(status === undefined ? 'Nobody is signed in' : `HTTP ${status}`)
    this.name = 'AuthError'
  }
}

/**
 * VRX has to wait: the platform asked it to slow down, now or a moment ago, or
 * too many requests wait already. What was asked for is not sent later.
 */
export class RateLimitError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RateLimitError'
  }
}

/**
 * Three requests in a row failed, so VRX asks this platform for nothing for a
 * minute. A window hears that VRX is waiting, so it does not ask again at once.
 */
export class RequestsPausedError extends Error {
  constructor() {
    super('Requests are paused after three failures in a row')
    this.name = 'RequestsPausedError'
  }
}

/** No answer: the request did not get through, or the reply broke off. */
export class NetworkError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, { cause })
    this.name = 'NetworkError'
  }
}

/** The platform answered with an HTTP error that has no meaning of its own here. */
export class HttpStatusError extends NetworkError {
  constructor(public readonly status: number) {
    super(`HTTP ${status}`)
    this.name = 'HttpStatusError'
  }
}

/**
 * The platform's reply is not one VRX can use, or what was asked for has not the
 * shape of an id there, in which case nothing was sent.
 */
export class PlatformDataError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PlatformDataError'
  }
}

/** Nobody waits for it any more, or whoever asked is no longer signed in. */
export class RequestCancelledError extends Error {
  constructor() {
    super('Request cancelled')
    this.name = 'RequestCancelledError'
  }
}

/** ChilloutVR's live connection is not open, so nothing was sent or kept to send. */
export class SocketClosedError extends Error {
  constructor() {
    super('Live connection closed; nothing was sent')
    this.name = 'SocketClosedError'
  }
}

export function throwIfCancelled(signal: AbortSignal): void {
  if (signal.aborted) throw new RequestCancelledError()
}

/** The platform has nothing by that id. */
export function isNotFound(error: unknown): boolean {
  return error instanceof HttpStatusError && error.status === 404
}

/** VRX may not ask any more for now. */
export function isPause(error: unknown): boolean {
  return error instanceof RateLimitError || error instanceof RequestsPausedError
}

/**
 * Whether this is about VRX's asking (nobody signed in, a pause, nobody
 * waiting) and so says nothing about what was asked for.
 */
export function isAboutAsking(error: unknown): boolean {
  if (error instanceof AuthError) return error.status !== 403
  return isPause(error) || error instanceof RequestCancelledError
}

/** The code a sign-in without a usable answer ends with (`signInErrorKey`). */
export function signInFailure(error: unknown): string {
  if (error instanceof RateLimitError) return 'rate_limited'
  if (error instanceof HttpStatusError) return `http_${error.status}`
  return error instanceof NetworkError ? 'network_error' : 'unexpected_response'
}

/**
 * The two failures every feature reports the same way: sign in again, or wait.
 * Null for any other. A 403 refuses one request while the session still works,
 * so it never reads as signed out.
 */
export function commonFailure(error: unknown): 'not-authenticated' | 'rate-limited' | null {
  if (error instanceof AuthError && error.status !== 403) return 'not-authenticated'
  return error instanceof RateLimitError ? 'rate-limited' : null
}
