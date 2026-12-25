import { z } from 'zod'
import { linkPatchSchema, type LinkGraphStore } from '../services/linkGraphStore'
import { handle } from './handle'
import { nothing, platform, platformId } from './schemas'

const change = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('link'),
    friendIds: z.strictObject({ vrchat: platformId, chilloutvr: platformId }),
    preferredPlatform: platform
  }),
  z.strictObject({ kind: z.literal('update'), personId: platformId, patch: linkPatchSchema }),
  z.strictObject({ kind: z.literal('unlink'), personId: platformId })
])

/** Linked friends. Local to VRX: nothing here reaches a platform. */
export function registerLinksHandlers(links: Pick<LinkGraphStore, 'list' | 'apply'>): void {
  handle('get-linked-profiles', nothing, () => links.list())
  handle('change-linked-profile', change, (asked) => links.apply(asked))
}
