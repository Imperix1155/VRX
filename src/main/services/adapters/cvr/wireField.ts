import { record } from '../replyFields'

/**
 * A field of a record ChilloutVR's live connection sent. It was seen writing
 * `IsOnline` where CVRX and chilloutvr_rs document `isOnline`, so the caller
 * names the first spelling and either one is read.
 */
export function wireField(value: unknown, name: string): unknown {
  const raw = record(value)
  return raw?.[name] ?? raw?.[name.charAt(0).toLowerCase() + name.slice(1)]
}
