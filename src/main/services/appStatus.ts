import type { AdapterEvent, AppStatus, ConnectionHealth, Platform } from '@shared/types'

function defaultHealth(): Record<Platform, ConnectionHealth> {
  return { vrchat: 'down', chilloutvr: 'down' }
}

function defaultReconcileTimes(): Record<Platform, number | null> {
  return { vrchat: null, chilloutvr: null }
}

/** Main-owned snapshot of the local platform pipelines and REST reconciles. */
export class AppStatusService {
  private readonly ws = defaultHealth()
  private readonly lastReconcileAt = defaultReconcileTimes()

  constructor(private readonly clock: () => number = Date.now) {}

  consume(event: AdapterEvent): void {
    if (event.type === 'connection') this.ws[event.platform] = event.health
  }

  recordReconcile(platform: Platform): void {
    this.lastReconcileAt[platform] = this.clock()
  }

  snapshot(): AppStatus {
    return {
      ws: { ...this.ws },
      lastReconcileAt: { ...this.lastReconcileAt }
    }
  }
}
