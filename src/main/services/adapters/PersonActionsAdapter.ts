import type { PersonAction } from '@shared/personActions'
import type { LeasedAdapter } from './IPlatformAdapter'

/** Who an action is about. */
export interface ActionTarget {
  userId: string
  /** Accept and decline: the platform's own record of their friend request. */
  requestId: string | null
}

/** The only writes about another person: one press, sent once. */
export interface PersonActionsAdapter extends LeasedAdapter {
  /** False while no action could leave (ChilloutVR: the live connection is closed). */
  canAct(): boolean
  act(action: PersonAction, target: ActionTarget, lease: AbortSignal): Promise<void>
}

/** The platform said no: already answered, not allowed, or nobody it knows. */
export class ActionRefusedError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, { cause })
    this.name = 'ActionRefusedError'
  }
}
