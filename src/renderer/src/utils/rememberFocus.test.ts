// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it } from 'vitest'
import { rememberFocus } from './rememberFocus'

const at = (id: string): HTMLElement => document.getElementById(id)!
const focused = (): string | undefined => document.activeElement?.id

beforeEach(() => {
  document.body.innerHTML = `
    <main id="page" tabindex="-1">
      <button id="first">Refresh</button>
      <div data-person-key="vrchat:amy">
        <button id="amy" data-drawer-opener>Amy</button><button id="places">2 locations</button>
      </div>
      <div id="details" role="dialog">
        <button id="close">✕</button>
        <div><button id="off" disabled>Link</button><button id="unfriend">Unfriend</button><button id="block">Block</button></div>
      </div>
    </main>`
})
afterEach(() => {
  document.body.innerHTML = ''
})

const closeDialogOpenedFrom = (id: string, meanwhile: () => void = () => undefined): void => {
  at(id).focus()
  const giveFocusBack = rememberFocus()
  at(id).blur()
  meanwhile()
  giveFocusBack()
}

it('gives focus back to the control that opened the dialog', () => {
  closeDialogOpenedFrom('block')
  expect(focused()).toBe('block')
})

it('finds the same person again when their row was built anew', () => {
  closeDialogOpenedFrom('places', () => {
    at('places').parentElement!.outerHTML = `
      <div data-person-key="vrchat:bea"><button data-drawer-opener>Bea</button></div>
      <div data-person-key="vrchat:amy"><button id="moved" data-drawer-opener>Amy</button></div>`
  })
  expect(focused()).toBe('moved')
})

it('stays near the place in a panel, on the first control that can have it', () => {
  closeDialogOpenedFrom('block', () => at('block').remove())
  expect(focused()).toBe('unfriend')
  closeDialogOpenedFrom('unfriend', () => at('unfriend').remove())
  expect(focused()).toBe('close')
})

it('goes to the page when nothing of the place is left, and not to some button on it', () => {
  closeDialogOpenedFrom('unfriend', () => at('details').remove())
  expect(focused()).toBe('page')
  closeDialogOpenedFrom('first', () => at('first').remove())
  expect(focused()).toBe('page')
})

it('goes to the page when nothing had focus', () => {
  const giveFocusBack = rememberFocus()
  giveFocusBack()
  expect(focused()).toBe('page')
})
