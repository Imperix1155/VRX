import type { AdapterEvent, ConnectionHealthByPlatform } from '@shared/types'

/** How each platform's live connection is doing, as it last said itself. */
export class AppStatusService {
  private health: ConnectionHealthByPlatform = { vrchat: 'down', chilloutvr: 'down' }

  consume(event: AdapterEvent): void {
    if (event.type === 'connection') {
      this.health = { ...this.health, [event.platform]: event.health }
    }
  }

  snapshot(): ConnectionHealthByPlatform {
    return this.health
  }
}
