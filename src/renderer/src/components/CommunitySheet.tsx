/**
 * CommunitySheet — the bottom sheet a person (Search) or a group (Groups)
 * opens in. The same non-modal sheet as AvatarSheet and HotInstanceSheet:
 * role="dialog" without aria-modal, no focus trap, initial focus on ✕, and
 * Esc, ✕ or a pointerdown outside (not on another tile) closes it. The page
 * restores focus to the opener. VRChat and ChilloutVR share this exact frame;
 * only the platform tint and label differ.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Platform } from '@shared/types'
import { useAvatarImage, type AvatarRendition } from '../hooks/useAvatar'
import { useScrollTopOnShow } from '../hooks/useScrollTopOnShow'
import { useSheetExpansion } from '../hooks/useSheetExpansion'
import { PictureBackedPill } from './CardPictureBackdrop'
import PlatformPill from './PlatformPill'
import SheetGrabBar from './SheetGrabBar'
import { SheetFacts, type SheetFact } from './SheetFacts'
import { PILL_BASE } from '../utils/instancePill'

interface CommunitySheetHeader {
  platform: Platform
  title: string
  /** The banner picture: a group banner, or the person's picture. */
  imageUrl: string | null
  /**
   * Which copy of the banner picture to show. People and group icons keep
   * the copy picked for them (profile icons can be huge); a group's wide
   * banner uses the card-sized `picture` copy its Groups tile already loaded.
   */
  rendition?: AvatarRendition
  /**
   * Shown when the banner is missing or fails to load. A group sheet uses
   * the square icon, the same fallback its tile already draws.
   */
  fallbackImageUrl?: string | null
  fallbackRendition?: AvatarRendition
  ariaLabel: string
  /** Quiet pills beside the platform label ("Friend", "Owner"). */
  tags?: string[]
  /** Shown only once the grab bar expands the sheet (IDs and the like). */
  more?: SheetFact[]
}

interface CommunitySheetProps<T> {
  item: T | null
  itemKey: (item: T) => string
  header: (item: T) => CommunitySheetHeader
  onClose: () => void
  children: (item: T) => React.ReactNode
}

