import { lstat, readFile, readdir } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, win32 } from 'node:path'
import { isRecord } from '@shared/isRecord'
import type { CVRCredentials } from './adapters/CvrApiClient'
import { isValidCvrSession } from './adapters/credentialValidation'
import { linuxSteamFolders } from './linuxSteamFolders'

/** A Steam library may be on a drive that is asleep or gone; the button does
 *  not wait for it longer than this. */
const GAME_FOLDERS_TIMEOUT_MS = 1_000
const MAX_FILE_BYTES = 1_048_576
const XML_ENTITIES = new Map([
  ['&amp;', '&'],
  ['&lt;', '<'],
  ['&gt;', '>'],
  ['&quot;', '"'],
  ['&apos;', "'"]
])

export interface CvrSessionImportPaths {
  appDataPath: string
  homePath: string
  platform: NodeJS.Platform
  environment: Readonly<Record<string, string | undefined>>
}

/** A file's text, or null when there is none VRX can use. */
async function readText(path: string): Promise<string | null> {
  try {
    const file = await lstat(path)
    return file.isFile() && file.size <= MAX_FILE_BYTES ? await readFile(path, 'utf8') : null
  } catch {
    return null
  }
}

/** What one of CVRX's files holds: `{ FileVersion: 1, data: { … } }`. */
async function readCvrxFile(path: string): Promise<Record<string, unknown>> {
  try {
    const file: unknown = JSON.parse((await readText(path)) ?? 'null')
    return isRecord(file) && file.FileVersion === 1 && isRecord(file.data) ? file.data : {}
  } catch {
    return {}
  }
}

function credentials(username: unknown, accessKey: unknown): CVRCredentials[] {
  return typeof username === 'string' &&
    typeof accessKey === 'string' &&
    isValidCvrSession(username, accessKey)
    ? [{ username, accessKey }]
    : []
}

/**
 * The text of an XML element that is there once and holds text only. Anything
 * but XML's own five entities becomes a NUL, which no sign-in may hold.
 */
function xmlText(xml: string, element: string): string | null {
  const found = [...xml.matchAll(new RegExp(`<${element}>([^<]*)</${element}>`, 'g'))]
  const text = found.length === 1 ? found[0]?.[1] : undefined
  return text?.replace(/&[^;]*;?/g, (entity) => XML_ENTITIES.get(entity) ?? '\0') ?? null
}

/** Other programs name these folders, so they may only be on this computer. */
function isLocal(path: string, platform: NodeJS.Platform): boolean {
  return platform === 'win32' ? win32.isAbsolute(path) && !/^[\\/]{2}/.test(path) : isAbsolute(path)
}

function steamFolders({
  appDataPath,
  homePath,
  platform,
  environment
}: CvrSessionImportPaths): string[] {
  if (platform === 'darwin') return [join(appDataPath, 'Steam')]
  if (platform === 'linux') return linuxSteamFolders(homePath)
  return [environment['ProgramFiles(x86)'], environment.ProgramFiles].flatMap((folder) =>
    folder ? [join(folder, 'Steam')] : []
  )
}

/** Every `ChilloutVR_Data` folder: in each Steam library, and beside the game
 *  CVRX starts. */
async function gameFolders(
  paths: CvrSessionImportPaths,
  executable: unknown
): Promise<Set<string>> {
  const folders = new Set<string>()
  for (const steam of steamFolders(paths)) {
    const list = (await readText(join(steam, 'steamapps', 'libraryfolders.vdf'))) ?? ''
    const others = [...list.matchAll(/"path"\s+"((?:\\.|[^"\\])*)"/g)]
      .map((match) => (match[1] ?? '').replace(/\\(.)/g, '$1'))
      .filter((path) => isLocal(path, paths.platform))
    for (const library of [steam, ...others]) {
      folders.add(join(library, 'steamapps', 'common', 'ChilloutVR', 'ChilloutVR_Data'))
    }
  }
  if (
    typeof executable === 'string' &&
    isLocal(executable, paths.platform) &&
    /^chilloutvr(\.exe)?$/i.test(basename(executable))
  ) {
    folders.add(join(dirname(executable), 'ChilloutVR_Data'))
  }
  return folders
}

/** The sign-ins the game itself keeps: `autologin*.profile`, a small XML file. */
async function gameProfiles(folders: Iterable<string>): Promise<CVRCredentials[]> {
  const found: CVRCredentials[] = []
  for (const folder of folders) {
    const names = await readdir(folder).catch(() => [])
    for (const name of names.filter((each) => /^autologin.*\.profile$/i.test(each))) {
      const xml = (await readText(join(folder, name))) ?? ''
      found.push(...credentials(xmlText(xml, 'Username'), xmlText(xml, 'AccessKey')))
    }
  }
  return found
}

/** The one sign-in among them (for `username`, when given), or null when there
 *  are several: VRX does not guess which one is meant. */
function theOnly(found: CVRCredentials[], username: string | null): CVRCredentials | null {
  const distinct = new Map(
    found
      .filter((each) => username === null || each.username === username)
      .map((each) => [JSON.stringify(each), each])
  )
  const [first = null] = distinct.values()
  return distinct.size === 1 ? first : null
}

/**
 * Find the ChilloutVR sign-in saved on this computer: in the game's own
 * profile files, else in CVRX's. Only reads, and returns null unless there is
 * exactly one to choose; several are narrowed to the account CVRX has active.
 */
export async function importCvrSession(
  paths: CvrSessionImportPaths
): Promise<CVRCredentials | null> {
  const cvrxFolder = join(paths.appDataPath, 'CVRX', 'CVRConfigs')
  const [config, saved] = await Promise.all([
    readCvrxFile(join(cvrxFolder, 'config.json')),
    readCvrxFile(join(cvrxFolder, 'credentials.json'))
  ])
  const active = typeof config.ActiveUsername === 'string' ? config.ActiveUsername : null
  const profiles = await Promise.race([
    gameFolders(paths, config.CVRExecutable).then(gameProfiles),
    new Promise<CVRCredentials[]>((resolve) => {
      setTimeout(resolve, GAME_FOLDERS_TIMEOUT_MS, []).unref()
    })
  ])
  const cvrx = Object.values(saved)
    .filter(isRecord)
    .flatMap((each) => credentials(each.Username, each.AccessKey))
  return theOnly(profiles, null) ?? theOnly(profiles, active) ?? theOnly(cvrx, active)
}
