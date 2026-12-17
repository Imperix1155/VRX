// Every end-to-end run writes under the operating system's temp directory.
// A test imports these helpers instead of choosing a path of its own.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** A fresh profile folder: settings, sign-ins, cache, and the app log. */
export function e2eUserDataDir() {
  return mkdtempSync(join(tmpdir(), 'vrx-e2e-'))
}

/**
 * Screenshots and measurements. `VRX_E2E_ARTIFACTS` points somewhere else
 * when a local run wants to keep them.
 */
export function e2eArtifactsDir() {
  return process.env.VRX_E2E_ARTIFACTS || join(tmpdir(), 'vrx-e2e-artifacts')
}
