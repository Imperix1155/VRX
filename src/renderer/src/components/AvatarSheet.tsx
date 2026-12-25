import { useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { AvatarItem, AvatarSwitchResult } from '@shared/avatarLibrary'
import { PLATFORM_NAMES } from '@shared/types'
import { useSignedInAccount } from '../queries/auth'
import { useAvatarDetails, useSwitchAvatar } from '../queries/avatarLibrary'
import { failureOf } from '../queries/queryClient'
import BottomSheet from './BottomSheet'
import PlatformPill from './PlatformPill'
import SheetBanner from './SheetBanner'
import { SheetAbout } from './SheetFacts'

type SwitchFailure = Exclude<AvatarSwitchResult, { ok: true }>['reason']

/** Quoted literals keep the locale parity scan aware of each reason's copy. */
const SWITCH_FAILURE_KEYS: Record<SwitchFailure | 'failed', string> = {
  cooldown: 'avatars.switchFailed.cooldown',
  'rate-limited': 'common.slowDown',
  'switch-failed': 'avatars.switchFailed.switch-failed',
  failed: 'avatars.switchFailed.switch-failed',
  'not-authenticated': 'avatars.switchFailed.not-authenticated',
  'unknown-avatar': 'avatars.switchFailed.unknown-avatar'
}

/** The sheet of one avatar: its picture, its details and Wear. */
export default function AvatarSheet({
  avatar,
  worn,
  onClose
}: {
  avatar: AvatarItem | null
  /** Those the platforms last said are worn. */
  worn: readonly AvatarItem[]
  onClose: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <BottomSheet
      item={avatar}
      itemKey={({ platform, avatarId }) => `${platform}:${avatarId}`}
      label={({ platform, name }) =>
        t('avatars.sheet.aria', { name, platform: PLATFORM_NAMES[platform] })
      }
      onClose={onClose}
    >
      {(shown, expanded) => (
        <AvatarDetails
          avatar={shown}
          worn={worn.some(
            ({ platform, avatarId }) => platform === shown.platform && avatarId === shown.avatarId
          )}
          expanded={expanded}
        />
      )}
    </BottomSheet>
  )
}

function AvatarDetails({
  avatar,
  worn,
  expanded
}: {
  avatar: AvatarItem
  worn: boolean
  expanded: boolean
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const platform = PLATFORM_NAMES[avatar.platform]
  const accountId = useSignedInAccount(avatar.platform)
  const details = useAvatarDetails(avatar.platform, avatar.avatarId)
  const shown = details.data?.ok ? details.data.avatar : avatar
  const wear = useSwitchAvatar()
  const failure = failureOf(wear.data, wear.error)
  // "You're wearing this" takes the place of Wear, and its keyboard focus.
  const wornLine = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    if (worn && document.activeElement === document.body)
      wornLine.current?.focus({ preventScroll: true })
  }, [worn])

  const notShown = t('common.notShown')
  const date = (value: string | null): string =>
    value === null
      ? notShown
      : new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' }).format(new Date(value))
  return (
    <>
      <SheetBanner
        picture={{ url: shown.imageUrl, rendition: 'picture' }}
        hasFace
        height={expanded ? 'h-[300px]' : 'h-[150px]'}
        title={shown.name}
        pills={[<PlatformPill key="platform" platform={avatar.platform} />]}
        action={
          worn ? (
            <span
              ref={wornLine}
              tabIndex={-1}
              className="block rounded-control border border-[var(--border)] px-[var(--space-4)] py-[var(--space-2)] text-sm font-semibold text-[var(--text)] outline-none"
            >
              {/* A check, so the state does not read as a button. */}
              <span aria-hidden="true">✓ </span>
              {t('avatars.sheet.wornNow')}
            </span>
          ) : (
            <button
              type="button"
              onClick={() => {
                if (accountId !== null && !wear.isPending) wear.mutate({ avatar, accountId })
              }}
              // Not `disabled`, which would drop keyboard focus while it works.
              aria-disabled={wear.isPending || accountId === null}
              aria-label={t('avatars.sheet.wearAria', { name: shown.name, platform })}
              className="rounded-control border border-[var(--control-active-border)] bg-[var(--control-fill-hover)] px-[var(--space-4)] py-[var(--space-2)] text-sm font-semibold text-[var(--text)] hover:brightness-110 active:brightness-95 focus:outline-none focus:ring-1 focus:ring-[var(--text-dim)] aria-disabled:cursor-default aria-disabled:opacity-60 motion-safe:transition-[filter]"
            >
              {wear.isPending ? t('avatars.sheet.switching') : t('avatars.sheet.wear')}
            </button>
          )
        }
        status={
          failure !== null
            ? t(SWITCH_FAILURE_KEYS[failure], { platform })
            : wear.isSuccess
              ? t('avatars.sheet.switched', { platform })
              : ''
        }
      />
      <SheetAbout
        description={shown.description}
        // Only next to Wear: the worn avatar has nothing to change.
        hint={worn ? undefined : t('avatars.sheet.wearHint', { platform })}
        facts={[
          { label: t('avatars.details.creator'), value: shown.authorName ?? notShown },
          {
            label: t('avatars.details.visibility'),
            value:
              shown.visibility === 'public'
                ? t('avatars.details.public')
                : shown.visibility === 'private'
                  ? t('avatars.details.private')
                  : notShown
          },
          { label: t('avatars.details.uploaded'), value: date(shown.createdAt) },
          { label: t('avatars.details.updated'), value: date(shown.updatedAt) },
          // For anyone who shares it or looks it up.
          ...(expanded
            ? [{ label: t('avatars.details.avatarId'), value: shown.avatarId, mono: true }]
            : [])
        ]}
        note={
          details.isFetching && details.isPending
            ? t('avatars.sheet.detailsLoading')
            : failureOf(details.data, details.error) !== null
              ? t('avatars.sheet.detailsError')
              : undefined
        }
        isShort={!expanded}
      />
    </>
  )
}
