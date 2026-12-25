// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { menuNudge } from './menuPlacement'

interface Box {
  left: number
  top: number
  width: number
  height: number
}

/** jsdom lays nothing out, so each element says where it is. */
function place(element: HTMLElement, box: Box): void {
  element.getBoundingClientRect = () => new DOMRect(box.left, box.top, box.width, box.height)
  for (const [name, value] of Object.entries({
    clientWidth: box.width,
    offsetWidth: box.width,
    clientHeight: box.height,
    offsetHeight: box.height
  })) {
    Object.defineProperty(element, name, { value })
  }
}

function setUp(
  page: Box | null,
  container: Box,
  menu: { width: number; height: number }
): { menu: HTMLElement; container: HTMLElement } {
  const holder = document.createElement(page ? 'main' : 'aside')
  if (page) place(holder, page)
  const box = document.createElement('div')
  place(box, container)
  const element = document.createElement('div')
  place(element, { left: 0, top: 0, ...menu })
  box.append(element)
  holder.append(box)
  document.body.append(holder)
  return { menu: element, container: box }
}

afterEach(() => document.body.replaceChildren())

describe('menuNudge', () => {
  const page = { left: 280, top: 16, width: 604, height: 638 }

  it('keeps a menu inside the part of a long page that is on screen', () => {
    // Scrolled down 300 px, and 1200 px long: its end is far below the window.
    const at = setUp(
      page,
      { left: 288, top: -284, width: 580, height: 1200 },
      { width: 196, height: 408 }
    )
    // Pressed at 504 px of the window; 912 would be the end of the menu.
    expect(menuNudge(at.menu, at.container, { x: 100, y: 788 })).toEqual({ x: 0, y: -264 })
  })

  it('moves a menu left at the edge and leaves one that fits alone', () => {
    const at = setUp(
      page,
      { left: 288, top: 100, width: 580, height: 500 },
      { width: 196, height: 100 }
    )
    expect(menuNudge(at.menu, at.container, { x: 500, y: 50 })).toEqual({ x: -122, y: 0 })
    expect(menuNudge(at.menu, at.container, { x: 40, y: 50 })).toEqual({ x: 0, y: 0 })
  })

  it('keeps the top of a menu that is taller than the room', () => {
    const at = setUp(
      page,
      { left: 288, top: 100, width: 580, height: 500 },
      { width: 196, height: 700 }
    )
    expect(menuNudge(at.menu, at.container, { x: 40, y: 50 }).y).toBe(-44)
  })

  it('counts what a scrolling container has scrolled past', () => {
    const at = setUp(
      null,
      { left: 16, top: 120, width: 246, height: 300 },
      { width: 150, height: 40 }
    )
    at.container.scrollTop = 80
    // 290 px down the box on screen is 370 px down its content.
    expect(menuNudge(at.menu, at.container, { x: 20, y: 370 }).y).toBe(-36)
  })
})
