import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { assertReleaseBranch, ciVerdict, isOnBranch } from './require-green-ci.mjs'

const run = (overrides) => ({
  id: 1,
  status: 'completed',
  conclusion: 'success',
  html_url: 'https://example.invalid/run',
  ...overrides
})

describe('release CI gate', () => {
  it('waits until CI has started and finished', () => {
    expect(ciVerdict([]).state).toBe('pending')
    expect(ciVerdict([run({ status: 'in_progress', conclusion: null })]).state).toBe('pending')
    expect(ciVerdict([run({})]).state).toBe('success')
  })

  it.each(['failure', 'cancelled', 'timed_out', 'skipped', 'neutral'])(
    'fails on a %s conclusion',
    (conclusion) => {
      expect(ciVerdict([run({ conclusion })]).state).toBe('failure')
    }
  )

  it('lets the newest run decide when the same commit was pushed twice', () => {
    const failed = run({ id: 1, conclusion: 'failure' })
    const passed = run({ id: 2 })
    expect(ciVerdict([failed, passed]).state).toBe('success')
    expect(ciVerdict([passed, run({ id: 3, conclusion: 'failure' })]).state).toBe('failure')
    const queued = run({ id: 4, status: 'queued', conclusion: null })
    expect(ciVerdict([failed, queued]).state).toBe('pending')
  })

  it('accepts only commits the channel branch already contains', () => {
    expect(isOnBranch('identical')).toBe(true)
    expect(isOnBranch('behind')).toBe(true)
    expect(isOnBranch('ahead')).toBe(false)
    expect(isOnBranch('diverged')).toBe(false)
  })

  it('allows only the standing channel branches', () => {
    expect(() => assertReleaseBranch('main')).not.toThrow()
    expect(() => assertReleaseBranch('beta')).not.toThrow()
    expect(() => assertReleaseBranch('dev')).not.toThrow()
    expect(() => assertReleaseBranch('feature/update-channels')).toThrow(/main, beta, or dev/)
    expect(() => assertReleaseBranch(undefined)).toThrow(/main, beta, or dev/)
  })

  it('runs the gate before the tag is created and before any build', () => {
    const workflow = readFileSync('.github/workflows/release.yml', 'utf8')
    const gate = workflow.indexOf('node scripts/require-green-ci.mjs "$GITHUB_SHA" "$BRANCH"')
    expect(gate).toBeGreaterThan(-1)
    expect(
      workflow.match(/node scripts\/require-green-ci\.mjs "\$GITHUB_SHA" "\$BRANCH"/g)
    ).toHaveLength(2)
    expect(gate).toBeLessThan(workflow.indexOf('-f ref="refs/tags/$TAG"'))
    expect(gate).toBeLessThan(workflow.indexOf('npx electron-builder'))
    expect(workflow).toMatch(/permissions:\n\s+contents: write\n\s+actions: read/)
  })
})
