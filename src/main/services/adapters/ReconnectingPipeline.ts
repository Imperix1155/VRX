/**
 * Shared reconnecting-WebSocket machinery for the platform pipelines
 * (VRX-146 VRChat, VRX-147 ChilloutVR).
 *
 * The base owns the lifecycle:
 * - One long-lived loop per start(): prepare → connect → await close →
 *   backoff → repeat. Exponential backoff resets only after a sustained open.
 * - Each loop has its own abort signal, checked after every await and before
 *   every side effect, so a loop that stop() ended never acts again.
 * - Frames are decoded only while the socket is open, and an exception in a
 *   decoder or a consumer never ends the loop.
 *
 * Subclasses supply the platform specifics:
 * - `prepareConnection()`: auth material for the NEXT attempt (VRChat: the
 *   pipeline token; CVR: the auth headers), or null when there is no session
 *   (the loop waits with backoff and tries again).
 * - `openSocket(prep)`: dial via the injected factory.
 * - `readFrame(frame)`: one parsed wire frame → the event it means, or null.
 */
import { PIPELINE_BACKOFF_BASE_MS, PIPELINE_BACKOFF_CAP_MS } from '@shared/constants'
import type { AdapterEvent, Platform } from '@shared/types'
import { MAX_ADMISSION_SLEEP_MS } from './ApiAdmissionController'

/** The slice of a `ws` WebSocket the pipelines use; tests fake it. */
export interface PipelineSocket {
  readonly readyState: number
  on(
    event: 'open' | 'message' | 'close' | 'error' | 'upgrade-rejected',
    listener: (...args: unknown[]) => void
  ): void
  send(data: string): void
  close(): void
  /** Drops the connection at once, without a closing handshake. */
  terminate(): void
}

/** `readyState` values, as in `ws`. */
const CONNECTING = 0
const OPEN = 1

export interface PipelineDeps {
  onEvent: (event: AdapterEvent) => void
  /** Logging is injected: this directory stays free of electron. */
  log?: (level: 'info' | 'warn' | 'debug', message: string, meta?: unknown) => void
  /** Only ever moves forward; it measures how long something lasted. */
  now?: () => number
  sleepFn?: (ms: number, signal: AbortSignal) => Promise<void>
  /** The server refused the upgrade with a 429. */
  onUpgradeRateLimited?: (retryAfter: string | null) => void
  /** The server refused the upgrade as unauthorized (401 or 403). The loop
   *  still backs off and retries; the owner decides whether the session died. */
  onUpgradeRefused?: (statusCode: 401 | 403) => void
  /** What is left of the platform's 429 cooldown; no dial starts during it. */
  cooldownRemainingMs?: () => number
}

const jitter = (): number => Math.floor(Math.random() * 250)

/** Resolves after `ms`, or as soon as the loop is stopped. */
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', done)
    if (signal.aborted) done()
  })
}

export abstract class ReconnectingPipeline<Prep> {
  protected abstract readonly platform: Platform

  protected readonly now: () => number
  private readonly sleep: NonNullable<PipelineDeps['sleepFn']>
  /** Ends the running loop; null while stopped. */
  private run: AbortController | null = null
  private socket: PipelineSocket | null = null
  private consecutiveFailures = 0

  protected constructor(private readonly deps: PipelineDeps) {
    this.now = deps.now ?? (() => performance.now())
    this.sleep = deps.sleepFn ?? sleep
  }

  // ── Subclass surface ────────────────────────────────────────────────────────

  /** Auth material for the next attempt, or null with no session (wait+retry). */
  protected abstract prepareConnection(): Promise<Prep | null>
  /** Dial the socket (via the injected factory). May throw — treated as a failed attempt. */
  protected abstract openSocket(prep: Prep): PipelineSocket
  /** What one wire frame means, or null when it is unknown, unusable or not routed. */
  protected abstract readFrame(frame: unknown): AdapterEvent | null

  // ── Public lifecycle ────────────────────────────────────────────────────────

  /** Begin the connect/reconnect loop. Idempotent while running. */
  start(): void {
    if (this.run) return
    this.run = new AbortController()
    void this.runLoop(this.run.signal)
  }

  /** Close the socket and stop reconnecting. Safe to call repeatedly. */
  stop(): void {
    this.run?.abort()
    this.run = null
    this.socket?.close()
    this.socket = null
  }

  /**
   * True while the socket is open. Read from the socket itself: before it is
   * open `send` would throw, and while it is closing `ws` drops a frame without
   * a word.
   */
  isConnected(): boolean {
    return this.socket?.readyState === OPEN
  }

  /**
   * Drop a socket that may have died unnoticed (after sleep or a network
   * change) so the loop reconnects through its normal backoff and 429 cooldown.
   * No-op while stopped, still connecting, or waiting for a session.
   */
  reconnectNow(): void {
    if (this.socket === null || this.socket.readyState === CONNECTING) return
    this.log('info', 'pipeline: reconnecting on request')
    // A dead peer never answers a closing handshake, so close() would wait.
    this.socket.terminate()
  }

  // ── Shared internals ────────────────────────────────────────────────────────

  /** Sends one frame; false, and nothing kept for later, unless the socket is open. */
  protected sendFrame(frame: unknown): boolean {
    if (!this.isConnected()) return false
    this.socket!.send(JSON.stringify(frame))
    return true
  }

