import { join } from 'node:path'

/** Where Steam keeps its files on Linux: on its own, and as a Flatpak. */
export function linuxSteamFolders(home: string): string[] {
  return [
    join(home, '.local', 'share', 'Steam'),
    join(home, '.steam', 'steam'),
    join(home, '.var', 'app', 'com.valvesoftware.Steam', '.local', 'share', 'Steam')
  ]
}
