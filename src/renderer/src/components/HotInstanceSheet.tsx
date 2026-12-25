import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isFriendJoinable } from '@shared/joinability'
import { shareLink } from '@shared/shareLinks'
import { useAvatar } from '../hooks/useAvatar'
import { useJoinInstance, JOIN_TEXT } from '../hooks/useJoinInstance'
import { useSettingsStore } from '../stores/settings'
import type { HotInstance } from '../utils/dashboardAggregations'
import { regionLabelKey } from '../utils/exploreFormat'
import { instancePillFor } from '../utils/instancePill'
import { Avatar } from './Avatar'
import BottomSheet from './BottomSheet'
import InstancePill from './InstancePill'
import JoinButton from './JoinButton'
import PlatformPill from './PlatformPill'
import PolicySpacePill from './PolicySpacePill'
import SheetBanner from './SheetBanner'
import { SheetFacts, type SheetFact } from './SheetFacts'
import SmallHeading from './SmallHeading'

/**
 * The sheet of a hot instance (VRX-250; owner-ratified "Banner" design,
 * 2026-08-08): the world's picture, every friend there, the group that hosts
 * it, and Join.
 */
export default function HotInstanceSheet({
  instance,
  onClose
}: {
  instance: HotInstance | null
  onClose: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <BottomSheet
      item={instance}
      // Names the world too: two VRChat worlds can share an instance number.
      itemKey={(hot) => hot.groupKey}
      label={(hot) => hot.instance.worldName ?? t('friends.instance.unknownWorld')}
      onClose={onClose}
    >
      {(hot, expanded) => <HotInstanceDetails hot={hot} expanded={expanded} />}
    </BottomSheet>
  )
}

