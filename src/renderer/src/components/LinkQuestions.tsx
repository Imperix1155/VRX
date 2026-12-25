import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { LinkedProfile } from '@shared/linkedProfiles'
import { PLATFORM_NAMES, PLATFORMS, type Friend, type Platform } from '@shared/types'
import { usePersonNote } from '../hooks/usePersonNote'
import SmallButton from './SmallButton'

const BOX = 'rounded-control border p-[var(--space-3)] text-[13px] text-[var(--text-dim)]'
const WARNING_STYLE = {
  borderColor: 'color-mix(in srgb, var(--error) var(--pill-edge-strong), transparent)',
  background: 'color-mix(in srgb, var(--error) 10%, transparent)'
}
const SMALL_HEADING = 'text-[11px] font-semibold uppercase tracking-wide text-[var(--text-dim)]'

interface QuestionProps {
  /** The name of a linked person's account on that platform. */
  nameOf: (person: LinkedProfile, platform: Platform) => string
  /** While the answer is being saved. */
  busy: boolean
  onBack: () => void
  onClose: () => void
}

/** Two friends are to become one person, in place of any link they have. */
export function LinkQuestion({
  pair,
  startedOn,
  people,
  onLink,
  ...question
}: QuestionProps & {
  pair: Record<Platform, Friend>
  /** Where the friend is whom the user started from. */
  startedOn: Platform
  people: readonly LinkedProfile[]
  onLink: (preferredPlatform: Platform) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const { nameOf } = question
  const [preferred, setPreferred] = useState(startedOn)
  const isInPair = ({ friendIds }: LinkedProfile, platform: Platform): boolean =>
    friendIds[platform] === pair[platform].platformUserId
  const replaced = people.filter((person) => PLATFORMS.some((on) => isInPair(person, on)))
  const isReplacing = replaced.length > 0
  return (
    <Question
      {...question}
      consent={isReplacing ? t('linking.confirm.replace.acknowledge') : undefined}
      action={t(
        isReplacing ? 'linking.confirm.replace.submit' : 'linking.confirm.replace.linkSubmit'
      )}
      onSubmit={() => onLink(preferred)}
    >
      <p className="text-[13px] text-[var(--text-dim)]">{t('linking.confirm.replace.question')}</p>
      <div
        className={`${BOX} flex flex-col gap-[var(--space-2)]`}
        style={isReplacing ? WARNING_STYLE : undefined}
      >
        {isReplacing && (
          <>
            <strong className="text-[var(--text)]">
              {t('linking.confirm.replace.warningTitle')}
            </strong>
            <ul className="list-disc space-y-[var(--space-2)] pl-[var(--space-4)]">
              {replaced.map((person) => (
                <li key={person.id}>
                  <PairNames
                    first={nameOf(person, 'vrchat')}
                    second={nameOf(person, 'chilloutvr')}
                  />
                  <span className="block">{t('linking.confirm.replace.oldPairEffect')}</span>
                </li>
              ))}
            </ul>
          </>
        )}
        <p>{t('linking.confirm.replace.accountNotes')}</p>
        <p>{t('linking.confirm.replace.blankNote')}</p>
        {isReplacing && <p>{t('linking.confirm.replace.saveWarning')}</p>}
      </div>
      <div
        role="group"
        aria-label={t('linking.confirm.replace.newPairLabel')}
        className="rounded-control border border-[var(--border)] p-[var(--space-3)]"
      >
        <p className={SMALL_HEADING}>{t('linking.confirm.replace.newPairLabel')}</p>
        <p className="mt-[var(--space-1)] text-[13px]">
          <PairNames first={pair.vrchat.displayName} second={pair.chilloutvr.displayName} />
        </p>
      </div>
      {isReplacing && (
        <ul
          aria-label={t('linking.confirm.replace.unlinkedLabel')}
          className="list-disc space-y-[var(--space-1)] pl-[var(--space-4)] text-[13px] text-[var(--text-dim)]"
        >
          {replaced.flatMap((person) =>
            PLATFORMS.filter((on) => !isInPair(person, on)).map((on) => (
              <li key={`${person.id}:${on}`}>
                {t('linking.confirm.replace.unlinkedEffect', { name: nameOf(person, on) })}
              </li>
            ))
          )}
        </ul>
      )}
      {replaced.map((person) => (
        <SharedNote key={person.id} person={person} />
      ))}
      <fieldset className="space-y-[var(--space-2)]" role="radiogroup">
        <legend className="text-[13px] font-semibold text-[var(--text)]">
          {t('linking.confirm.preferred.label')}
        </legend>
        <p className="text-[12px] text-[var(--text-dim)]">{t('linking.confirm.preferred.help')}</p>
        <div className="flex gap-[var(--space-2)]">
          {PLATFORMS.map((platform) => (
            <label
              key={platform}
              className="flex items-center gap-[var(--space-1)] rounded-control border border-[var(--border)] px-[var(--space-3)] py-[var(--space-2)] text-[12px] text-[var(--text)]"
            >
              <input
                type="radio"
                name="link-preferred-platform"
                value={platform}
                checked={preferred === platform}
                disabled={question.busy}
                onChange={() => setPreferred(platform)}
              />
              {PLATFORM_NAMES[platform]}
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <p className={SMALL_HEADING}>{t('linking.confirm.combinedName')}</p>
        <strong className="text-[14px] text-[var(--text)]">{pair[preferred].displayName}</strong>
        <p className="mt-[var(--space-1)] text-[12px] text-[var(--text-dim)]">
          {t('linking.confirm.combinedHelp')}
        </p>
      </div>
    </Question>
  )
}

/** A linked person is to become two friends again. */
export function UnlinkQuestion({
  person,
  onUnlink,
  ...question
}: QuestionProps & { person: LinkedProfile; onUnlink: () => void }): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <Question
      {...question}
      consent={t('linking.confirm.unlink.acknowledge')}
      action={t('linking.confirm.unlink.submit')}
      onSubmit={onUnlink}
    >
      <p className="text-[13px]">
        <PairNames
          first={question.nameOf(person, 'vrchat')}
          second={question.nameOf(person, 'chilloutvr')}
        />
      </p>
      <div className={`${BOX} flex flex-col gap-[var(--space-2)]`} style={WARNING_STYLE}>
        <p>{t('linking.confirm.unlink.warning')}</p>
        <p>{t('linking.confirm.unlink.accountNotes')}</p>
      </div>
      <SharedNote person={person} />
    </Question>
  )
}

function Question({
  busy,
  consent,
  action,
  onSubmit,
  onBack,
  onClose,
  children
}: Omit<QuestionProps, 'nameOf'> & {
  /** What the user has to tick first, when something is deleted. */
  consent?: string
  action: string
  onSubmit: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const { t } = useTranslation()
  const [agreed, setAgreed] = useState(false)
  return (
    <div className="flex flex-col gap-[var(--space-4)]">
      {children}
      {consent && (
        <label className="flex items-start gap-[var(--space-2)] text-[13px] text-[var(--text)]">
          <input
            type="checkbox"
            checked={agreed}
            disabled={busy}
            onChange={(event) => setAgreed(event.target.checked)}
          />
          {consent}
        </label>
      )}
      <div className="flex justify-end gap-[var(--space-2)]">
        <SmallButton disabled={busy} onClick={onBack}>
          {t('common.back')}
        </SmallButton>
        <SmallButton disabled={busy} onClick={onClose}>
          {t('common.cancel')}
        </SmallButton>
        <SmallButton
          className="font-semibold"
          disabled={busy || (consent !== undefined && !agreed)}
          onClick={onSubmit}
        >
          {busy ? t('common.saving') : action}
        </SmallButton>
      </div>
    </div>
  )
}

function PairNames({ first, second }: { first: string; second: string }): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <span className="text-[var(--text)]">
      {t('linking.confirm.replace.oldPair', { first, second })}
    </span>
  )
}

/** The note that goes with a link, as typed: also when it is not saved. */
function SharedNote({ person }: { person: LinkedProfile }): React.JSX.Element {
  const { t } = useTranslation()
  const { value } = usePersonNote(person.id)
  return (
    <details open className="rounded-control border border-[var(--border)] p-[var(--space-2)]">
      <summary className="cursor-pointer text-[12px] text-[var(--text-dim)]">
        {t('linking.confirm.sharedNote.summary', { name: person.customName ?? person.defaultName })}
      </summary>
      <p className="mt-[var(--space-2)] whitespace-pre-wrap text-[13px] text-[var(--text)]">
        {value || t('linking.confirm.sharedNote.empty')}
      </p>
    </details>
  )
}
