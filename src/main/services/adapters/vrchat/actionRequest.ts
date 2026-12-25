import { isInboxId } from '@shared/inbox'
import type { PersonAction } from '@shared/personActions'
import { ActionRefusedError, type ActionTarget } from '../PersonActionsAdapter'

/** One write, below VRChat's API base. */
export interface VrcWrite {
  method: 'POST' | 'PUT' | 'DELETE'
  path: string
  body?: unknown
}

/** What VRX sends for each action, as VRCX does. */
export function vrcActionRequest(
  action: PersonAction,
  { userId, requestId }: ActionTarget
): VrcWrite {
  const person = encodeURIComponent(userId)
  const block = { moderated: userId, type: 'block' }
  switch (action) {
    case 'accept':
    case 'decline': {
      if (!isInboxId(requestId)) throw new ActionRefusedError('Invalid VRChat notification id')
      const answer = action === 'accept' ? 'accept' : 'hide'
      const notification = encodeURIComponent(requestId)
      return { method: 'PUT', path: `/auth/user/notifications/${notification}/${answer}` }
    }
    case 'add':
      return { method: 'POST', path: `/user/${person}/friendRequest` }
    case 'unfriend':
      return { method: 'DELETE', path: `/auth/user/friends/${person}` }
    case 'block':
      return { method: 'POST', path: '/auth/user/playermoderations', body: block }
    case 'unblock':
      return { method: 'PUT', path: '/auth/user/unplayermoderate', body: block }
  }
}
