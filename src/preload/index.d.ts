import type { VrxBridge } from '@shared/bridge'

declare global {
  interface Window {
    vrx?: VrxBridge
  }
}
