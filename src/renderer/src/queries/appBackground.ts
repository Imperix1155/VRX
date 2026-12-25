import { useQuery, type QueryClient, type UseQueryResult } from '@tanstack/react-query'
import type { AppBackgroundResult } from '@shared/ipc'

/** Installation-wide, never persisted (only the friends namespace is). */
export const appBackgroundKey = ['app-background'] as const

/** The user's own background picture as a `data:` URL, read once from main. */
export function useAppBackground(): UseQueryResult<string | null, Error> {
  return useQuery({
    queryKey: appBackgroundKey,
    queryFn: () => window.vrx.getAppBackground()
  })
}

/** Open main's picture dialog and adopt the kept copy. Bridge failures read as `unreadable`. */
export async function chooseAppBackground(client: QueryClient): Promise<AppBackgroundResult> {
  let result: AppBackgroundResult
  try {
    result = await window.vrx.chooseAppBackground()
  } catch {
    return { ok: false, reason: 'unreadable' }
  }
  if (result.ok) client.setQueryData(appBackgroundKey, result.dataUrl)
  return result
}

/** Forget the picture. Resolves false when main could not remove it. */
export async function clearAppBackground(client: QueryClient): Promise<boolean> {
  try {
    await window.vrx.clearAppBackground()
  } catch {
    return false
  }
  client.setQueryData(appBackgroundKey, null)
  return true
}
