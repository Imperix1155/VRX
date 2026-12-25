// @vitest-environment jsdom
/** One choice from a short list: one Tab stop, and arrow keys that choose at once. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, it } from 'vitest'
import '../i18n'
import SegmentedControl from './SegmentedControl'

const LABEL_KEYS = {
  vrchat: 'shell.seg.vrchatShort',
  all: 'shell.seg.allShort',
  chilloutvr: 'shell.seg.chilloutvrShort'
}

function Filter({ disabled = false }: { disabled?: boolean }): React.JSX.Element {
  const [active, setActive] = useState<keyof typeof LABEL_KEYS>('all')
  return (
    <SegmentedControl
      values={['vrchat', 'all', 'chilloutvr']}
      active={active}
      labelKeys={LABEL_KEYS}
      ariaLabel="Platform"
      onChange={setActive}
      disabled={disabled}
    />
  )
}

const chosen = (): HTMLElement => screen.getByRole('radio', { checked: true })
/** Presses a key where the keyboard focus is; false when the control took it. */
const press = (key: string): boolean => fireEvent.keyDown(document.activeElement!, { key })

afterEach(cleanup)

it.each([
  ['ArrowRight', ['CVR', 'VRC', 'ALL']],
  ['ArrowDown', ['CVR', 'VRC', 'ALL']],
  ['ArrowLeft', ['VRC', 'CVR', 'ALL']],
  ['ArrowUp', ['VRC', 'CVR', 'ALL']]
])('chooses with %s, round the ends, and takes focus along', (key, words) => {
  render(<Filter />)
  chosen().focus()
  for (const word of words) {
    expect(press(key)).toBe(false)
    expect(chosen().textContent).toBe(word)
    expect(document.activeElement).toBe(chosen())
    expect(screen.getAllByRole('radio').filter(({ tabIndex }) => tabIndex === 0)).toEqual([
      chosen()
    ])
  }
})

it('leaves every other key alone', () => {
  render(<Filter />)
  chosen().focus()
  for (const key of ['Tab', 'Home', 'a', 'Escape']) expect(press(key)).toBe(true)
  expect(chosen().textContent).toBe('ALL')
})

it('chooses nothing while disabled, and can still be read', () => {
  render(<Filter disabled />)
  chosen().focus()
  expect(document.activeElement).toBe(chosen())
  press('ArrowRight')
  fireEvent.click(screen.getByRole('radio', { name: 'VRC' }))
  expect(chosen().textContent).toBe('ALL')
  expect(chosen().getAttribute('aria-disabled')).toBe('true')
})
