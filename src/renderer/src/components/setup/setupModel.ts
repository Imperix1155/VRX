import type { AuthState, Platform } from '@shared/types'

/** Shared values for the welcome setup steps and frame. */

export const SETUP_PLATFORMS: readonly Platform[] = ['vrchat', 'chilloutvr']

/** Signed in, or connected but unreachable: the same states that open the
 *  shell (App.tsx), so setup never asks for credentials over a live session. */
export function isAccountReady(state: AuthState | undefined): boolean {
  return state === 'authenticated' || state === 'error'
}

export const SECONDARY_BUTTON =
  'rounded-control border border-[var(--border)] bg-[var(--control-fill)] px-[14px] py-[10px] text-[13px] font-semibold leading-none text-[var(--text)] hover:bg-[var(--control-fill-hover)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--text-dim)] motion-safe:transition-colors cursor-pointer'
