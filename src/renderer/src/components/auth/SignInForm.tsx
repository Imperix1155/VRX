import { useCallback, useEffect, useRef, type InputHTMLAttributes } from 'react'
import { useTranslation } from 'react-i18next'
import {
  MAX_PASSWORD_LENGTH,
  MAX_TWO_FACTOR_CODE_LENGTH,
  MAX_USERNAME_LENGTH
} from '@shared/constants'
import { PLATFORM_NAMES, type Platform } from '@shared/types'
import type { AuthFlow } from '../../hooks/useAuthFlow'
import { ACCOUNT_CARD_CONFIG } from '../../utils/accountCard'
import ErrorBanner from './ErrorBanner'
import ImportSignInAction from './ImportSignInAction'

interface SignInFormProps {
  platform: Platform
  flow: AuthFlow
  /** The main button's words, and the ones while it sends (text keys). */
  submitKey: string
  sendingKey: string
  /** The main button's color, and its width where it is not the form's. */
  submitClass: string
  className?: string
  /** Something else is running (signing out), so nothing can be sent. */
  locked?: boolean
}

/**
 * The one sign-in form, on the sign-in screen and the account cards: name and
 * password with "Use my sign-in from …" under them, then VRChat's code when
 * `useAuthFlow` says it asks for one.
 */
export default function SignInForm(props: SignInFormProps): React.JSX.Element {
  return props.flow.pending2fa === null ? <PasswordForm {...props} /> : <CodeForm {...props} />
}

/** ChilloutVR signs in with an email address, VRChat with a name too. */
const NAME_KEYS: Record<Platform, string> = {
  vrchat: 'login.username',
  chilloutvr: 'login.email'
}
const SUBMIT =
  'rounded-control border px-[var(--space-4)] py-[var(--space-2)] text-sm font-semibold hover:opacity-90 disabled:opacity-50 motion-safe:transition-opacity'

/** A field's id, unique per platform: both account cards can be on one page. */
function fieldId(platform: Platform, field: string): string {
  return `login-${platform}-${field}`
}

function PasswordForm({
  platform,
  flow,
  submitKey,
  sendingKey,
  submitClass,
  className,
  locked = false
}: SignInFormProps): React.JSX.Element {
  const { t } = useTranslation()
  const nameRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  // Noted on focus, since the fields can lose it before any effect runs.
  const lastFocused = useRef<EventTarget | null>(null)
  // The field last typed in. Without one (a press of the button, or a form that
  // just came back) the password, or the name while that is empty.
  const nextField = useCallback(
    () =>
      lastFocused.current instanceof HTMLInputElement
        ? lastFocused.current
        : nameRef.current?.value.trim() === ''
          ? nameRef.current
          : passwordRef.current,
    []
  )
  useFieldFocus(flow.busy !== null, nextField)
  const blocked = flow.busy !== null || locked
  return (
    <form
      onSubmit={flow.submit}
      onFocus={(event) => {
        lastFocused.current = event.target
      }}
      noValidate
      className={className}
      aria-label={t('login.formAria', { platform: PLATFORM_NAMES[platform] })}
    >
      <div className="flex flex-col gap-[var(--space-3)]">
        <Field
          ref={nameRef}
          platform={platform}
          id={fieldId(platform, 'username')}
          label={t(NAME_KEYS[platform])}
          type="text"
          // A section per platform, so a password manager never fills one
          // platform's sign-in into the other's form.
          autoComplete={`section-${platform} username`}
          maxLength={MAX_USERNAME_LENGTH}
          value={flow.username}
          onChange={(event) => flow.setUsername(event.target.value)}
          disabled={blocked}
          placeholder={t('login.usernamePlaceholder')}
        />
        <Field
          ref={passwordRef}
          platform={platform}
          id={fieldId(platform, 'password')}
          label={t('login.password')}
          type="password"
          autoComplete={`section-${platform} current-password`}
          maxLength={MAX_PASSWORD_LENGTH}
          value={flow.password}
          onChange={(event) => flow.setPassword(event.target.value)}
          disabled={blocked}
          placeholder={t('login.passwordPlaceholder')}
        />
        <ErrorBanner errorKey={flow.errorKey} />
        <button
          type="submit"
          disabled={blocked || !flow.username || !flow.password}
          className={`mt-[var(--space-1)] ${SUBMIT} ${submitClass}`}
        >
          {t(flow.busy === 'typed' ? sendingKey : submitKey)}
        </button>
        <ImportSignInAction platform={platform} busy={flow.busy} onImport={flow.importSignIn} />
      </div>
    </form>
  )
}

