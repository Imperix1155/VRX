import type { JoinMode } from '@shared/types'
import { isCvrInstanceId } from '@shared/platformIds'

/** Build the documented ChilloutVR deep link, or null for any malformed id. */
export function buildCvrJoinUrl(instanceId: string, mode: JoinMode): string | null {
  if (!isCvrInstanceId(instanceId)) return null
  return `chilloutvr://instance/join?instanceId=${encodeURIComponent(instanceId)}&startInVR=${mode === 'vr'}`
}
