import { vi } from 'vitest'
import type { PipelineSocket } from '../ReconnectingPipeline'

type Listener = (...args: unknown[]) => void

/** A `ws` socket a test drives by hand: `fire` what it would say. */
export class FakeSocket implements PipelineSocket {
  /** As in `ws`: 0 connecting, 1 open, 2 closing, 3 closed. */
  readyState = 0
  readonly sent: unknown[] = []
  readonly close = vi.fn(() => this.fire('close'))
  readonly terminate = vi.fn(() => this.fire('close'))
  private readonly listeners = new Map<string, Listener[]>()

  on(event: string, listener: Listener): void {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener])
  }

  send(data: string): void {
    this.sent.push(JSON.parse(data))
  }

  fire(event: string, ...args: unknown[]): void {
    if (event === 'open') this.readyState = 1
    if (event === 'close') this.readyState = 3
    for (const listener of this.listeners.get(event) ?? []) listener(...args)
  }
}