  /**
   * Drop the current socket so the loop reconnects through its normal
   * backoff/cooldown discipline (the close is unhealthy, so the next delay
   * grows). Callers must bound how often they ask. No-op when not connected.
   */
  protected requestReconnect(): void {
    this.socket?.close()
  }

  protected log(level: 'info' | 'warn' | 'debug', message: string, meta?: unknown): void {
    this.deps.log?.(level, message, meta)
  }

  private async waitForCooldown(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      const remaining = this.deps.cooldownRemainingMs?.() ?? 0
      if (remaining <= 0) return
      await this.sleep(Math.min(remaining, MAX_ADMISSION_SLEEP_MS), signal)
    }
  }

  private async backOff(signal: AbortSignal): Promise<void> {
    const delay = PIPELINE_BACKOFF_BASE_MS * 2 ** this.consecutiveFailures
    this.consecutiveFailures++
    await this.sleep(Math.min(delay, PIPELINE_BACKOFF_CAP_MS) + jitter(), signal)
  }

  private async runLoop(signal: AbortSignal): Promise<void> {
    // A loop that was just started is trying to connect. Saying so at once keeps
    // the top bar from reading "Down" for the seconds the first attempt takes
    // (the VRChat token read waits its turn behind the launch friends read).
    // `down` below is kept for "there is no session to connect with".
    let health: 'reconnecting' | 'down' = 'reconnecting'
    this.emit({ type: 'connection', platform: this.platform, health })
    while (!signal.aborted) {
      await this.waitForCooldown(signal)
      if (signal.aborted) return
      let prep: Prep | null = null
      try {
        prep = await this.prepareConnection()
      } catch {
        /* no session to connect with yet */
      }
      if (signal.aborted) return

      if (prep === null) {
        // No session yet (or re-auth in progress). Local wait — no network hit.
        health = 'down'
        this.emit({ type: 'connection', platform: this.platform, health })
        await this.backOff(signal)
        continue
      }

      // A REST/image response may extend cooldown while credentials are prepared.
      await this.waitForCooldown(signal)
      if (signal.aborted) return
      if (health === 'down') {
        health = 'reconnecting'
        this.emit({ type: 'connection', platform: this.platform, health })
      }
      const openMs = await this.connectOnce(prep, signal)
      if (signal.aborted) return

      if (openMs >= PIPELINE_BACKOFF_CAP_MS) this.consecutiveFailures = 0
      this.emit({ type: 'connection', platform: this.platform, health })
      this.log('info', 'pipeline: reconnecting after close', { openMs: Math.round(openMs) })
      await this.backOff(signal)
    }
  }

  /** Connect; resolves when the socket closes, with how long it was open. */
  private connectOnce(prep: Prep, signal: AbortSignal): Promise<number> {
    return new Promise((resolve) => {
      let openedAt: number | null = null
      let settled = false
      let socket: PipelineSocket | null = null
      const settle = (): void => {
        if (settled) return
        settled = true
        // A rapid stop() → start() may have put a newer socket here already.
        if (this.socket === socket) this.socket = null
        resolve(openedAt === null ? 0 : this.now() - openedAt)
      }

      try {
        socket = this.openSocket(prep)
      } catch (err) {
        // Auth material rides on openSocket (URL token / upgrade headers) and
        // construction errors can ECHO it (e.g. an invalid-URL message) — log
        // only the error class, never the message (src/main/AGENTS.md: never log tokens).
        this.log('warn', 'pipeline: socket construction failed', {
          errorName: err instanceof Error ? err.name : typeof err
        })
        settle()
        return
      }
      this.socket = socket

      socket.on('open', () => {
        if (settled || signal.aborted) return
        openedAt = this.now()
        this.log('info', 'pipeline: connected')
        // The consumer's reconcile trigger: refetch over REST so anything
        // missed while disconnected is caught.
        this.emit({ type: 'connection', platform: this.platform, health: 'live' })
      })

      socket.on('message', (data: unknown) => {
        // A socket that is closing may still deliver what was already on its way.
        if (settled || signal.aborted || !this.isConnected()) return
        let event: AdapterEvent | null
        try {
          event = this.readFrame(JSON.parse(String(data)))
        } catch (err) {
          this.log('warn', 'pipeline: unreadable frame dropped', {
            errorName: err instanceof Error ? err.name : typeof err
          })
          return
        }
        if (event) this.emit(event)
      })

      socket.on('upgrade-rejected', (value: unknown) => {
        if (settled || signal.aborted) return
        const { statusCode, retryAfter } = (value ?? {}) as Record<string, unknown>
        try {
          if (statusCode === 429) {
            this.deps.onUpgradeRateLimited?.(typeof retryAfter === 'string' ? retryAfter : null)
          } else if (statusCode === 401 || statusCode === 403) {
            this.deps.onUpgradeRefused?.(statusCode)
          }
        } catch {
          /* what the owner does with it is best effort; the loop still backs off */
        }
        settle()
      })

      socket.on('error', (err: unknown) => {
        // 'close' always follows 'error' — log only; settle on close.
        this.log('warn', 'pipeline: socket error', {
          errorName: err instanceof Error ? err.name : typeof err
        })
      })

      socket.on('close', settle)
    })
  }

  private emit(event: AdapterEvent): void {
    try {
      this.deps.onEvent(event)
    } catch {
      // A consumer throwing must never kill the socket loop.
      this.log('warn', 'pipeline: event handler threw')
    }
  }
}