function CodeForm({
  platform,
  flow,
  sendingKey,
  submitClass,
  className,
  locked = false
}: SignInFormProps): React.JSX.Element {
  const { t } = useTranslation()
  const codeRef = useRef<HTMLInputElement>(null)
  const codeField = useCallback(() => codeRef.current, [])
  useFieldFocus(flow.busy !== null, codeField)
  const blocked = flow.busy !== null || locked
  return (
    <form
      onSubmit={flow.submit}
      noValidate
      className={className}
      aria-label={t('login.formAria', { platform: PLATFORM_NAMES[platform] })}
    >
      <div className="flex flex-col gap-[var(--space-3)]">
        <p className="text-sm text-[var(--text-dim)]">
          {t(
            flow.pending2fa === 'totp'
              ? 'login.twoFactor.promptTotp'
              : 'login.twoFactor.promptEmail'
          )}
        </p>
        <Field
          ref={codeRef}
          platform={platform}
          id={fieldId(platform, '2fa')}
          label={t('login.twoFactor.code')}
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={MAX_TWO_FACTOR_CODE_LENGTH}
          value={flow.code}
          onChange={(event) => flow.setCode(event.target.value)}
          disabled={blocked}
          placeholder={t('login.twoFactor.placeholder')}
        />
        <ErrorBanner errorKey={flow.errorKey} />
        <button
          type="submit"
          disabled={blocked || !flow.code.trim()}
          className={`${SUBMIT} ${submitClass}`}
        >
          {t(flow.busy === null ? 'login.twoFactor.verify' : sendingKey)}
        </button>
        <button
          type="button"
          onClick={flow.back}
          disabled={blocked}
          className="rounded-control px-[var(--space-4)] py-[var(--space-2)] text-sm text-[var(--text-dim)] hover:bg-[var(--surface-hover)] disabled:opacity-50 motion-safe:transition-colors"
        >
          {t('login.twoFactor.back')}
        </button>
      </div>
    </form>
  )
}

/** A label and its field: a frosted pane of its own on the card, like the
 *  Friends search field. */
function Field({
  platform,
  label,
  ...input
}: InputHTMLAttributes<HTMLInputElement> & {
  platform: Platform
  id: string
  label: string
  ref: React.Ref<HTMLInputElement>
}): React.JSX.Element {
  return (
    <div>
      <label
        htmlFor={input.id}
        className="mb-[var(--space-1)] block text-xs text-[var(--text-dim)]"
      >
        {label}
      </label>
      <input
        {...input}
        required
        className={`glass-layer w-full rounded-control border border-[var(--border)] px-[var(--space-3)] py-[var(--space-2)] text-sm text-[var(--text)] placeholder:text-[var(--text-faint)] hover:bg-[color-mix(in_srgb,var(--glass-layer),var(--text)_8%)] focus:outline-none focus:ring-1 disabled:opacity-50 motion-safe:transition-colors ${ACCOUNT_CARD_CONFIG[platform].focusClass}`}
      />
    </div>
  )
}

/**
 * Keeps keyboard focus in the form when it would fall to the page: when the
 * form takes the place of the one that held it, and after an attempt, which
 * disables the fields. The field's text is selected, so the next try replaces
 * it instead of adding to it (a masked password would hide the join). Focus the
 * user moved elsewhere stays there. `field` must be stable.
 */
function useFieldFocus(busy: boolean, field: () => HTMLInputElement | null): void {
  useEffect(() => {
    if (busy) return
    const active = document.activeElement
    if (active !== null && active !== document.body) return
    const target = field()
    target?.focus({ preventScroll: true })
    target?.select()
  }, [busy, field])
}
