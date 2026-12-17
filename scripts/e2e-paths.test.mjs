// End-to-end runs write only under the OS temp directory. A hardcoded
// absolute path in e2e/ fails here, before a suite tries to create it.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { e2eArtifactsDir, e2eUserDataDir } from '../e2e/paths.mjs'

const E2E = join(import.meta.dirname, '..', 'e2e')

function sourceFiles(dir) {
  const out = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path))
    else out.push(path)
  }
  return out
}

describe('e2e writable paths', () => {
  it('keeps profiles and screenshots in the temp directory', () => {
    const profile = e2eUserDataDir()
    const shots = e2eArtifactsDir()
    expect(profile.startsWith(tmpdir())).toBe(true)
    expect(shots.startsWith(tmpdir())).toBe(true)
  })

  it('has no absolute /opt path in an end-to-end source file', () => {
    const hits = sourceFiles(E2E)
      .filter((path) => readFileSync(path, 'utf8').includes('/opt'))
      .map((path) => relative(E2E, path))
    expect(hits).toEqual([])
  })
})
