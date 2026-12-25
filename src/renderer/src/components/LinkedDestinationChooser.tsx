import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { isFriendJoinable } from '@shared/joinability'
import { PLATFORM_NAMES, type Friend } from '@shared/types'
import { isWith, useJoinInstance } from '../hooks/useJoinInstance'
import { useSettingsStore } from '../stores/settings'
import { instancePillFor } from '../utils/instancePill'
import { inPlatformOrder } from '../utils/platformOrder'
import { policySpaceFor } from '../utils/instancePolicySpace'
import InstancePill from './InstancePill'
import JoinButton from './JoinButton'
import LinkedDialog from './LinkedDialog'
import PolicySpacePill from './PolicySpacePill'

/** Which account of a linked person to join. */
export default function LinkedDestinationChooser({
  accounts,
  onClose
}: {
  accounts: Friend[]
  onClose: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  // The choice is between the places shown on opening. One whose friend has
  // left stays in view, turned off, so nothing moves under the pointer.
  const [choices] = useState(() => inPlatformOrder(accounts).filter(isFriendJoinable))
  const { join, isJoining, pendingConfirm } = useJoinInstance()
  const { allowJoinInstances, labelScheme } = useSettingsStore((state) => state.settings)
  const busy = isJoining || pendingConfirm !== null

  useEffect(() => {
    if (accounts.length === 0) onClose()
  }, [accounts.length, onClose])

  return (
    <LinkedDialog title={t('linking.chooseDestination')} busy={busy} onClose={onClose}>
      <div className="space-y-[var(--space-3)]">
        {choices.length === 0 ? (
          <p className="text-sm text-[var(--text-dim)]">{t('linking.chooser.none')}</p>
        ) : allowJoinInstances ? null : (
          // Why the buttons below are greyed out, as a single account's Join says it.
          <p className="text-sm text-[var(--text-dim)]">
            {t('friends.joinFailure.joiningDisabled')}
          </p>
        )}
        {choices.map((friend) => {
          const { platform, platformUserId, instance } = friend
          const pill = instancePillFor(instance, labelScheme)
          const here = accounts.some(
            (account) => account.platformUserId === platformUserId && isWith(account, friend)
          )
          return (
            <article
              key={platform}
              className="rounded-control border border-[color-mix(in_srgb,var(--border)_36%,transparent)] p-[var(--space-3)]"
            >
              <div className="flex items-center justify-between gap-[var(--space-2)]">
                <span className="text-sm font-semibold">{PLATFORM_NAMES[platform]}</span>
                <InstancePill label={t(pill.labelKey)} tier={pill.tier} />
              </div>
              <p className="mt-[var(--space-2)] truncate text-sm">
                {instance.worldName ?? t('friends.instance.unknownWorld')}
              </p>
              <div className="mt-[var(--space-2)]">
                <PolicySpacePill space={policySpaceFor(platform, instance)} />
              </div>
              {here ? null : (
                <p className="mt-[var(--space-2)] text-xs text-[var(--text-dim)]">
                  {t('linking.activityChanged')}
                </p>
              )}
              <JoinButton
                className="mt-[var(--space-3)] w-full"
                disabled={busy || !allowJoinInstances || !here}
                onClick={() => {
                  // Closed first, so focus is back on the button that opened
                  // this when the join confirmation takes it over.
                  flushSync(onClose)
                  void join(friend)
                }}
              >
                {t('linking.joinOn', { platform: PLATFORM_NAMES[platform] })}
              </JoinButton>
            </article>
          )
        })}
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-control border border-[var(--border)] px-[var(--space-3)] py-[var(--space-2)] text-[12px] text-[var(--text)] hover:bg-[var(--surface-hover)] focus:outline-none focus:ring-1 focus:ring-[var(--text-dim)] disabled:opacity-50"
          >
            {t('common.cancel')}
          </button>
        </div>
      </div>
    </LinkedDialog>
  )
}
