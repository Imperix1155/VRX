// @vitest-environment jsdom
import type { QueryClient } from '@tanstack/react-query'
import { act, cleanup, fireEvent, screen, waitFor, type RenderResult } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SetHomeWorldResult } from '@shared/homeWorld'
import '../i18n'
import HomeWorldControl from './HomeWorldControl'
import { render as renderIn, emptyClient } from '../test-utils/render'
import { stubBridge } from '../test-utils/stubBridge'

const WORLD = 'wrld_4cf554b4-430c-4f8f-b53e-1f294eed230b'
const OTHER = 'wrld_00000000-0000-4000-8000-000000000002'

let queryClient: QueryClient
let setHomeWorld: ReturnType<typeof vi.fn<(req: unknown) => Promise<SetHomeWorldResult>>>

function signIn(accountId: string | null): void {
  queryClient.setQueryData(
    ['auth-status', 'vrchat'],
    accountId === null
      ? { platform: 'vrchat', state: 'unauthenticated', accountId: null, displayName: null }
      : { platform: 'vrchat', state: 'authenticated', accountId, displayName: 'Me' }
  )
}

const render = (ui: React.JSX.Element): RenderResult => renderIn(ui, queryClient)

function control(worldId = WORLD, worldRef = 'ref-a'): React.JSX.Element {
  return (
    <HomeWorldControl
      platform="vrchat"
      worldRef={worldRef}
      worldId={worldId}
      worldName="Sunset Lounge"
      leading={<span>VRChat</span>}
    />
  )
}

beforeEach(() => {
  setHomeWorld = vi.fn(async () => ({ ok: true, platform: 'vrchat', worldId: WORLD }) as const)
  window.vrx = stubBridge({ setHomeWorld })
  queryClient = emptyClient()
  signIn('usr_me')
})

afterEach(cleanup)

