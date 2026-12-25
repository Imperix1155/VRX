import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { InboxItem } from '@shared/inbox'
import { asTranslate } from '../i18n/translate'
import { useFriend } from '../queries/friends'
import { inboxActionText, relativeInboxTime } from '../utils/inbox'

/** Ages move on once a minute while a row shows; no data is read. */
const AGE_TICK_MS = 60_000

/** What a row about an inbox item says, on the Inbox page and the Dashboard alike. */
export function useInboxRow(item: InboxItem): {
  /** A friend's name and picture as they are now, else the name that came with it. */
  name: string
  pictureUrl: string | null
  /** "Invited you to The Black Cat" */
  action: string
  /** "5 minutes ago" */
  age: string
} {
  const { t, i18n } = useTranslation()
  const sender = useFriend(item.platform, item.senderId)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), AGE_TICK_MS)
    return () => window.clearInterval(timer)
  }, [])
  return {
    name: sender?.displayName ?? item.senderName ?? t('inbox.someone'),
    pictureUrl: sender?.avatarUrl ?? null,
    action: inboxActionText(item, asTranslate(t)),
    age: relativeInboxTime(item.receivedAt, now, i18n.language) ?? t('inbox.justNow')
  }
}
