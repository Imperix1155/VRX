import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const manifest = JSON.parse(readFileSync('package.json', 'utf8'))
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'))

const lockedCopies = (name) =>
  Object.entries(lock.packages)
    .filter(([path]) => path === `node_modules/${name}` || path.endsWith(`/node_modules/${name}`))
    .map(([path, entry]) => ({ path, version: entry.version }))

const parts = (version) => {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version)
  if (!match) throw new Error(`Unexpected version ${version}`)
  return match.slice(1).map(Number)
}

const compare = (left, right) => {
  const a = parts(left)
  const b = parts(right)
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return a[index] - b[index]
  }
  return 0
}

const atLeast = (version, lower) => compare(version, lower) >= 0
const atMost = (version, upper) => compare(version, upper) <= 0
const below = (version, upper) => compare(version, upper) < 0

// The lowest version a manifest range can install. `^8.23.1` and `8.23.1`
// both start at 8.23.1. Anything this cannot read fails closed: a range with
// an alternative below the floor must not look safe.
const rangeMinimum = (range) => {
  if (typeof range !== 'string' || range.includes('||') || range.includes('-')) {
    throw new Error(`Unexpected range ${range}`)
  }
  const match = /^(?:\^|~|>=)?(\d+\.\d+\.\d+)(?:\s+<\d+\.\d+\.\d+)?$/.exec(range)
  if (!match) throw new Error(`Unexpected range ${range}`)
  return match[1]
}