describe('HomeWorldControl', () => {
  it('asks once, then sends one write by reference and says it is home', async () => {
    render(control())
    fireEvent.click(
      screen.getByRole('button', { name: 'Set as home world: Sunset Lounge on VRChat' })
    )
    expect(setHomeWorld).not.toHaveBeenCalled()
    expect(
      screen.getByText('Make this your VRChat home world? It replaces the one you have now.')
    ).toBeTruthy()
    const confirm = screen.getByRole('button', { name: 'Make home' })
    expect(document.activeElement).toBe(confirm)

    await act(async () => {
      fireEvent.click(confirm)
      await Promise.resolve()
    })
    expect(setHomeWorld).toHaveBeenCalledTimes(1)
    expect(setHomeWorld).toHaveBeenCalledWith({ platform: 'vrchat', worldRef: 'ref-a' })
    // Focus moves to the chip that replaced the confirm panel.
    expect(document.activeElement).toBe(
      screen.getByLabelText('Sunset Lounge is your VRChat home world')
    )
    expect(screen.getByRole('status').textContent).toBe(
      'Done. VRChat will start you here next time.'
    )
    expect(screen.queryByRole('button', { name: /home world/ })).toBeNull()
  })

  it('Cancel sends nothing and returns focus to the button', async () => {
    render(control())
    fireEvent.click(
      screen.getByRole('button', { name: 'Set as home world: Sunset Lounge on VRChat' })
    )
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      await Promise.resolve()
    })
    expect(setHomeWorld).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Set as home world: Sunset Lounge on VRChat' })
    )
  })

  it('shows a failure in words and offers the button again', async () => {
    setHomeWorld.mockResolvedValueOnce({ ok: false, reason: 'cooldown' })
    render(control())
    fireEvent.click(
      screen.getByRole('button', { name: 'Set as home world: Sunset Lounge on VRChat' })
    )
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Make home' }))
      await Promise.resolve()
    })
    expect(screen.getByRole('status').textContent).toBe(
      'Wait a few seconds before changing your home world again.'
    )
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Set as home world: Sunset Lounge on VRChat' })
    )
  })

  it('keeps focus on the confirm button while the write is out, and ignores a second press', async () => {
    let finish!: (result: SetHomeWorldResult) => void
    setHomeWorld.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    render(control())
    fireEvent.click(
      screen.getByRole('button', { name: 'Set as home world: Sunset Lounge on VRChat' })
    )
    const confirm = screen.getByRole('button', { name: 'Make home' })
    fireEvent.click(confirm)
    // The second click of a double press.
    fireEvent.click(confirm)
    const pending = await screen.findByRole('button', { name: 'Setting…' })
    expect(pending.getAttribute('aria-disabled')).toBe('true')
    expect(pending.hasAttribute('disabled')).toBe(false)
    expect(document.activeElement).toBe(pending)
    fireEvent.click(pending)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(setHomeWorld).toHaveBeenCalledTimes(1)
    await act(async () => {
      finish({ ok: true, platform: 'vrchat', worldId: WORLD })
      await Promise.resolve()
    })
    expect(screen.getByLabelText('Sunset Lounge is your VRChat home world')).toBeTruthy()
  })

  it('drops a result line when the account changes', async () => {
    setHomeWorld.mockResolvedValueOnce({ ok: false, reason: 'failed' })
    render(control())
    fireEvent.click(
      screen.getByRole('button', { name: 'Set as home world: Sunset Lounge on VRChat' })
    )
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Make home' }))
      await Promise.resolve()
    })
    expect(screen.getByRole('status').textContent).not.toBe('')
    act(() => signIn('usr_someone_else'))
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(''))
  })

  it('drops a reply that arrives after the account changed', async () => {
    let finish!: (result: SetHomeWorldResult) => void
    setHomeWorld.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    render(control())
    fireEvent.click(
      screen.getByRole('button', { name: 'Set as home world: Sunset Lounge on VRChat' })
    )
    fireEvent.click(screen.getByRole('button', { name: 'Make home' }))
    await screen.findByRole('button', { name: 'Setting…' })
    act(() => signIn('usr_someone_else'))
    await act(async () => {
      finish({ ok: false, reason: 'failed' })
      await Promise.resolve()
    })
    expect(screen.getByRole('status').textContent).toBe('')
    expect(
      screen.getByRole('button', { name: 'Set as home world: Sunset Lounge on VRChat' })
    ).toBeTruthy()
  })

  it('leaves focus alone when the user moved elsewhere before the reply', async () => {
    let finish!: (result: SetHomeWorldResult) => void
    setHomeWorld.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    render(
      <>
        {control()}
        <input aria-label="Elsewhere" />
      </>
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'Set as home world: Sunset Lounge on VRChat' })
    )
    fireEvent.click(screen.getByRole('button', { name: 'Make home' }))
    await screen.findByRole('button', { name: 'Setting…' })
    const elsewhere = screen.getByLabelText('Elsewhere')
    elsewhere.focus()
    await act(async () => {
      finish({ ok: false, reason: 'failed' })
      await Promise.resolve()
    })
    expect(document.activeElement).toBe(elsewhere)
  })

  it('remembers the home per account, and another world still offers the button', async () => {
    render(control())
    fireEvent.click(
      screen.getByRole('button', { name: 'Set as home world: Sunset Lounge on VRChat' })
    )
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Make home' }))
      await Promise.resolve()
    })
    cleanup()

    render(control())
    expect(screen.getByLabelText('Sunset Lounge is your VRChat home world')).toBeTruthy()
    cleanup()

    render(control(OTHER, 'ref-b'))
    expect(
      screen.getByRole('button', { name: 'Set as home world: Sunset Lounge on VRChat' })
    ).toBeTruthy()
    cleanup()

    act(() => signIn('usr_someone_else'))
    render(control())
    expect(screen.queryByLabelText('Sunset Lounge is your VRChat home world')).toBeNull()
  })

  it('shows nothing extra when the platform is signed out', () => {
    signIn(null)
    render(control())
    expect(screen.getByText('VRChat')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
  })
})
