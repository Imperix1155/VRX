// @vitest-environment jsdom
import { cleanup, renderHook, type RenderHookResult } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { useCarriedRows } from './useCarriedRows'

afterEach(cleanup)

interface Row {
  id: number
  text: string
}

const idOf = (row: Row): number => row.id
const row = (id: number, text = `row ${id}`): Row => ({ id, text })

interface Props {
  first: Row[] | undefined
  reset?: string
}

function carry(first: Row[] | undefined): RenderHookResult<ReadonlyMap<number, Row>, Props> {
  return renderHook(({ first, reset = 'a' }: Props) => useCarriedRows(first, idOf, reset), {
    initialProps: { first }
  })
}

const ids = (rows: ReadonlyMap<number, Row>): number[] => [...rows.keys()].sort((a, b) => a - b)

describe('useCarriedRows', () => {
  it('keeps a row that a newer one pushed off the first page', () => {
    const view = carry([row(3), row(2)])
    expect(ids(view.result.current)).toEqual([2, 3])
    view.rerender({ first: [row(4), row(3)] })
    expect(ids(view.result.current)).toEqual([2, 3, 4])
    view.rerender({ first: [row(5), row(4)] })
    expect(ids(view.result.current)).toEqual([2, 3, 4, 5])
  })

  it('holds the rows in the same render the first page changes', () => {
    const seen: number[][] = []
    const view = renderHook(
      (props: { first: Row[] }) => {
        const rows = useCarriedRows(props.first, idOf, 'a')
        seen.push(ids(rows))
        return rows
      },
      { initialProps: { first: [row(2), row(1)] } }
    )
    view.rerender({ first: [row(3), row(2)] })
    // Never a render that shows the new page without the row that left it.
    expect(seen.every((shown) => shown.includes(1))).toBe(true)
  })

  it('keeps a row seen again in its newest form', () => {
    const view = carry([row(2, 'open'), row(1)])
    view.rerender({ first: [row(3), row(2, 'ended')] })
    view.rerender({ first: [row(4), row(3)] })
    expect(view.result.current.get(2)).toEqual(row(2, 'ended'))
  })

  it('keeps what it has while the first page is not read or is empty', () => {
    const view = carry([row(2), row(1)])
    view.rerender({ first: undefined })
    expect(ids(view.result.current)).toEqual([1, 2])
    view.rerender({ first: [] })
    expect(ids(view.result.current)).toEqual([1, 2])
  })

  it('drops what is not on the page showing when the reset key changes', () => {
    const view = carry([row(3), row(2)])
    view.rerender({ first: [row(4), row(3)] })
    expect(ids(view.result.current)).toEqual([2, 3, 4])
    view.rerender({ first: [row(3)], reset: 'b' })
    expect(ids(view.result.current)).toEqual([3])
  })

  it('starts again from the page read after a reset', () => {
    const view = carry([row(3), row(2)])
    view.rerender({ first: undefined, reset: 'b' })
    expect(ids(view.result.current)).toEqual([])
    view.rerender({ first: [row(8), row(7)], reset: 'b' })
    view.rerender({ first: [row(9), row(8)], reset: 'b' })
    expect(ids(view.result.current)).toEqual([7, 8, 9])
  })

  it('starts from the same page when it stays, so the next page cannot drop a row', () => {
    const page = [row(3), row(2)]
    const view = carry(page)
    view.rerender({ first: page, reset: 'b' })
    expect(ids(view.result.current)).toEqual([2, 3])
    view.rerender({ first: [row(4), row(3)], reset: 'b' })
    expect(ids(view.result.current)).toEqual([2, 3, 4])
  })
})
