/**
 * Pointer capture keeps a drag's later events on the pressed element after
 * the pointer leaves it. It is an aid, not the gesture.
 *
 * `setPointerCapture` and `releasePointerCapture` throw `NotFoundError` when
 * the pointer is not active, and `setPointerCapture` throws
 * `InvalidStateError` when the element is disconnected. jsdom only activates
 * the mouse pointer (id 1): `dispatchEvent` does not update its device state,
 * so any other id throws. A rejection must not abandon the drag.
 */

export function trySetPointerCapture(element: Element, pointerId: number): void {
  try {
    element.setPointerCapture?.(pointerId)
  } catch (error) {
    if (!isCaptureUnavailable(error)) throw error
  }
}

export function tryReleasePointerCapture(element: Element, pointerId: number): void {
  try {
    element.releasePointerCapture?.(pointerId)
  } catch (error) {
    if (!isCaptureUnavailable(error)) throw error
  }
}

function isCaptureUnavailable(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('name' in error)) return false
  const name = error.name
  return name === 'NotFoundError' || name === 'InvalidStateError'
}