function HotInstanceDetails({
  hot: { platform, instance, policySpace, members },
  expanded
}: {
  hot: HotInstance
  expanded: boolean
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const labelScheme = useSettingsStore((s) => s.settings.labelScheme)
  const { isJoining, joinFailureFor, join } = useJoinInstance()
  const joinTarget = members.find(isFriendJoinable)
  // Through any member (see HotInstanceCard).
  const joinFailure = joinFailureFor(...members)

  const worldName = instance.worldName ?? t('friends.instance.unknownWorld')
  const pill = instancePillFor(instance, labelScheme)
  const access = t(pill.labelKey)
  const notShown = t('common.notShown')
  const count = (value: number): string => new Intl.NumberFormat(i18n.language).format(value)
  const region = regionLabelKey(platform, instance.region)
  const link = shareLink({
    kind: 'instance',
    platform,
    worldId: instance.worldId,
    instanceId: instance.instanceId
  })
  const facts: SheetFact[] = [
    {
      label: t('hotSheet.more.people'),
      value:
        instance.userCount === null ? notShown : count(Math.max(instance.userCount, members.length))
    },
    { label: t('hotSheet.more.friends'), value: count(members.length) },
    { label: t('hotSheet.more.region'), value: region === null ? notShown : t(region) },
    { label: t('hotSheet.more.access'), value: access },
    {
      label: t('hotSheet.more.group'),
      // isGroup says whether a group hosts it; the name can still be unknown.
      value: instance.isGroup ? (instance.groupName ?? notShown) : t('hotSheet.more.noGroup')
    },
    {
      label: t('hotSheet.more.instanceId'),
      value: instance.instanceId,
      mono: true,
      copyLink:
        link === null
          ? undefined
          : { link, ariaLabel: t('copyLink.instanceAria', { world: worldName }) }
    }
  ]

  return (
    <>
      <SheetBanner
        picture={{ url: instance.thumbnailUrl, rendition: 'picture' }}
        height={expanded ? 'h-[240px]' : 'h-[150px]'}
        title={worldName}
        pills={[
          <InstancePill key="access" label={access} tier={pill.tier} />,
          <PlatformPill key="platform" platform={platform} />
        ]}
        action={
          joinTarget && (
            <JoinButton
              // Not `disabled` while a Join runs: that drops keyboard focus.
              onClick={() => {
                // For the instance, not this friend: the dialog keeps it while anyone is there.
                if (!isJoining) void join(joinTarget, { fromHotInstance: true })
              }}
              aria-disabled={isJoining || undefined}
              aria-label={t('friends.joinAria', {
                name: joinTarget.displayName,
                world: worldName
              })}
            >
              {t('drawer.join')}
            </JoinButton>
          )
        }
        status={joinFailure ? t(JOIN_TEXT[joinFailure]) : ''}
      />

      <div className="flex min-h-0 flex-1 flex-col gap-[var(--space-4)] sm:flex-row sm:justify-between">
        <div className="min-w-0 flex-1">
          <div className="mb-[var(--space-1)]" data-testid="hot-sheet-policy-space">
            <PolicySpacePill space={policySpace} />
          </div>
          <SmallHeading>{t('hotSheet.friendsHereHeading', { count: members.length })}</SmallHeading>
          <div className="flex flex-wrap gap-[var(--space-2)]">
            {members.map((friend) => (
              <div
                key={`${friend.platform}:${friend.platformUserId}`}
                className="inline-flex items-center gap-[var(--space-1)] rounded-[999px] border px-[12px] py-[5px] pl-[6px]"
                style={{ borderColor: 'var(--border)', background: 'var(--control-fill)' }}
              >
                {/* The visible name beside it names the chip; a second
                    accessible name on the picture would repeat it. */}
                <span aria-hidden="true">
                  <Avatar friend={friend} variant="small" />
                </span>
                <span className="truncate text-[12.5px] text-[var(--text)]">
                  {friend.displayName}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="flex shrink-0 flex-col items-end justify-end gap-[var(--space-2)] text-right">
          {instance.isGroup && instance.groupId !== null && instance.groupName !== null ? (
            <GroupCard name={instance.groupName} imageUrl={instance.groupImageUrl} />
          ) : null}
          {/* Expanded, the full ID sits in the details below instead. */}
          {expanded ? null : (
            <code
              className="block max-w-[260px] truncate text-[10.5px] text-[var(--text-faint)]"
              style={{ fontFamily: 'ui-monospace, monospace' }}
              title={instance.instanceId}
              data-testid="hot-sheet-instance-id"
            >
              {instance.instanceId}
            </code>
          )}
        </div>
      </div>

      {expanded ? <SheetFacts heading={t('hotSheet.more.heading')} facts={facts} /> : null}
    </>
  )
}

/** The group that hosts the instance: its picture with its name over it. */
function GroupCard({
  name,
  imageUrl
}: {
  name: string
  imageUrl: string | null
}): React.JSX.Element {
  const { t } = useTranslation()
  const card = useRef<HTMLDivElement>(null)
  const image = useAvatar(imageUrl, card)
  const [broken, setBroken] = useState<string | null>(null)
  const shows = image !== null && image !== broken
  return (
    <div
      ref={card}
      data-testid="hot-sheet-group-card"
      role="img"
      aria-label={t('hotSheet.hostedBy', { group: name })}
      className="relative h-[80px] w-[200px] overflow-hidden rounded-control"
      style={{
        background: shows
          ? undefined
          : 'linear-gradient(135deg, color-mix(in srgb, var(--text) 14%, transparent), color-mix(in srgb, var(--text) 5%, transparent))'
      }}
    >
      {shows ? (
        <>
          <img
            src={image}
            alt=""
            aria-hidden="true"
            className="h-full w-full object-cover"
            style={{ filter: 'var(--hot-sheet-group-image-filter)' }}
            onError={() => setBroken(image)}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{ backgroundImage: 'var(--hot-sheet-banner-scrim)' }}
          />
        </>
      ) : null}
      <div className="absolute inset-x-0 bottom-0 p-[var(--space-2)]">
        <span
          className="block truncate text-[12.5px] font-semibold"
          title={name}
          style={{ color: 'var(--text)', textShadow: 'var(--hot-sheet-banner-title-shadow)' }}
        >
          {name}
        </span>
      </div>
    </div>
  )
}
