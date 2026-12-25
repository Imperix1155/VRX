import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { AuthStatus, LoginResult, Platform, TwoFactorMethod } from '@shared/types'
import { authStatusQueryKey, useAuthStatus } from '../queries/auth'
import { friendsQueryKey } from '../queries/friends'
import { rememberLoginPlatform } from '../utils/lastLoginPlatform'
import { signInErrorKey } from '../utils/signInError'

export interface AuthFlow {
  username: string
  setUsername: (value: string) => void
  password: string
  setPassword: (value: string) => void
  code: string
  setCode: (value: string) => void
  /** How VRChat sends the code it is asking for, or null for the password form. */
  pending2fa: TwoFactorMethod | null
  errorKey: string | null
  setErrorKey: (key: string | null) => void
  /** What is being sent: what was typed, or the sign-in saved on this PC. */
  busy: 'typed' | 'import' | null
  submit: (event: React.FormEvent) => void
  /** Sign in with the session VRCX (VRChat) or ChilloutVR/CVRX saved on this PC. */
  importSignIn: () => void
  /** From the code back to the password form; the name stays. */
  back: () => void
  /** Forget everything typed and said. */
  reset: () => void
}

/** The code as the platform expects it: authenticator apps copy "123 456",
 *  people type "123-456", and a Japanese IME types full-width digits and turns
 *  "-" into "ー". Any space or dash goes; the digits stay as typed. */
function plainCode(code: string): string {
  return code.normalize('NFKC').replace(/[\s\p{Pd}\u2212\u30fc]+/gu, '')
}

/**
 * Signing in to one platform, for the sign-in screen and the account cards:
 * name and password, or the sign-in saved on this PC, then VRChat's code when
 * it asks for one. The code goes with the session cookie, so the password is
 * sent once. It leaves memory with the answer; only a plain refusal keeps it
 * in its field, so a wrong name doesn't mean typing the password again.
 *
 * ChilloutVR has no second factor (see CvrAdapter.login): a `needs2fa` answer
 * from it reads as a failed sign-in, never as a prompt nothing can answer.
 */
export function useAuthFlow(platform: Platform): AuthFlow {
  const queryClient = useQueryClient()
  const status = useAuthStatus(platform).data
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [errorKey, setErrorKey] = useState<string | null>(null)
  const [busy, setBusy] = useState<AuthFlow['busy']>(null)

  // The step an answer or Back chose. Null follows the saved session, which can
  // need a fresh code at any time.
  const [step, setStep] = useState<TwoFactorMethod | 'password' | null>(null)
  const savedSessionNeeds =
    status?.state === 'needs-2fa' ? (status.twoFactorMethod ?? 'totp') : null
  const pending2fa = step === 'password' ? null : (step ?? savedSessionNeeds)
  // When it does while the password form is open, nothing typed there stays
  // behind the prompt.
  const [previousNeeds, setPreviousNeeds] = useState(savedSessionNeeds)
  if (savedSessionNeeds !== previousNeeds) {
    setPreviousNeeds(savedSessionNeeds)
    if (savedSessionNeeds !== null) {
      setPassword('')
      setCode('')
    }
  }

  async function run(kind: 'typed' | 'import', request: () => Promise<LoginResult>): Promise<void> {
    setErrorKey(null)
    setBusy(kind)
    try {
      const result = await request()
      if (result.ok) {
        setPassword('')
        rememberLoginPlatform(platform)
        // The code prompt stays until the new status is in: closing it first
        // would flash the password form. The friends may be another account's.
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: authStatusQueryKey(platform) }),
          queryClient.invalidateQueries({ queryKey: friendsQueryKey(platform) })
        ])
        setStep(null)
        setCode('')
      } else if (result.needs2fa && platform === 'vrchat') {
        setPassword('')
        setCode('')
        setStep(result.method)
      } else {
        if (!result.needs2fa && result.sessionCleared) {
          // Main dropped the session, so no code can finish it. The status says
          // so at once: a form opened again must not ask for a code either.
          setPassword('')
          setCode('')
          setStep('password')
          await queryClient.cancelQueries({ queryKey: authStatusQueryKey(platform) })
          queryClient.setQueryData<AuthStatus>(authStatusQueryKey(platform), {
            platform,
            state: 'unauthenticated',
            accountId: null,
            displayName: null
          })
        }
        setErrorKey(signInErrorKey(platform, result.needs2fa ? undefined : result.error))
      }
    } catch {
      setErrorKey(signInErrorKey(platform))
    } finally {
      setBusy(null)
    }
  }

  function submit(event: React.FormEvent): void {
    event.preventDefault()
    void run('typed', () =>
      pending2fa === null
        ? // A pasted name often carries a space at either end; the password is
          // sent exactly as typed.
          window.vrx.login({ platform, credentials: { username: username.trim(), password } })
        : window.vrx.verify2fa({ platform, code: plainCode(code) })
    )
  }

  function importSignIn(): void {
    // A typed password is not sent: this attempt replaces it.
    setPassword('')
    void run('import', () => window.vrx.importSession({ platform }))
  }

  function back(): void {
    setStep('password')
    setCode('')
    setErrorKey(null)
  }

  function reset(): void {
    setUsername('')
    setPassword('')
    setCode('')
    setStep(null)
    setErrorKey(null)
  }

  return {
    username,
    setUsername,
    password,
    setPassword,
    code,
    setCode,
    pending2fa,
    errorKey,
    setErrorKey,
    busy,
    submit,
    importSignIn,
    back,
    reset
  }
}
