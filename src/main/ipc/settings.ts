import { z } from 'zod'
import { isRecord } from '@shared/isRecord'
import type { Settings } from '@shared/settings'
import { settingsStore } from '../services/settings'
import { handle } from './handle'
import { nothing } from './schemas'

/** Any object: the store checks every value. */
const saveRequest = z.strictObject({ patch: z.custom<Partial<Settings>>(isRecord) })

/**
 * Settings channels (VRX-184). `save-settings` settles when the file has the
 * change, and rejects when it cannot.
 */
export function registerSettingsHandlers(): void {
  handle('get-settings', nothing, () => settingsStore.forWindow())
  handle('save-settings', saveRequest, ({ patch }) => settingsStore.save(patch))
}
