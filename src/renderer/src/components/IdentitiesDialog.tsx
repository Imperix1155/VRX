import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { LinkChange, LinkedProfile, LinkFailure, LinkPatch } from '@shared/linkedProfiles'
import { PLATFORM_NAMES, PLATFORMS, type Friend, type Platform } from '@shared/types'
import { isRosterPlaceholder, useFriends } from '../queries/friends'
import { changeLinkedProfile, useLinkedProfiles } from '../queries/linkedProfiles'
import { failureOf } from '../queries/queryClient'
import {
  nameFor,
  targetOf,
  type ProfileTarget,
  type ResolvedProfile
} from '../utils/projectLinkedFriends'
import { Avatar } from './Avatar'
import Dialog from './Dialog'
import LinkedProfilesLoadError from './LinkedProfilesLoadError'
import LinkPicker from './LinkPicker'
import { LinkQuestion, UnlinkQuestion } from './LinkQuestions'
import PlatformPill from './PlatformPill'
import SmallButton from './SmallButton'

const FAILURE_TEXT: Record<LinkFailure, string> = {
  unavailable: 'linking.manage.linkNeedsBoth',
  failed: 'linking.manage.failed',
  'rate-limited': 'linking.manage.rateLimited'
}
const OTHER: Record<Platform, Platform> = { vrchat: 'chilloutvr', chilloutvr: 'vrchat' }
const FIELD =
  'w-full rounded-control border border-[var(--border)] bg-[var(--control-fill)] px-[var(--space-2-5)] py-[var(--space-2)] text-[13px] text-[var(--text)]'

/**
 * Links a friend to their account on the other platform, and changes or ends
 * such a link (DESIGN.md §10). Every step shows what is known now. Once a
 * friend it needs has left the friends list, the step before it is back.
 */
