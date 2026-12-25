import type { ReactElement, ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render as plainRender, type RenderResult } from '@testing-library/react'
import { PLATFORMS, type AuthState, type AuthStatus, type Platform } from '@shared/types'
import { authStatusQueryKey } from '../queries/auth'

/** Puts a platform's sign-in where the app keeps it. The account is `<platform>-me`. */
export function setAuth(
  client: QueryClient,
  platform: Platform,
  state: AuthState = 'authenticated',
  accountId = `${platform}-me`
): void {
  const signedIn = state === 'authenticated'
  client.setQueryData<AuthStatus>(authStatusQueryKey(platform), {
    platform,
    state,
    accountId: signedIn ? accountId : null,
    displayName: signedIn ? 'Me' : null
  })
}

/** A query client like the app's, signed in to both platforms unless told otherwise. */
export function newClient(states: Partial<Record<Platform, AuthState>> = {}): QueryClient {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  // `App` watches both for as long as it runs.
  client.setQueryDefaults(['auth-status'], { gcTime: Infinity })
  for (const platform of PLATFORMS) setAuth(client, platform, states[platform])
  return client
}

/** The query client around a page or a hook, as `App` gives it. */
export function within(client: QueryClient): (props: { children: ReactNode }) => ReactElement {
  return function Provided({ children }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>
  }
}

/** Testing Library's `render`, inside a query client as `App` gives every page. */
export function render(ui: ReactElement, client = newClient()): RenderResult {
  return plainRender(ui, { wrapper: within(client) })
}
