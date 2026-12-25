import { useRef, useState } from 'react'
import { useAvatarImage, type AvatarRendition } from '../hooks/useAvatar'
import { PILL_BASE } from '../utils/instancePill'
import { PictureBackedPill } from './CardPictureBackdrop'

interface BannerPicture {
  url: string | null
  /** People and group icons keep the original; wide pictures use the copy
   *  their card already loaded. */
  rendition: AvatarRendition
}

/**
 * The picture across the top of a sheet, with the name and its pills over the
 * lower left and the sheet's one action over the lower right. A plain fill
 * stands in while there is no picture.
 */
export default function SheetBanner({
  picture,
  fallback,
  hasFace = false,
  height,
  title,
  pills,
  action,
  status = ''
}: {
  picture: BannerPicture
  /** Shown once the picture turned out missing or broken. */
  fallback?: BannerPicture
  /** Pictures of people and avatars frame a face in the upper third. */
  hasFace?: boolean
  /** A Tailwind height; it grows when the sheet expands. */
  height: string
  title: string
  /** Pills, or the words of a plain one. */
  pills: React.ReactNode[]
  action?: React.ReactNode
  /** What the action last said, on its own line under it. */
  status?: string
}): React.JSX.Element {
  const banner = useRef<HTMLDivElement>(null)
  const [broken, setBroken] = useState<readonly string[]>([])
  const first = useAvatarImage(picture.url, banner, picture.rendition)
  const firstShows = first.dataUrl !== null && !broken.includes(first.dataUrl)
  // Not before the picture has an answer, or the fallback downloads for nothing.
  const second = useAvatarImage(
    !first.pending && !firstShows ? (fallback?.url ?? null) : null,
    banner,
    fallback?.rendition
  )
  const image = [first.dataUrl, second.dataUrl].find(
    (dataUrl) => dataUrl !== null && !broken.includes(dataUrl)
  )
  return (
    <div
      ref={banner}
      data-testid="sheet-banner"
      className={`relative w-full shrink-0 overflow-hidden rounded-control motion-safe:transition-[height] motion-safe:duration-[220ms] ${height}`}
      style={{
        background: image
          ? undefined
          : 'linear-gradient(135deg, color-mix(in srgb, var(--text) 10%, transparent), color-mix(in srgb, var(--text) 4%, transparent))'
      }}
    >
      {image ? (
        <>
          <img
            src={image}
            alt=""
            aria-hidden="true"
            className="h-full w-full object-cover"
            style={{
              filter: 'var(--hot-sheet-banner-image-filter)',
              objectPosition: hasFace ? 'center 30%' : undefined
            }}
            onError={() => setBroken((urls) => [...urls, image])}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{ backgroundImage: 'var(--hot-sheet-banner-scrim)' }}
          />
        </>
      ) : null}
      <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-[var(--space-3)] p-[var(--space-3)]">
        <div className="min-w-0">
          <h2
            className="truncate text-[21px] font-bold"
            title={title}
            style={{ color: 'var(--text)', textShadow: 'var(--hot-sheet-banner-title-shadow)' }}
          >
            {title}
          </h2>
          <div
            className="mt-[var(--space-1)] flex flex-wrap items-center gap-[var(--space-2)]"
            style={{ textShadow: 'var(--hot-sheet-banner-subtitle-shadow)' }}
          >
            {pills.map((pill, index) => (
              <PictureBackedPill key={index} backed={image !== undefined}>
                {typeof pill === 'string' ? (
                  <span
                    className={`${PILL_BASE} border-[var(--border)] bg-[var(--control-fill)] text-[var(--text)]`}
                  >
                    {pill}
                  </span>
                ) : (
                  pill
                )}
              </PictureBackedPill>
            ))}
          </div>
        </div>
        {action ? (
          <span className="flex max-w-[16rem] shrink-0 flex-col items-end">
            <PictureBackedPill backed={image !== undefined} className="rounded-control!">
              {action}
            </PictureBackedPill>
            <span
              role="status"
              className="text-right text-[12px] leading-snug break-words text-[var(--text-dim)] [&:not(:empty)]:mt-[var(--space-1)]"
              style={{ textShadow: 'var(--hot-sheet-banner-subtitle-shadow)' }}
            >
              {status}
            </span>
          </span>
        ) : null}
      </div>
    </div>
  )
}
