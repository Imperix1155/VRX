import type { KeyboardEvent } from 'react'

const STEPS: Partial<Record<string, number>> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1
}

/**
 * Arrow keys on a radio of a `radiogroup`: choose the next or the previous value, round
 * the ends, and take focus along, since only the chosen radio is a Tab stop.
 */
export function pickByArrow<T>(
  event: KeyboardEvent<HTMLElement>,
  values: readonly T[],
  current: T,
  pick: (value: T) => void
): void {
  const step = STEPS[event.key]
  if (step === undefined) return
  event.preventDefault()
  const next = (values.indexOf(current) + step + values.length) % values.length
  pick(values[next]!)
  const radios = event.currentTarget
    .closest('[role="radiogroup"]')
    ?.querySelectorAll<HTMLElement>('[role="radio"]')
  radios?.[next]?.focus()
}
