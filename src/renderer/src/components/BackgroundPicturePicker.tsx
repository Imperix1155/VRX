import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import {
  PICTURE_WARNING_KEYS,
  type BackgroundPicturePicker
} from '../hooks/useBackgroundPicturePicker'
import { SETTINGS_BUTTON } from './SettingRow'

/** The one line under the description: an error, else a fit warning, else nothing. */
export function BackgroundPictureMessage({
  picker
}: {
  picker: BackgroundPicturePicker
}): React.JSX.Element | null {
  const { t } = useTranslation()
  if (picker.errorKey !== null) {
    return (
      <p role="alert" className="text-xs text-[var(--text-dim)] mt-[var(--space-0-5)]">
        {t(picker.errorKey)}
      </p>
    )
  }
  if (picker.warning === null) return null
  return (
    <p
      role="status"
      className="text-xs text-[var(--text-dim)] mt-[var(--space-0-5)]"
      data-testid="background-picture-warning"
    >
      {t(PICTURE_WARNING_KEYS[picker.warning])}
    </p>
  )
}

/** The thumbnail, Choose or Change, and Remove once a picture is set.
 *  They keep to one line, also in the welcome setup's narrow card. */
export function BackgroundPictureControls({
  picker
}: {
  picker: BackgroundPicturePicker
}): React.JSX.Element {
  const { t } = useTranslation()
  const { dataUrl, busy } = picker
  const chooseButton = useRef<HTMLButtonElement>(null)
  return (
    <div className="flex flex-none items-center justify-end gap-[var(--space-2)]">
      {dataUrl !== null && (
        <img
          src={dataUrl}
          alt=""
          className="background-picture-thumb"
          data-testid="background-picture-thumb"
          onLoad={(event) => picker.measure(event.currentTarget)}
        />
      )}
      <button
        ref={chooseButton}
        type="button"
        onClick={() => void picker.choose()}
        aria-disabled={busy || undefined}
        className={SETTINGS_BUTTON}
      >
        {dataUrl === null
          ? t('settings.backgroundPicture.choose')
          : t('settings.backgroundPicture.change')}
      </button>
      {dataUrl !== null && (
        <button
          type="button"
          onClick={() =>
            void picker.remove().then((removed) => {
              // The Remove button is gone now; keep focus beside it.
              if (removed) chooseButton.current?.focus()
            })
          }
          aria-disabled={busy || undefined}
          className={SETTINGS_BUTTON}
        >
          {t('settings.backgroundPicture.remove')}
        </button>
      )}
    </div>
  )
}
