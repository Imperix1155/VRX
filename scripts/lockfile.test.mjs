import { readFileSync } from 'node:fs'
import { gte, satisfies, valid } from 'semver'
import { describe, expect, it } from 'vitest'

const manifest = JSON.parse(readFileSync('package.json', 'utf8'))
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'))

describe('package-lock.json', () => {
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
})

const crossSpawnAdvisory = '>=7.0.0 <7.1.0 || <6.0.7'
const wsAdvisory = '>=8.0.0 <8.23.4'
const jsYaml4Advisory = '>=4.0.0 <4.3.3'
const minimatchCompileAdvisory = '>=11.0.0 <=11.0.6'
const minimatchEscapeAdvisory = '>=7.4.0 <=11.0.7'
const tarAdvisory = '>=7.5.22 <8.0.0'

function copies(name) {
  return Object.entries(lock.packages)
    .filter(([path]) => path === `node_modules/${name}` || path.endsWith(`/node_modules/${name}`))
    .map(([path, entry]) => ({ path, version: entry.version, dev: entry.dev === true }))
}

describe('advisory resolutions', () => {
  it('keeps glob 7.2.3 and replaces every glob from 9.0.0 onward', () => {
    const installed = copies('glob')
    expect(installed.find((copy) => copy.path === 'node_modules/glob')?.version).toBe('7.2.3')
    expect(installed.some((copy) => gte(copy.version, '15.0.20'))).toBe(true)
    for (const copy of installed) {
      if (copy.version === '7.2.3') continue
      expect(gte(copy.version, '15.0.20'), `${copy.path}@${copy.version}`).toBe(true)
    }

    const override = Object.entries(manifest.overrides).find(
      ([key]) => key === 'glob' || key.startsWith('glob@')
    )
    expect(override).toBeDefined()
    const [selector, replacement] = override
    const requested = selector.includes('@') ? selector.slice(selector.indexOf('@') + 1) : '*'
    expect(requested.includes('<=')).toBe(false)
    expect(satisfies('7.2.3', requested)).toBe(false)
    expect(satisfies('9.0.0', requested)).toBe(true)
    expect(satisfies('13.0.4', requested)).toBe(true)
    expect(satisfies('14.0.5', requested)).toBe(true)
    expect(satisfies('14.0.6', requested)).toBe(true)
    expect(satisfies('15.0.13', requested)).toBe(true)
    expect(valid(replacement)).toBe(replacement)
    expect(gte(replacement, '15.0.20')).toBe(true)
  })

  it('keeps every cross-spawn outside GHSA-ghv9-86vm-4v8m', () => {
    const installed = copies('cross-spawn')
    expect(installed.length).toBeGreaterThan(0)
    for (const copy of installed) {
      expect(satisfies(copy.version, crossSpawnAdvisory), `${copy.path}@${copy.version}`).toBe(
        false
      )
    }
  })

  it('keeps production ws outside GHSA-37g9-w4hg-h9qr', () => {
    const installed = copies('ws')
    expect(installed.length).toBeGreaterThan(0)
    expect(installed.find((copy) => copy.path === 'node_modules/ws')?.dev).toBe(false)
    for (const copy of installed) {
      expect(satisfies(copy.version, wsAdvisory), `${copy.path}@${copy.version}`).toBe(false)
      expect(gte(copy.version, '8.23.4'), `${copy.path}@${copy.version}`).toBe(true)
    }
    expect(satisfies('8.23.3', manifest.dependencies.ws)).toBe(false)
    expect(satisfies('8.23.4', manifest.dependencies.ws)).toBe(true)
  })

  it('keeps every js-yaml 4.x copy on 4.3.3 or later', () => {
    const installed = copies('js-yaml')
    expect(installed.length).toBeGreaterThan(0)
    const override = Object.entries(manifest.overrides).find(
      ([key]) => key === 'js-yaml' || key.startsWith('js-yaml@')
    )
    expect(override).toBeDefined()
    const [selector, replacement] = override
    const requested = selector.includes('@') ? selector.slice(selector.indexOf('@') + 1) : '*'
    expect(satisfies('4.3.2', requested)).toBe(true)
    expect(satisfies('4.3.3', requested)).toBe(true)
    expect(satisfies('5.5.0', requested)).toBe(false)
    expect(valid(replacement)).toBe(replacement)
    expect(gte(replacement, '4.3.3')).toBe(true)
    expect(satisfies(replacement, jsYaml4Advisory)).toBe(false)
    for (const copy of installed) {
      if (gte(copy.version, '5.0.0')) continue
      expect(satisfies(copy.version, jsYaml4Advisory), `${copy.path}@${copy.version}`).toBe(false)
      expect(gte(copy.version, '4.3.3'), `${copy.path}@${copy.version}`).toBe(true)
      expect(copy.version, copy.path).toBe(replacement)
    }
  })

  it('keeps dev minimatch outside GHSA-cf2h-pxjq-68xw and GHSA-c859-jr93-m5j4', () => {
    const installed = copies('minimatch')
    expect(installed.length).toBeGreaterThan(0)
    const pin = manifest.overrides.minimatch
    expect(valid(pin)).toBe(pin)
    expect(gte(pin, '11.0.31')).toBe(true)
    expect(satisfies(pin, minimatchCompileAdvisory)).toBe(false)
    expect(satisfies(pin, minimatchEscapeAdvisory)).toBe(false)
    for (const copy of installed) {
      expect(copy.dev, copy.path).toBe(true)
      expect(copy.version, copy.path).toBe(pin)
      expect(satisfies(copy.version, minimatchCompileAdvisory), copy.path).toBe(false)
      expect(satisfies(copy.version, minimatchEscapeAdvisory), copy.path).toBe(false)
    }
  })

  it('keeps dev tar outside GHSA-25mm-r35j-6hgm', () => {
    const installed = copies('tar')
    expect(installed.length).toBeGreaterThan(0)
    const pin = manifest.overrides.tar
    expect(valid(pin)).toBe(pin)
    expect(gte(pin, '8.2.3')).toBe(true)
    expect(satisfies(pin, tarAdvisory)).toBe(false)
    for (const copy of installed) {
      expect(copy.dev, copy.path).toBe(true)
      expect(copy.version, copy.path).toBe(pin)
      expect(gte(copy.version, '8.2.3'), `${copy.path}@${copy.version}`).toBe(true)
      expect(satisfies(copy.version, tarAdvisory), `${copy.path}@${copy.version}`).toBe(false)
    }
  })
})
