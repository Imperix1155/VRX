/**
 * Reads what VRChat and ChilloutVR answer, one field at a time. Neither
 * promises a shape, so a reader takes any value and says null when there is
 * nothing in it VRX can use. What a reply cannot do without is up to its
 * parser, which throws `PlatformDataError` when that is missing.
 */
import { isRecord } from '@shared/isRecord'
import { PlatformDataError } from './errors'

export type Fields = Record<string, unknown>

/** Longest text or picture address VRX keeps. */
const TEXT_MAX = 2_048

export function record(value: unknown): Fields | null {
  return isRecord(value) ? value : null
}

/** The record a reply holds about `id`; a reply about anything else is no answer. */
export function recordOf(value: unknown, id: string): Fields {
  const raw = record(value)
  if (typeof raw?.id !== 'string' || raw.id.toLowerCase() !== id.toLowerCase()) {
    throw new PlatformDataError('The reply was not about what VRX asked for')
  }
  return raw
}

/** The entries of a reply that is a list. */
export function listIn(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new PlatformDataError('The reply held no list')
  return value
}

/** Text as it was written; both platforms send "" for "none". */
export function text(value: unknown): string | null {
  return typeof value === 'string' ? value.trim().slice(0, TEXT_MAX) || null : null
}

/**
 * A field the user edits in VRX, "" for none. Any other kind of value is no
 * answer: shown as empty, the next save could wipe what is there.
 */
export function ownText(value: unknown): string {
  if (typeof value !== 'string' && value !== null && value !== undefined) {
    throw new PlatformDataError('A profile field was no text')
  }
  return text(value) ?? ''
}

/** Marks that turn the reading direction of the text after them. */
const DIRECTION_MARKS = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g
/** Control characters other than a line break. */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g

/**
 * Text for a place with little room, so that it cannot turn or push away what
 * stands beside it: at most `max` characters, "…" included, on one line.
 * `keepsLines` leaves the writer's line breaks, one blank line at a time.
 */
export function cleanText(value: unknown, max: number, keepsLines = false): string | null {
  if (typeof value !== 'string') return null
  const plain = value
    .replace(DIRECTION_MARKS, '')
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL_CHARACTERS, ' ')
  const spaced = keepsLines
    ? plain.replace(/[^\S\n]*\n[^\S\n]*/g, '\n').replace(/\n{3,}/g, '\n\n')
    : plain.replace(/\s+/g, ' ')
  // By code point, so that a cut never leaves half an emoji.
  const characters = Array.from(spaced.trim())
  if (characters.length <= max) return characters.join('') || null
  const start = characters.slice(0, max - 1).join('')
  return `${start.trimEnd()}…`
}

/** A count: a whole number from 0 up. */
export function wholeNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}

/** The first of these that is an HTTPS address. The picture cache still checks the host. */
export function imageUrl(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value !== 'string' || value.length > TEXT_MAX) continue
    if (URL.parse(value)?.protocol === 'https:') return value
  }
  return null
}

/** A date as ISO 8601. */
export function isoDate(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 64) return null
  const time = Date.parse(value)
  return Number.isFinite(time) ? new Date(time).toISOString() : null
}

export interface ReadList<T> {
  items: T[]
  /** False when an entry could not be read, or there were more than VRX keeps. */
  complete: boolean
}

/** What VRX can read of a list, each thing once and at most `max` of them. */
export function readList<T>(
  entries: readonly unknown[],
  read: (entry: unknown) => T | null,
  idOf: (item: T) => string,
  max = Infinity
): ReadList<T> {
  const items = new Map<string, T>()
  let complete = true
  for (const entry of entries) {
    const item = read(entry)
    if (item === null) complete = false
    else if (items.has(idOf(item))) continue
    else if (items.size >= max) return { items: [...items.values()], complete: false }
    else items.set(idOf(item), item)
  }
  return { items: [...items.values()], complete }
}
