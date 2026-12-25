import type { Platform } from './types'

/** One person: a VRChat friend and a ChilloutVR friend whom the user linked. */
export interface LinkedProfile {
  id: string
  /** Null on a platform where the account that has this friend is not signed in. */
  friendIds: Record<Platform, string | null>
  /** The name the user gave them in VRX. */
  customName: string | null
  /** The name VRX last saw on the preferred platform, for while it can't see one. */
  defaultName: string
  preferredPlatform: Platform
  pictureMode: 'preferred' | 'merged'
  sharedNote: string
}

/** What the user can change about a linked person. */
export type LinkPatch = Partial<
  Pick<LinkedProfile, 'customName' | 'preferredPlatform' | 'pictureMode' | 'sharedNote'>
>

export type LinkChange =
  /** Takes the place of every link either friend had. */
  | { kind: 'link'; friendIds: Record<Platform, string>; preferredPlatform: Platform }
  | { kind: 'update'; personId: string; patch: LinkPatch }
  | { kind: 'unlink'; personId: string }

/** `unavailable`: a link needs both platforms signed in. */
export type LinkFailure = 'unavailable' | 'failed' | 'rate-limited'

/** Everyone linked after the change, or why nothing changed. */
export type LinkResult = { ok: true; people: LinkedProfile[] } | { ok: false; reason: LinkFailure }
