import { normalizeDashboardLayout, type DashboardCell } from '@shared/dashboardLayout'
import type { DashboardSection } from '@shared/types'

/** A Dashboard with its sections in this order, each full width. */
export function layoutOf(...sections: DashboardSection[]): DashboardCell[] {
  return normalizeDashboardLayout(sections.map((section) => ({ section })))
}
