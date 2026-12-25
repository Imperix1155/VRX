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
  beforeEach(() => {
    window.vrx = stubBridge()
  })
}