export default function IdentitiesDialog({
  selection,
  onNavigate,
  onClose
}: {
  /** The friend details it was opened from. */
  selection: ResolvedProfile
  onNavigate: (target: ProfileTarget) => void
  onClose: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const { person, combined, header } = selection
  const links = useLinkedProfiles()
  const people = links.data ?? []
  const lists = { vrchat: useFriends('vrchat'), chilloutvr: useFriends('chilloutvr') }
  const find = (platform: Platform, id?: string | null): Friend | undefined =>
    lists[platform].data?.find(({ platformUserId }) => platformUserId === id)
  /** Whether that platform's friends are known, to choose one. */
  const canChoose = (platform: Platform): boolean =>
    lists[platform].data !== undefined && !isRosterPlaceholder(lists[platform])

  // `on` is the platform to choose a friend on, `friendId` the one chosen.
  const [step, setStep] = useState<{ on?: Platform; friendId?: string; unlink?: true }>({})
  const client = useQueryClient()
  const change = useMutation({
    mutationFn: (next: LinkChange) => changeLinkedProfile(client, next)
  })
  const busy = change.isPending
  const failure = failureOf(change.data, change.error)
  const save = (next: LinkChange, onSaved?: () => void): void =>
    change.mutate(next, { onSuccess: ({ ok }) => ok && onSaved?.() })
  const goTo = (next: typeof step): void => {
    change.reset()
    setStep(next)
  }
  const show = (friend: Friend, alone: boolean): void => {
    onNavigate(targetOf(friend, alone))
    onClose()
  }

  const { on, friendId, unlink } = step
  const kept = on && (person ? find(OTHER[on], person.friendIds[OTHER[on]]) : header)
  const picked = on && find(on, friendId)
  const question = {
    nameOf: ({ friendIds }: LinkedProfile, platform: Platform): string =>
      find(platform, friendIds[platform])?.displayName ?? t('linking.unavailable'),
    busy,
    onBack: () => goTo({}),
    onClose
  }
  let title = t('linking.identities')
  let content: React.JSX.Element
  if (kept && picked) {
    title = t('linking.manage.linkTitle')
    const [vrchat, chilloutvr] = on === 'vrchat' ? [picked, kept] : [kept, picked]
    content = (
      <LinkQuestion
        {...question}
        pair={{ vrchat, chilloutvr }}
        startedOn={kept.platform}
        people={people}
        onLink={(preferredPlatform) => {
          const friendIds = {
            vrchat: vrchat.platformUserId,
            chilloutvr: chilloutvr.platformUserId
          }
          save({ kind: 'link', friendIds, preferredPlatform }, () => show(kept, false))
        }}
      />
    )
  } else if (on && kept) {
    title = t('linking.manage.link')
    content = (
      <LinkPicker
        platform={on}
        // Not the one they are linked to already.
        friends={(lists[on].data ?? []).filter(
          ({ platformUserId }) => platformUserId !== person?.friendIds[on]
        )}
        people={people}
        onPick={({ platformUserId }) => goTo({ on, friendId: platformUserId })}
        onBack={question.onBack}
      />
    )
  } else if (person && unlink) {
    title = t('linking.manage.unlinkTitle')
    content = (
      <UnlinkQuestion
        {...question}
        person={person}
        onUnlink={() => save({ kind: 'unlink', personId: person.id }, () => show(header, false))}
      />
    )
  } else if (person) {
    const accounts = PLATFORMS.flatMap(
      (platform) => find(platform, person.friendIds[platform]) ?? []
    )
    const accountOn = (platform: Platform): Friend | undefined =>
      accounts.find((account) => account.platform === platform)
    content = (
      <div className="flex flex-col gap-[var(--space-3)]">
        {PLATFORMS.map((platform) => {
          const friend = accountOn(platform)
          return (
            <Account key={platform} platform={platform} friend={friend}>
              {/* The details show this account already: View would only close. */}
              {(combined || platform !== header.platform) && (
                <SmallButton
                  disabled={!friend || busy}
                  onClick={() => friend && show(friend, true)}
                >
                  {t('linking.manage.view', { platform: PLATFORM_NAMES[platform] })}
                </SmallButton>
              )}
              <SmallButton
                disabled={!canChoose(platform) || !accountOn(OTHER[platform]) || busy}
                onClick={() => goTo({ on: platform })}
              >
                {t('linking.manage.replace')}
              </SmallButton>
            </Account>
          )
        })}
        <PersonSettings
          person={person}
          name={nameFor(person, accounts)}
          busy={busy}
          onChange={(patch, onSaved) =>
            save({ kind: 'update', personId: person.id, patch }, onSaved)
          }
        />
        <div className="flex flex-wrap justify-end gap-[var(--space-2)]">
          <SmallButton
            className="text-[var(--error)]!"
            disabled={busy}
            onClick={() => goTo({ unlink: true })}
          >
            {t('linking.manage.unlink')}
          </SmallButton>
          <SmallButton disabled={busy} onClick={onClose}>
            {t('common.done')}
          </SmallButton>
        </div>
      </div>
    )
  } else {
    const other = OTHER[header.platform]
    content = (
      <div className="flex flex-col gap-[var(--space-3)]">
        <p className="text-[13px] text-[var(--text-dim)]">{t('linking.manage.intro')}</p>
        <Account platform={header.platform} friend={header} />
        {!canChoose(other) && (
          <p id="identities-link-needs-both" className="text-[12px] text-[var(--text-dim)]">
            {t('linking.manage.linkNeedsBoth')}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-[var(--space-2)]">
          <SmallButton
            // Not before the links are known: the question says what it replaces.
            disabled={!canChoose(other) || !links.data}
            aria-describedby={canChoose(other) ? undefined : 'identities-link-needs-both'}
            onClick={() => goTo({ on: other })}
          >
            {t('linking.manage.link')}
          </SmallButton>
          <SmallButton onClick={onClose}>{t('drawer.close')}</SmallButton>
        </div>
      </div>
    )
  }
  return (
    <Dialog title={title} busy={busy} onClose={onClose}>
      <LinkedProfilesLoadError query={links} />
      {content}
      {failure && (
        <p role="alert" className="mt-[var(--space-3)] text-[13px] text-[var(--error)]">
          {t(FAILURE_TEXT[failure])}
        </p>
      )}
    </Dialog>
  )
}

function Account({
  platform,
  friend,
  children
}: {
  platform: Platform
  /** Undefined for a linked account that is not on the friends list now. */
  friend: Friend | undefined
  children?: React.ReactNode
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-[var(--space-2)] rounded-[12px] border border-[var(--border)] p-[var(--space-3)]">
      <div className="flex items-center gap-[var(--space-2-5)]">
        {friend && <Avatar friend={friend} variant="row" />}
        <strong className="min-w-0 flex-1 break-words text-[14px]">
          {friend?.displayName ?? t('linking.unavailable')}
        </strong>
        <PlatformPill platform={platform} />
      </div>
      {!friend && (
        <p className="text-[12px] text-[var(--text-dim)]">{t('linking.manage.stillLinked')}</p>
      )}
      {children ? <div className="flex flex-wrap gap-[var(--space-2)]">{children}</div> : null}
    </div>
  )
}

/** What the user can set about a linked person. */
function PersonSettings({
  person,
  name,
  busy,
  onChange
}: {
  person: LinkedProfile
  /** The name VRX uses for them now. */
  name: string
  busy: boolean
  onChange: (patch: LinkPatch, onSaved?: () => void) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const [typed, setTyped] = useState<string | null>(null)
  const shown = typed ?? name
  const saveName = (customName: string | null): void =>
    // Text typed after the press stays in the field.
    onChange({ customName }, () => setTyped((now) => (now === typed ? null : now)))
  return (
    <>
      <label className="text-[12px] text-[var(--text-dim)]">
        {t('linking.manage.name')}
        <input
          type="text"
          maxLength={256}
          className={FIELD}
          value={shown}
          onChange={(event) => setTyped(event.target.value)}
        />
      </label>
      <div className="flex gap-[var(--space-2)]">
        <SmallButton disabled={busy || !shown.trim()} onClick={() => saveName(shown.trim())}>
          {t('linking.manage.saveName')}
        </SmallButton>
        <SmallButton disabled={busy} onClick={() => saveName(null)}>
          {t('linking.manage.platformName')}
        </SmallButton>
      </div>
      <p className="text-[12px] text-[var(--text-dim)]">{t('linking.manage.localName')}</p>
      <label className="text-[12px] text-[var(--text-dim)]">
        {t('linking.manage.preferred')}
        <select
          className={FIELD}
          value={person.preferredPlatform}
          disabled={busy}
          onChange={(event) => onChange({ preferredPlatform: event.target.value as Platform })}
        >
          {PLATFORMS.map((platform) => (
            <option key={platform} value={platform}>
              {PLATFORM_NAMES[platform]}
            </option>
          ))}
        </select>
      </label>
      <p className="text-[12px] text-[var(--text-dim)]">{t('linking.manage.tie')}</p>
      <label className="flex items-start gap-[var(--space-2)] text-[12px]">
        <input
          type="checkbox"
          checked={person.pictureMode === 'merged'}
          disabled={busy}
          onChange={(event) =>
            onChange({ pictureMode: event.target.checked ? 'merged' : 'preferred' })
          }
        />
        {t('linking.manage.merged')}
      </label>
    </>
  )
}
