/**
 * Folders VRX never writes to (docs/api-policy.md, "No VRCX or CVRX writes"),
 * asked before anything is saved on a schedule in a folder the user picked.
 */
import { realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'

export interface OffLimitsPaths {
  appDataPath: string
  homePath: string
}

/** Where a path really leads, or the path itself while nothing is there. */
const real = (path: string): Promise<string> => realpath(path).catch(() => path)

const isWithin = (parent: string, path: string): boolean => {
  const rel = relative(parent, path)
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

/** Whether a folder is, or is inside, one that belongs to a game, VRCX or CVRX. */
export async function isOffLimitsFolder(folder: string, paths: OffLimitsPaths): Promise<boolean> {
  const target = await real(folder)
  // A Steam library: the games, and on Linux what they save. Removing a game
  // there would take the copies with it.
  if (target.split(sep).some((part) => part.toLowerCase() === 'steamapps')) return true
  const owned = [
    join(paths.appDataPath, 'VRCX'),
    join(paths.appDataPath, 'CVRX'),
    // Where both games keep their own data on Windows.
    join(paths.homePath, 'AppData', 'LocalLow')
  ]
  for (const root of owned) {
    if (isWithin(await real(root), target)) return true
  }
  return false
}
