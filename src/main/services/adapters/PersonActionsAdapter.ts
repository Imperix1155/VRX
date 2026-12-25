import type { PersonAction } from '@shared/personActions'
import type { LeasedAdapter, RequestLease } from './RequestLease'

/** Who an action is about. */
export interface ActionTarget {
  userId: string
  /** Accept and decline: the platform's own record of their friend request. */
  requestId: string | null
}

/**
 * The only writes about another person. Each call follows one press and goes out
 * once. `PersonActionsService` owns the lease and passes it to each call, so
 * none lands on another account.
 */
export interface PersonActionsAdapter extends LeasedAdapter {
  /** False while no action could leave (ChilloutVR: the live connection is closed). */
  canAct(): boolean
  act(action: PersonAction, target: ActionTarget, lease: RequestLease): Promise<void>
}

/** The platform said no: already answered, not allowed, or nobody it knows. */
export class ActionRefusedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ActionRefusedError'
  }
}