export default function CommunitySheet<T>({
  item,
  itemKey,
  header,
  onClose,
  children
}: CommunitySheetProps<T>): React.JSX.Element {
  const { t } = useTranslation()
  const open = item !== null
  // Retain the last item so the panel doesn't empty mid slide-out.
  const [retained, setRetained] = useState<T | null>(null)
  if (item !== null && item !== retained) setRetained(item)
  const shown = item ?? retained

  const panelRef = useRef<HTMLDivElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  // Expanding gives the full profile or group room to breathe and shows
  // more of the banner picture.
  const expansion = useSheetExpansion({
    open,
    onClose,
    panelRef,
    collapsed: { minHeight: '360px', maxHeight: '72vh' }
  })

  useEffect(() => {
    if (!open) return
    closeButtonRef.current?.focus()
  }, [open])

  // Another person or group, or the same one reopened, starts at the top. The
  // sheet stays mounted between items, so its scroll position would otherwise
  // carry over and show the next one scrolled past its banner and name.
  const shownKey = shown === null ? null : itemKey(shown)
  const scrollRef = useScrollTopOnShow(open, shownKey)

  useEffect(() => {
    if (!open) return
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') onClose()
    }
    function onPointerDown(event: PointerEvent): void {
      const target = event.target
      if (!(target instanceof Element)) return
      if (panelRef.current?.contains(target)) return
      if (target.closest('[data-community-sheet-opener]')) return
      onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [open, onClose])

  if (shown === null) return <div inert aria-hidden />
  const head = header(shown)

  return (
    <div inert={!open} aria-hidden={!open}>
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed inset-y-0 left-[var(--content-inset-left)] right-[var(--content-inset-right)] z-40 bg-[var(--scrim-soft)] motion-safe:transition-opacity motion-safe:duration-[220ms] ${
          open ? 'opacity-100' : 'opacity-0'
        }`}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-label={head.ariaLabel}
        data-community-sheet=""
        data-sheet-expanded={expansion.expanded ? '' : undefined}
        className={`glass-sheet [--glass-clip-radius:var(--radius-panel)_var(--radius-panel)_0_0] fixed bottom-0 left-[var(--content-inset-left)] right-[var(--content-inset-right)] z-50 flex flex-col motion-safe:transition-[translate,min-height,max-height] motion-safe:duration-[220ms] motion-safe:ease-[cubic-bezier(0.32,0.72,0.29,1)] ${
          open ? 'translate-y-0' : 'translate-y-full'
        }`}
        style={{
          backgroundImage: 'var(--glass-bg)',
          borderTopLeftRadius: 'var(--radius-panel)',
          borderTopRightRadius: 'var(--radius-panel)',
          borderTop: '1px solid var(--glass-border)',
          boxShadow: 'var(--hot-sheet-shadow)',
          ...expansion.panelStyle
        }}
      >
        <SheetCloseButton buttonRef={closeButtonRef} onClose={onClose} />
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-t-[var(--radius-panel)]">
          <SheetGrabBar expansion={expansion} />
          <div
            ref={scrollRef}
            className="flex min-h-0 flex-1 flex-col gap-[var(--space-4)] overflow-y-auto px-[var(--space-2)] py-[var(--space-4)]"
          >
            {/* A new item starts with a fresh banner and fresh disclosures. */}
            <SheetBanner key={shownKey} header={head} tall={expansion.expanded} />
            <div key={`body:${shownKey}`}>{children(shown)}</div>
            {expansion.expanded && head.more !== undefined && head.more.length > 0 ? (
              <SheetFacts heading={t('sheet.moreHeading')} facts={head.more} />
            ) : null}
          </div>
        </div>
      </div>
    </div>
  )
}

function SheetCloseButton({
  buttonRef,
  onClose
}: {
  buttonRef: React.RefObject<HTMLButtonElement | null>
  onClose: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={onClose}
      aria-label={t('drawer.close')}
      className="absolute top-[var(--space-3)] right-[var(--space-3)] z-10 grid h-[28px] w-[28px] place-items-center rounded-[9px] text-base leading-none text-[var(--text-dim)] hover:bg-[var(--surface-hover)] focus:outline-none focus:ring-1 focus:ring-[var(--text-dim)] motion-safe:transition-colors"
    >
      <span aria-hidden="true">✕</span>
    </button>
  )
}

function SheetBanner({
  header,
  tall
}: {
  header: CommunitySheetHeader
  tall: boolean
}): React.JSX.Element {
  const bannerRef = useRef<HTMLDivElement>(null)
  const primary = useAvatarImage(header.imageUrl, bannerRef, header.rendition ?? 'original')
  const [failedBanner, setFailedBanner] = useState<string | null>(null)
  const primaryShown = primary.dataUrl !== null && primary.dataUrl !== failedBanner
  const fallbackUrl =
    header.fallbackImageUrl && header.fallbackImageUrl !== header.imageUrl
      ? header.fallbackImageUrl
      : null
  // Wait until the banner has an answer, so a group sheet does not start the
  // icon download while the banner the tile already loaded is still arriving.
  const wantFallback =
    fallbackUrl !== null &&
    (header.imageUrl === null || (!primary.pending && !primaryShown) || failedBanner !== null)
  const fallback = useAvatarImage(
    wantFallback ? fallbackUrl : null,
    bannerRef,
    header.fallbackRendition ?? 'original'
  )
  const [failedFallback, setFailedFallback] = useState<string | null>(null)
  const fallbackShown = fallback.dataUrl !== null && fallback.dataUrl !== failedFallback
  const bannerDataUrl = primaryShown ? primary.dataUrl : fallbackShown ? fallback.dataUrl : null
  const showImage = bannerDataUrl !== null
  return (
    <div
      ref={bannerRef}
      className={`relative w-full shrink-0 overflow-hidden rounded-control motion-safe:transition-[height] motion-safe:duration-[220ms] ${
        tall ? 'h-[240px]' : 'h-[132px]'
      }`}
      style={{
        background: showImage
          ? undefined
          : 'linear-gradient(135deg, color-mix(in srgb, var(--text) 10%, transparent), color-mix(in srgb, var(--text) 4%, transparent))'
      }}
    >
      {showImage && (
        <img
          src={bannerDataUrl ?? undefined}
          alt=""
          aria-hidden="true"
          className="h-full w-full object-cover"
          style={{ filter: 'var(--hot-sheet-banner-image-filter)', objectPosition: 'center 30%' }}
          onError={() => {
            if (primaryShown) setFailedBanner(bannerDataUrl)
            else setFailedFallback(bannerDataUrl)
          }}
        />
      )}
      {showImage && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{ backgroundImage: 'var(--hot-sheet-banner-scrim)' }}
        />
      )}
      <div className="absolute inset-x-0 bottom-0 min-w-0 p-[var(--space-3)]">
        <h2
          className="truncate text-[21px] font-bold"
          title={header.title}
          style={{ color: 'var(--text)', textShadow: 'var(--hot-sheet-banner-title-shadow)' }}
        >
          {header.title}
        </h2>
        <div className="mt-[var(--space-1)] flex flex-wrap items-center gap-[var(--space-2)]">
          <PictureBackedPill backed={showImage}>
            <PlatformPill platform={header.platform} />
          </PictureBackedPill>
          {(header.tags ?? []).map((tag) => (
            <PictureBackedPill key={tag} backed={showImage}>
              <span
                data-community-tag=""
                className={`${PILL_BASE} text-[var(--text)]`}
                style={{ borderColor: 'var(--border)', background: 'var(--control-fill)' }}
              >
                {tag}
              </span>
            </PictureBackedPill>
          ))}
        </div>
      </div>
    </div>
  )
}
