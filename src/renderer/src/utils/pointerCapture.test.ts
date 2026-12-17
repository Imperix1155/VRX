// @vitest-environment jsdom
/**
 * Pointer capture is optional. jsdom activates only the mouse pointer, and a
 * disconnected element cannot capture; either rejection stays inside the helper.
 */
import { describe, expect, it, vi } from 'vitest'
import { tryReleasePointerCapture, trySetPointerCapture } from './pointerCapture'

function connectedButton(): HTMLButtonElement {
  const element = document.createElement('button')
  document.body.append(element)
  return element
}

describe('pointerCapture', () => {
  it('captures and releases the mouse pointer', () => {
    const element = connectedButton()
    const set = vi.spyOn(element, 'setPointerCapture')
    const release = vi.spyOn(element, 'releasePointerCapture')
    trySetPointerCapture(element, 1)
    tryReleasePointerCapture(element, 1)
    expect(set).toHaveBeenCalledWith(1)
    expect(release).toHaveBeenCalledWith(1)
    element.remove()
  })

  it('ignores a pointer the environment does not treat as active', () => {
    const element = connectedButton()
    expect(() => trySetPointerCapture(element, 2)).not.toThrow()
    expect(() => tryReleasePointerCapture(element, 2)).not.toThrow()
    element.remove()
  })

  it('ignores capture on a disconnected element', () => {
    const element = document.createElement('button')
    expect(() => trySetPointerCapture(element, 1)).not.toThrow()
  })

  it('rethrows an unexpected failure', () => {
    const element = connectedButton()
    vi.spyOn(element, 'setPointerCapture').mockImplementation(() => {
      throw new TypeError('broken')
    })
    expect(() => trySetPointerCapture(element, 1)).toThrow(TypeError)
    element.remove()
  })
})
