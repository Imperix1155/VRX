import { useTranslation } from 'react-i18next'
import { useCopy } from '../hooks/useCopy'

interface CopyLinkButtonProps {
  link: string
  /** Says what the link is to ("Copy link to this world"). */
  ariaLabel: string
}

/**
 * A quiet "Copy link" button. The word itself changes to say what happened,
 * so the result never depends on color, and a screen reader hears it too.
 * The link is plain text for the clipboard; VRX never opens it.
 */
function CopyButton({ link, ariaLabel }: CopyLinkButtonProps): React.JSX.Element {
  const { t } = useTranslation()
  const [state, copy] = useCopy()
  const word =
    state === 'copied'
      ? t('copyLink.copied')
      : state === 'failed'
        ? t('copyLink.failed')
        : t('copyLink.copy')
  return (
    <>
      <button
        type="button"
        data-copy-link=""
        data-copy-state={state}
        aria-label={state === 'idle' ? ariaLabel : undefined}
        onClick={(event) => {
          // Inside a sheet or a row: copying is not a press on what holds the button.
          event.stopPropagation()
          copy(link)
        }}
        className="shrink-0 whitespace-nowrap rounded-control bg-[var(--control-fill)] px-[var(--space-3)] py-[var(--space-1)] text-xs text-[var(--text-dim)] hover:bg-[var(--control-fill-hover)] hover:text-[var(--text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--text-dim)] motion-safe:transition-colors"
      >
        {state === 'copied' ? <span aria-hidden="true">✓ </span> : null}
        {word}
      </button>
      <span role="status" className="sr-only">
        {state === 'idle' ? '' : word}
      </span>
    </>
  )
}

/** Keyed by its link: reused for another person, world or instance, the button
 *  reads "Copy link" again, and a slow answer for the old one is dropped. */
export default function CopyLinkButton(props: CopyLinkButtonProps): React.JSX.Element {
  return <CopyButton key={props.link} {...props} />
}
