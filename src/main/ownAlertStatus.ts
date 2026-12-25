import type { OwnStatus } from '@shared/ownProfile'
import type { Platform } from '@shared/types'

/**
 * The signed-in VRChat status used to mute alerts; ChilloutVR has none. Every
 * read, save, and live update that names a status goes through here, and only
 * the end of the session clears it.
 */
export class OwnAlertStatus {
  private status: OwnStatus | null = null
  private lastTicket = 0
  /** The ticket of the news the held status came from. */
  private heldTicket = 0

  current(): OwnStatus | null {
    return this.status
  }

  /**
   * Taken as a request is sent. Of two overlapping reads the one sent later
   * wins, whichever answers first, and a live update or a save beats every
   * read sent before it.
   */
  ticket(): number {
    this.lastTicket += 1
    return this.lastTicket
  }

  clearPlatform(platform: Platform): void {
    if (platform !== 'vrchat') return
    this.status = null
    this.heldTicket = this.ticket()
  }

  /** News as of now (a live update, a save), or a reply with its request's ticket. */
  observe(status: OwnStatus, asOf = this.ticket()): void {
    if (asOf <= this.heldTicket) return
    this.heldTicket = asOf
    this.status = status
  }
}
