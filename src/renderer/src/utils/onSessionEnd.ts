import type { Platform } from '@shared/types'

/** Calls `run` when a platform's session ends or its account changes. */
export function onSessionEnd(run: (platform: Platform) => void): () => void {
  const accounts = window.vrx.onIdentityBoundary(({ platform }) => run(platform))
  const sessions = window.vrx.onFriendEvent((event) => {
    if (event.type === 'auth-invalidated') run(event.platform)
  })
  return () => {
    accounts()
    sessions()
  }
}
