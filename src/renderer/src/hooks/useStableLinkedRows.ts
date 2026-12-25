import { useEffect, useMemo, useState } from 'react'
import { friendKey } from '../utils/friendKey'
import { inPlatformOrder } from '../utils/platformOrder'
import { personRow, type LinkedRow } from '../utils/projectLinkedFriends'

const MAX_HOLD_MS = 5_000

/** A row as it was when the pointer or keyboard focus reached it. */
interface Held {
  key: string | null
  /** Undefined when nothing is held, or no longer. */
  row: LinkedRow | undefined
  index: number
}

/** The held row back in its place and group, with what is known of the person now. */
function putBack(rows: LinkedRow[], { row: held, index }: Held, search: string): LinkedRow[] {
  const there = rows[index]
  if (!held || (there?.key === held.key && there.section === held.section)) return rows
  const theirs = rows.filter(({ personKey }) => personKey === held.personKey)
  let row = theirs.find(({ key }) => key === held.key)
  let others = rows.filter(({ key }) => key !== held.key)
  if (!row) {
    // Their accounts split into two rows, or became one, meanwhile.
    const person = theirs[0]?.person
    const accounts = inPlatformOrder(theirs.flatMap((other) => other.accounts))
    const alone = accounts.find((account) => friendKey(account) === friendKey(held.header))
    if (!person || (!held.combined && !alone)) return rows
    row = personRow(person, accounts, search, held.combined ? undefined : alone)
    others = rows.filter(({ personKey }) => personKey !== held.personKey)
  }
  return others.toSpliced(index, 0, { ...row, section: held.section })
}

/**
 * The rows, but the one with `heldKey` stays where it is, so that it does not
 * move away under the pointer. Not for longer than five seconds after it would
 * have. `search` is the text the rows were built with.
 */
export function useStableLinkedRows(
  rows: LinkedRow[],
  heldKey: string | null,
  search = ''
): LinkedRow[] {
  const hold = (): Held => {
    const index = rows.findIndex(({ key }) => key === heldKey)
    return { key: heldKey, row: rows[index], index }
  }
  const [held, setHeld] = useState(hold)
  if (held.key !== heldKey) setHeld(hold)
  const shown = useMemo(
    () => (held.key === heldKey ? putBack(rows, held, search) : rows),
    [rows, held, heldKey, search]
  )
  const isMoved = shown !== rows
  useEffect(() => {
    if (!isMoved) return
    const timer = setTimeout(() => setHeld((now) => ({ ...now, row: undefined })), MAX_HOLD_MS)
    return () => clearTimeout(timer)
  }, [isMoved, heldKey])
  return shown
}
