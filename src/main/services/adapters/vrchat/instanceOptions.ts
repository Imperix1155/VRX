import { cleanText, listIn, record, text, type Fields } from '../replyFields'

/** The game lets a host pick three vibes. */
const MAX_VIBES = 3
const LABEL_MAX = 40

/** The name behind each category id (`icat_…`) and vibe id (`ivib_…`). */
export type InstanceOptions = ReadonlyMap<string, string>

/** `GET /instanceOptions`: what a host can say about a room, `{ categories, vibes }`. */
export function parseInstanceOptions(value: unknown): InstanceOptions {
  const raw = record(value)
  const names = new Map<string, string>()
  const add = (entries: unknown, nameField: 'name' | 'title'): void => {
    for (const entry of listIn(entries)) {
      const option = record(entry)
      const id = text(option?.id)
      const name = cleanText(option?.[nameField], LABEL_MAX)
      if (id !== null && name !== null && option?.deleted !== true) names.set(id, name)
    }
  }
  add(raw?.categories, 'name')
  add(raw?.vibes, 'title')
  return names
}

/** What a room's host says it is, by name; the vibe they put first leads. */
export function instanceLabels(
  room: Fields,
  names: InstanceOptions
): { category: string | null; vibes: string[] } {
  const nameOf = (id: unknown): string | null => names.get(text(id) ?? '') ?? null
  const ids: unknown[] = Array.isArray(room.vibeIds) ? room.vibeIds : []
  const first = ids.filter((id) => id === room.displayVibeId)
  const vibes = [...first, ...ids].map(nameOf).filter((name) => name !== null)
  return { category: nameOf(room.categoryId), vibes: [...new Set(vibes)].slice(0, MAX_VIBES) }
}
