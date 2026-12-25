import { useTranslation } from 'react-i18next'
import { useCopy } from '../hooks/useCopy'
import Button from './Button'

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
      <Button
        data-copy-link=""
        data-copy-state={state}
        aria-label={state === 'idle' ? ariaLabel : undefined}
        onClick={(event) => {
          // Inside a sheet or a row: copying is not a press on what holds the button.
          event.stopPropagation()
          copy(link)
        }}
        look="quiet"
        size="small"
      >
        {state === 'copied' ? <span aria-hidden="true">✓ </span> : null}
        {word}
      </Button>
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
