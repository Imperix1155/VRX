/**
 * Runs before every test file. A renderer test file gets the browser parts the
 * test DOM lacks, which do nothing (nothing resizes, scrolls or comes into
 * view), and each of its tests a whole `window.vrx` whose main never answers.
 */
import { beforeEach } from 'vitest'
import { stubBridge } from './stubBridge'

const nothing = (): void => undefined

class IdleObserver {
  observe = nothing
  unobserve = nothing
  disconnect = nothing
}

if (typeof window !== 'undefined') {
  Object.assign(window, {
    IntersectionObserver: IdleObserver,
    ResizeObserver: IdleObserver,
    matchMedia: () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing })
  })
  Element.prototype.scrollIntoView = nothing
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
    queueMicrotask(() => this.dispatchEvent(new Event('close')))
  }
  // No picture ever loads either. One made only to try it out answers as soon as it
  // has an address, and has failed when that says "broken".
  const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!
  Object.defineProperty(HTMLImageElement.prototype, 'src', {
    ...src,
    set(this: HTMLImageElement, address: string) {
      src.set!.call(this, address)
      queueMicrotask(() =>
        this.dispatchEvent(new Event(address.includes('broken') ? 'error' : 'load'))
      )
    }
  })
  beforeEach(() => {
    window.vrx = stubBridge()
  })
}