describe('package-lock.json', () => {
  it('reads a range minimum and rejects a range it cannot prove', () => {
    expect(rangeMinimum('^8.23.1')).toBe('8.23.1')
    expect(rangeMinimum('~8.23.0')).toBe('8.23.0')
    expect(rangeMinimum('>=8.23.0')).toBe('8.23.0')
    expect(rangeMinimum('8.23.0')).toBe('8.23.0')
    expect(rangeMinimum('>=8.23.0 <9.0.0')).toBe('8.23.0')
    expect(atLeast(rangeMinimum('^8.23.1'), '8.23.0')).toBe(true)
    expect(atLeast(rangeMinimum('^8.22.0'), '8.23.0')).toBe(false)
    expect(() => rangeMinimum('^8.23.1 || 8.0.0')).toThrow(/Unexpected range/)
    expect(() => rangeMinimum('>=7.1.0-dev.1')).toThrow(/Unexpected range/)
    expect(() => rangeMinimum('*')).toThrow(/Unexpected range/)
  })

  it('carries the same version as package.json in both root fields', () => {
    // `npm version X.Y.Z --no-git-tag-version` keeps the three in step. A
    // hand edit of package.json alone publishes a build whose lockfile lies.
    expect(lock.version).toBe(manifest.version)
    expect(lock.packages[''].version).toBe(manifest.version)
  })

  it('lists exactly the dependencies package.json declares', () => {
    expect(lock.packages[''].dependencies).toEqual(manifest.dependencies)
    expect(lock.packages[''].devDependencies).toEqual(manifest.devDependencies)
  })

  it('resolves @typescript/native to stable TypeScript 7, never a nightly', () => {
    // typescript-eslint peers on @typescript/native at a TypeScript 7.1
    // nightly range. The direct dependency is the stable 7.0 alias `tsc` uses.
    // The override forces that optional peer onto the same alias. A later 7.0
    // patch is still that alias: the two declarations have to match, and the
    // declared minimum has to stay on 7.0, at least 7.0.2. Without the
    // override, npm nests today's nightly and `npm ci` reports the lockfile
    // out of sync.
    const spec = manifest.devDependencies['@typescript/native']
    expect(manifest.overrides['@typescript-eslint/typescript-estree']).toEqual({
      '@typescript/native': spec
    })
    const alias = /^npm:typescript@([^@]+)$/.exec(typeof spec === 'string' ? spec : '')
    expect(alias, spec).not.toBeNull()
    const minimum = rangeMinimum(alias ? alias[1] : '')
    expect(atLeast(minimum, '7.0.2'), spec).toBe(true)
    expect(below(minimum, '7.1.0'), spec).toBe(true)

    const native = lock.packages['node_modules/@typescript/native']
    expect(native).toMatchObject({
      name: 'typescript',
      version: expect.stringMatching(/^7\.0\.\d+$/)
    })

    const nightlies = Object.entries(lock.packages).filter(([name, entry]) => {
      const version = typeof entry.version === 'string' ? entry.version : ''
      const typescriptPackage =
        name.includes('@typescript/') || name.endsWith('/typescript') || entry.name === 'typescript'
      return typescriptPackage && /-(dev|beta|rc|next|insiders)(\.|$)/.test(version)
    })
    expect(nightlies).toEqual([])
  })

  it('still names the C library of its Linux builds', () => {
    // Some npm versions on Linux rewrite the lockfile without any `libc`
    // field when you install or update a package there. Nothing fails at
    // once, the diff just loses a few dozen lines. If this test fails, undo
    // the lockfile change (`git checkout package-lock.json`) and redo the
    // install so that only the lines for your package change. See "Dependency
    // and security changes" in docs/DEVELOPMENT.md.
    const withLibc = Object.entries(lock.packages).filter(([, entry]) => Array.isArray(entry.libc))
    expect(withLibc.length).toBeGreaterThanOrEqual(10)
    for (const [name, entry] of withLibc) {
      expect(name).toMatch(/linux/)
      expect(entry.libc, name).toEqual([/musl/.test(name) ? 'musl' : 'glibc'])
    }
  })

  it('locks ws outside GHSA-37g9-w4hg-h9qr', () => {
    // A later patch (`^8.23.1`) is still outside the advisory. The check is
    // the range's minimum, and every locked copy has to meet the same floor.
    expect(atLeast(rangeMinimum(manifest.dependencies.ws), '8.23.0')).toBe(true)
    const copies = lockedCopies('ws')
    expect(copies.length).toBeGreaterThan(0)
    for (const copy of copies) {
      expect(atLeast(copy.version, '8.23.0'), copy.path).toBe(true)
    }
  })

  it('locks minimatch outside GHSA-cf2h-pxjq-68xw and GHSA-c859-jr93-m5j4', () => {
    expect(atLeast(manifest.overrides.minimatch, '11.0.8')).toBe(true)
    const copies = lockedCopies('minimatch')
    expect(copies.length).toBeGreaterThan(0)
    for (const copy of copies) {
      expect(atLeast(copy.version, '11.0.0') && atMost(copy.version, '11.0.6'), copy.path).toBe(
        false
      )
      expect(atLeast(copy.version, '7.4.0') && atMost(copy.version, '11.0.7'), copy.path).toBe(
        false
      )
      expect(copy.version).toBe(manifest.overrides.minimatch)
    }
  })

  it('locks plist outside GHSA-rwwr-mcmf-whxp and below plist 6', () => {
    // 5.0.1 is the first release outside the advisory. plist 6 returns an
    // oversized integer as bigint, which the packaging tools do not handle.
    expect(atLeast(manifest.overrides.plist, '5.0.1')).toBe(true)
    expect(below(manifest.overrides.plist, '6.0.0')).toBe(true)
    const copies = lockedCopies('plist')
    expect(copies.length).toBeGreaterThan(0)
    for (const copy of copies) {
      expect(atLeast(copy.version, '5.0.1'), copy.path).toBe(true)
      expect(below(copy.version, '6.0.0'), copy.path).toBe(true)
      expect(copy.version).toBe(manifest.overrides.plist)
    }
  })

  it('locks tar outside GHSA-25mm-r35j-6hgm', () => {
    expect(atLeast(manifest.overrides.tar, '8.0.0')).toBe(true)
    const copies = lockedCopies('tar')
    expect(copies.length).toBeGreaterThan(0)
    for (const copy of copies) {
      expect(atLeast(copy.version, '7.5.22') && below(copy.version, '8.0.0'), copy.path).toBe(false)
      expect(atLeast(copy.version, '8.0.0'), copy.path).toBe(true)
      expect(copy.version).toBe(manifest.overrides.tar)
    }
  })

  it('overrides glob 9 through 14.0.5 and keeps glob 7.2.3', () => {
    // 14.0.6 is the first replacement outside that selector. A later
    // replacement still qualifies. The hoisted copy stays at 7.2.3 exactly:
    // a newer glob drops the callback API that old packaging tools still use.
    const replacement = manifest.overrides['glob@>=9.0.0 <=14.0.5']
    expect(atLeast(rangeMinimum(replacement), '14.0.6')).toBe(true)
    expect(manifest.overrides['glob@>=9.0.0 <=14.0.1']).toBeUndefined()
    expect(lock.packages['node_modules/glob'].version).toBe('7.2.3')
    for (const copy of lockedCopies('glob')) {
      if (below(copy.version, '9.0.0')) continue
      expect(atLeast(copy.version, '14.0.6'), copy.path).toBe(true)
    }
  })
})
