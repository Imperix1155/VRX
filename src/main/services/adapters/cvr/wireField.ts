/**
 * Reads a field ChilloutVR's socket may spell two ways. The live wire was seen
 * using PascalCase (`IsOnline`), CVRX and chilloutvr_rs document camelCase, so
 * the caller names the Pascal spelling and either one is read.
 */
export function wireField(record: Record<string, unknown>, pascal: string): unknown {
  return record[pascal] ?? record[pascal.charAt(0).toLowerCase() + pascal.slice(1)]
}
