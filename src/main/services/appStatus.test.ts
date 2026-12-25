import { expect, it } from 'vitest'
import { AppStatusService } from './appStatus'

it('calls both connections down until they say otherwise', () => {
  expect(new AppStatusService().snapshot()).toEqual({ vrchat: 'down', chilloutvr: 'down' })
})

it('follows each platform’s connection and nothing else', () => {
  const status = new AppStatusService()

  status.consume({ type: 'connection', platform: 'vrchat', health: 'live' })
  status.consume({ type: 'connection', platform: 'chilloutvr', health: 'reconnecting' })
  status.consume({ type: 'auth-invalidated', platform: 'vrchat' })
  expect(status.snapshot()).toEqual({ vrchat: 'live', chilloutvr: 'reconnecting' })

  status.consume({ type: 'connection', platform: 'vrchat', health: 'down' })
  expect(status.snapshot()).toEqual({ vrchat: 'down', chilloutvr: 'reconnecting' })
})
