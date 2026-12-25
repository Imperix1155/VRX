import { defineConfig } from 'vitest/config'
import { resolve } from 'path'
import { readFileSync } from 'fs'

// Mirrors electron.vite.config.ts's build-time version injection so modules
// referencing __APP_VERSION__ (the API clients' User-Agent) run under vitest
// with the REAL package version — the UA-matches-package test depends on it.
const appVersion = (
  JSON.parse(readFileSync(resolve('package.json'), 'utf-8')) as { version: string }
).version

/**
 * Vitest config (VRX-13; comment truth-synced in the 2026-07 audit W7)
 *
 * `environment: 'node'` is the default; component tests opt into jsdom per-file
 * via the `// @vitest-environment jsdom` header (the established pattern —
 * ErrorBoundary/LoginScreen/TopBar/DashboardView tests).
 *
 * Coverage targets (design goal): 80%+ business logic, 60%+ UI components.
 * `coverage.thresholds` are not enforced yet; turning them on would need
 * per-directory numbers.
 */
export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(appVersion)
  },
  test: {
    environment: 'node',
    setupFiles: ['src/renderer/src/test-utils/setup.ts'],
    // GitHub's runners, Windows most of all, can be several times slower than
    // a developer's computer. A component test that renders a full list takes
    // about 2 s here and has gone past the default 5 s there. CI gets room;
    // a local run keeps 5 s, so a slow test is still noticed while writing it.
    testTimeout: process.env.CI ? 15_000 : 5_000,
    // electron-store is loaded for real by the settings-file migration test.
    // Inline it so its `electron` import hits the test mock instead of the
    // unpacked Electron binary.
    server: {
      deps: {
        inline: ['electron-store']
      }
    },
    include: [
      'src/**/*.{test,spec}.{ts,tsx}',
      'scripts/**/*.{test,spec}.{ts,mjs}',
      'docs/guide/**/*.test.ts'
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov', 'html'],
      reportsDirectory: 'coverage',
      exclude: ['src/**/*.{test,spec}.ts', 'src/**/*.d.ts']
    }
  },
  resolve: {
    alias: {
      '@shared': resolve('src/shared'),
      '@renderer': resolve('src/renderer/src')
    }
  }
})
