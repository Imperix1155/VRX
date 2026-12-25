import { useTranslation } from 'react-i18next'
import type { PersonAction } from '@shared/personActions'
import { PLATFORM_NAMES, type Platform } from '@shared/types'
import { PERSON_ACTION_KEYS } from '../utils/personActions'
import Button from './Button'

export type FriendRequestAction = Extract<PersonAction, 'accept' | 'decline' | 'add'>

const ARIA_KEYS: Record<FriendRequestAction, string> = {
  accept: 'personActions.aria.accept',
  decline: 'personActions.aria.decline',
  add: 'personActions.aria.add'
}

/** Accept and Decline on someone's friend request, or Add friend. */
export default function FriendRequestButtons({
  platform,
  name,
  actions,
  sending,
  onPress
}: {
  platform: Platform
  name: string
  actions: readonly FriendRequestAction[]
  /** What is on its way for this person: the buttons wait for it. */
  sending: PersonAction | null
  onPress: (action: FriendRequestAction) => void
}): React.JSX.Element[] {
  const { t } = useTranslation()
  return actions.map((action) => (
    <Button
      key={action}
      look={action === 'decline' ? 'plain' : 'confirm'}
      size="small"
      aria-disabled={sending !== null || undefined}
      aria-label={t(ARIA_KEYS[action], { name, platform: PLATFORM_NAMES[platform] })}
      onClick={() => onPress(action)}
    >
      {t(sending === action ? 'common.sending' : PERSON_ACTION_KEYS[action])}
    </Button>
  ))
}
