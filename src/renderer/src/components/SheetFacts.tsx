import { useTranslation } from 'react-i18next'
import type { CopyLink } from '../utils/copyLinks'
import CopyLinkButton from './CopyLinkButton'

export interface SheetFact {
  label: string
  value: string
  /** IDs and codes: monospace, break anywhere. */
  mono?: boolean
  /** Longer text someone wrote: its own line breaks are kept. */
  multiline?: boolean
  /** A link to what this ID names, for the clipboard. */
  copyLink?: CopyLink
}

/** The small heading over one part of a sheet. */
export function SheetHeading({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <h3 className="mb-[var(--space-2)] text-[10.5px] font-semibold uppercase tracking-[1.4px] text-[var(--text-dim)]">
      {children}
    </h3>
  )
}

/**
 * Label and value pairs. Values wrap, unless `truncate` holds each to one
 * line. IDs use the monospace face and can be selected and copied; one with a
 * `copyLink` also gets a quiet "Copy link" button beside it.
 */
function FactList({
  facts,
  truncate = false
}: {
  facts: SheetFact[]
  truncate?: boolean
}): React.JSX.Element {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-[var(--space-4)] gap-y-[var(--space-1)] text-[13px]">
      {facts.map(({ label, value, mono, multiline, copyLink }) => (
        <div key={label} className="contents">
          <dt className="text-[var(--text-dim)]">{label}</dt>
          <dd
            title={truncate ? value : undefined}
            className={`min-w-0 select-text ${
              mono ? 'text-[12px] text-[var(--text-dim)]' : 'text-[var(--text)]'
            } ${truncate ? 'truncate' : mono ? 'break-all' : 'break-words'}${
              multiline ? ' whitespace-pre-line' : ''
            }`}
            style={mono ? { fontFamily: 'ui-monospace, monospace' } : undefined}
          >
            {copyLink === undefined ? (
              value
            ) : (
              <span className="flex flex-wrap items-center gap-x-[var(--space-3)] gap-y-[var(--space-1)]">
                <span className="min-w-0">{value}</span>
                <span className="select-none" style={{ fontFamily: 'var(--font-sans)' }}>
                  <CopyLinkButton link={copyLink.link} ariaLabel={copyLink.ariaLabel} />
                </span>
              </span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/** The extra details a sheet shows once its grab bar is expanded. */
export function SheetFacts({
  heading,
  facts
}: {
  heading: string
  facts: SheetFact[]
}): React.JSX.Element {
  return (
    <section
      aria-label={heading}
      data-sheet-more=""
      className="sheet-more shrink-0 border-t border-[var(--border)] pt-[var(--space-4)]"
    >
      <SheetHeading>{heading}</SheetHeading>
      <FactList facts={facts} />
    </section>
  )
}

/** What an avatar or a group is: the description its maker wrote, beside a few
 *  short facts. */
export function SheetAbout({
  description,
  facts,
  isShort = false,
  hint,
  note
}: {
  description: string | null
  facts: SheetFact[]
  /** Holds the description to four lines and every fact to one. */
  isShort?: boolean
  /** Said under the description. */
  hint?: string
  /** Said under the facts. */
  note?: string
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-[var(--space-4)] sm:flex-row sm:justify-between">
      <div className="min-w-0 flex-1">
        <SheetHeading>{t('sheet.description')}</SheetHeading>
        <p
          className={`whitespace-pre-line break-words text-[13px] leading-relaxed text-[var(--text)] ${
            isShort ? 'line-clamp-4' : ''
          }`}
        >
          {description ?? t('sheet.noDescription')}
        </p>
        {hint ? (
          <p className="mt-[var(--space-3)] text-[12px] text-[var(--text-dim)]">{hint}</p>
        ) : null}
      </div>
      <div className="shrink-0 sm:w-[240px]">
        <SheetHeading>{t('sheet.details')}</SheetHeading>
        <FactList facts={facts} truncate={isShort} />
        {note ? (
          <p className="mt-[var(--space-2)] text-[12px] text-[var(--text-dim)]">{note}</p>
        ) : null}
      </div>
    </div>
  )
}
