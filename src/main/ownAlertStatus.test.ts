import { describe, expect, it } from 'vitest'
import { OwnAlertStatus } from './ownAlertStatus'

describe('OwnAlertStatus', () => {
  it('keeps the later of two overlapping reads, whichever answers first', () => {
    const held = new OwnAlertStatus()
    let earlier = held.ticket()
    let later = held.ticket()
    held.observe('online', earlier)
    held.observe('dnd', later)
    expect(held.current()).toBe('dnd')

    earlier = held.ticket()
    later = held.ticket()
    held.observe('online', later)
    held.observe('dnd', earlier)
    expect(held.current()).toBe('online')
  })

  it('drops a read sent before a live update or a save', () => {
    const held = new OwnAlertStatus()
    const asOf = held.ticket()
    held.observe('dnd')
    held.observe('online', asOf)
    expect(held.current()).toBe('dnd')
  })

  it('drops a read sent before the session ended', () => {
    const held = new OwnAlertStatus()
    held.observe('ask-me')
    const asOf = held.ticket()
    held.clearPlatform('vrchat')
    held.observe('dnd', asOf)
    expect(held.current()).toBeNull()
  })
})
