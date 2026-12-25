/**
 * A world's name to read, or '' without one. ChilloutVR puts `(#…)` behind it to
 * tell instances apart: a number, or a tag someone gave the instance
 * ("SunDown (#816332)"). That goes, but only at the very end, so "Room #5" and
 * "Room (#2) Lounge" stay as they are.
 */
export function withoutInstanceTag(worldName: string | null): string {
  return worldName?.replace(/\s*\(#[^)]*\)\s*$/, '').trim() ?? ''
}
