import { afterEach, vi } from 'vitest'

/** What comes back for one request. */
export interface ReplyFacts {
  status?: number
  headers?: Record<string, string>
  setCookies?: readonly string[]
  /** The answer arrives even though nobody waits for it any more. */
  isLate?: true
}

/** Nothing comes back: no network, or no answer in time. */
export const OFFLINE = 'offline'
export type Reply = number | ReplyFacts | typeof OFFLINE

/** One request as it went out. */
export interface Sent {
  /** `GET /auth/user`: without the address of the platform's API. */
  what: string
  headers: Record<string, string>
  /** JSON as data, a form as its fields. */
  body: unknown
  init: RequestInit
}

type Answer = (signal: AbortSignal) => Promise<Response>

/** A real `Response`, so that its headers and body behave as in the app. */
export function jsonResponse(body: unknown, reply: number | ReplyFacts = {}): Response {
  const facts = typeof reply === 'number' ? { status: reply } : reply
  const headers = new Headers({ 'Content-Type': 'application/json', ...facts.headers })
  for (const cookie of facts.setCookies ?? []) headers.append('Set-Cookie', cookie)
  return new Response(JSON.stringify(body), { status: facts.status ?? 200, headers })
}

function bodyOf(body: RequestInit['body']): unknown {
  if (body instanceof FormData) return Object.fromEntries(body)
  return typeof body === 'string' ? JSON.parse(body) : body
}

/**
 * The internet as one platform's adapter sees it: it answers what a test told it
 * to and keeps what was asked. Whatever nobody prepared an answer for fails.
 */
export class FakeWeb {
  readonly sent: Sent[] = []
  private readonly standing = new Map<string, Answer>()
  private readonly next = new Map<string, Answer[]>()

  /** `wrap` puts data into the platform's own envelope. */
  constructor(
    private readonly api: string,
    private readonly wrap: (data: unknown) => unknown = (data) => data
  ) {
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => this.fetch(url, init))
  }

  /** What went out so far. */
  get asked(): string[] {
    return this.sent.map(({ what }) => what)
  }

  /** The answer to `what` from now on. */
  on(what: string, data: unknown, reply: Reply = {}): void {
    this.standing.set(what, this.answer(data, reply))
  }

  /** The next answer to `what`, before the one it gets from then on. */
  once(what: string, data: unknown, reply: Reply = {}): void {
    this.queue(what, this.answer(data, reply))
  }

  /** Lets the next `what` wait for its answer, which the test then gives. */
  hold(what: string): (data: unknown, reply?: Reply) => void {
    const { promise, resolve } = Promise.withResolvers<Answer>()
    this.queue(what, async (signal) => (await promise)(signal))
    return (data, reply = {}) => resolve(this.answer(data, reply))
  }

  private queue(what: string, answer: Answer): void {
    this.next.set(what, [...(this.next.get(what) ?? []), answer])
  }

  private answer(data: unknown, reply: Reply): Answer {
    return (signal) => {
      if (reply === OFFLINE) return Promise.reject(new TypeError('fetch failed'))
      const isLate = typeof reply === 'object' && reply.isLate === true
      if (!isLate) signal.throwIfAborted()
      return Promise.resolve(jsonResponse(this.wrap(data), reply))
    }
  }

  private async fetch(url: string, init: RequestInit): Promise<Response> {
    const address = url.startsWith(this.api) ? url.slice(this.api.length) : url
    const what = `${init.method ?? 'GET'} ${address}`
    const headers = init.headers as Record<string, string>
    this.sent.push({ what, headers, body: bodyOf(init.body), init })
    const answer = this.next.get(what)?.shift() ?? this.standing.get(what)
    if (!answer) throw new TypeError(`no answer to ${what}`)
    return answer(init.signal!)
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})
