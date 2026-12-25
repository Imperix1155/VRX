// localeCompare(a, b, locales, options) builds a new Intl.Collator on every
// call, which made each roster sort ~40-70ms at 1,000 rows. A shared one gives
// the same order (ECMA-402 defines localeCompare through Intl.Collator) in ~2ms.
const collator = new Intl.Collator(undefined, { sensitivity: 'base' })

/** Names from A to Z. They show without the spaces around them, so they sort that way too. */
export function compareNames(left: string, right: string): number {
  return collator.compare(left.trim(), right.trim())
}
