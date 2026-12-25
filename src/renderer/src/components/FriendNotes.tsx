import { useEffect, useEffectEvent, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { Friend } from '@shared/types'
import { useAccountNote } from '../hooks/useAccountNote'
import { useFriendNote, type NoteField } from '../hooks/useFriendNote'
import { isOverNoteLimit } from '../hooks/useNoteEditor'
import { usePersonNote } from '../hooks/usePersonNote'
import AccountNoteStatus from './AccountNoteStatus'

/** The user's private note about one friend, and the copy on their own account. */
export function FriendNote({
  friend: { platform, platformUserId },
  open
}: {
  friend: Friend
  open: boolean
}): React.JSX.Element {
  const { t } = useTranslation()
  const note = useFriendNote(platform, platformUserId)
  const account = useAccountNote(note, open)
  const line = useRef<HTMLDivElement>(null)
  return (
    <Note label={t('drawer.notes.heading')} note={note} open={open} line={line}>
      <AccountNoteStatus
        platform={platform}
        account={account}
        hasNote={note.saved !== ''}
        isEditing={note.isEditing}
        focusOnPress={line}
      />
    </Note>
  )
}

/** The user's note about a linked person. It stays in VRX. */
export function PersonNote({
  personId,
  open
}: {
  personId: string
  open: boolean
}): React.JSX.Element {
  const { t } = useTranslation()
  return <Note label={t('linking.sharedNotes')} note={usePersonNote(personId)} open={open} />
}

function Note({
  label,
  note,
  open,
  line,
  children
}: {
  label: string
  note: NoteField
  open: boolean
  /** The line under the field, which can take focus. */
  line?: React.Ref<HTMLDivElement>
  /** Shown in it, before the counter. */
  children?: React.ReactNode
}): React.JSX.Element {
  const { t } = useTranslation()
  const field = useRef<HTMLTextAreaElement>(null)
  // Closing, someone else's details and a quit take the field away, perhaps
  // without a blur. A save sent from `beforeunload` still reaches main.
  const save = useEffectEvent(note.onBlur)
  useEffect(() => {
    if (!open) return
    const onQuit = (): void => save()
    window.addEventListener('beforeunload', onQuit)
    return () => {
      window.removeEventListener('beforeunload', onQuit)
      save()
    }
  }, [open])

  const failed = note.loadFailed || note.saveFailed
  // Said instead of a save that main would refuse.
  const isTooLong = !note.loadFailed && isOverNoteLimit(note.value)
  return (
    <div className="flex flex-col gap-[var(--space-1)]">
      <h3 className="text-[10.5px] font-semibold tracking-widest text-[var(--text-dim)] uppercase">
        <label htmlFor="friend-notes">{label}</label>
      </h3>
      <textarea
        ref={field}
        id="friend-notes"
        value={note.value}
        readOnly={!note.isWritable}
        aria-describedby={[
          failed && 'friend-notes-error',
          isTooLong && 'friend-notes-over-limit',
          'friend-notes-counter'
        ]
          .filter(Boolean)
          .join(' ')}
        onChange={(event) => note.setValue(event.target.value)}
        onBlur={note.onBlur}
        maxLength={500}
        rows={4}
        placeholder={t('drawer.notes.placeholder')}
        className="w-full resize-none rounded-control border border-[var(--border)] bg-[var(--control-fill)] px-[var(--space-3)] py-[var(--space-2)] text-[13px] text-[var(--text)] placeholder:text-[var(--text-faint)] read-only:cursor-default read-only:opacity-50 focus:outline-none focus:ring-1 focus:ring-[var(--text-dim)]"
      />
      {failed && (
        <div
          id="friend-notes-error"
          role="alert"
          className="flex items-start gap-[var(--space-2)] rounded-control border px-[var(--space-2)] py-[var(--space-2)] text-[12px] text-[var(--text-dim)]"
          style={{
            borderColor: 'color-mix(in srgb, var(--error) var(--pill-edge-strong), transparent)',
            background: 'color-mix(in srgb, var(--error) 10%, transparent)'
          }}
        >
          <span aria-hidden="true" className="font-bold text-[var(--error)]">
            !
          </span>
          <p className="min-w-0 flex-1">
            {t(note.loadFailed ? 'drawer.notes.loadFailed' : 'drawer.notes.saveFailed')}
          </p>
          <button
            type="button"
            onClick={() => {
              // The button goes once it worked: focus waits in the field.
              field.current?.focus()
              if (note.loadFailed) note.retryLoad()
              else note.retry()
            }}
            className="shrink-0 rounded-pill px-[var(--space-1)] font-semibold text-[var(--text)] hover:bg-[var(--surface-hover)] focus:outline-none focus:ring-1 focus:ring-[var(--text-dim)]"
          >
            {t('common.retry')}
          </button>
        </div>
      )}
      {isTooLong && (
        <p id="friend-notes-over-limit" className="text-[12px] text-[var(--text-dim)]">
          {t('drawer.notes.overLimit')}
        </p>
      )}
      <div
        ref={line}
        tabIndex={-1}
        className="flex flex-wrap items-baseline gap-x-[var(--space-2)] gap-y-[var(--space-1)] rounded-control focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--text-dim)]"
      >
        {children}
        {/* Described by the field, not live: a live counter would speak on
            every keystroke. */}
        <span
          id="friend-notes-counter"
          className="ml-auto shrink-0 text-right text-[11px] text-[var(--text-dim)]"
        >
          {t('drawer.notes.counter', { current: note.value.length })}
        </span>
      </div>
    </div>
  )
}
