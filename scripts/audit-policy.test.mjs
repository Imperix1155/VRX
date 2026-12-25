import { describe, expect, it } from 'vitest'
import { auditExceptions, auditFailures } from './audit-policy.mjs'

const url = 'https://github.com/advisories/GHSA-ch52-4w7c-c8xp'
const report = (entries = {}) => {
  const vulnerabilities = Object.fromEntries(
    Object.entries(entries).map(([name, entry]) => [
      name,
      {
        via: [{ severity: entry.severity, url: `https://example.test/${name}` }],
        ...entry
      }
    ])
  )
  const counts = Object.fromEntries(
    ['info', 'low', 'moderate', 'high', 'critical'].map((severity) => [
      severity,
      Object.values(entries).filter((entry) => entry.severity === severity).length
    ])
  )
  return {
    auditReportVersion: 2,
    vulnerabilities,
    metadata: { vulnerabilities: { ...counts, total: Object.keys(entries).length } }
  }
}
const cache = () => ({
  severity: 'high',
  via: [{ name: 'http-cache-semantics', severity: 'high', url }],
  nodes: ['node_modules/http-cache-semantics']
})
const full = () => report({ 'http-cache-semantics': cache() })
const inForce = new Date('2026-11-18T12:00:00Z')
const evaluate = (all = full(), prod = report(), now = inForce, exceptions = undefined) =>
  auditFailures(all, prod, now, exceptions)

describe('dependency audit policy', () => {
  it('does not exempt GHSA-ch52-4w7c-c8xp, including a cascade parent', () => {
    const all = full()
    all.vulnerabilities['cacheable-request'] = {
      severity: 'high',
      via: ['http-cache-semantics']
    }
    expect(evaluate(report(all.vulnerabilities))).toEqual([`http-cache-semantics:${url}`])
  })

  it.each(['high', 'critical'])(
    'blocks a different %s advisory together with the former cache advisory',
    (severity) => {
      const all = full()
      all.vulnerabilities.other = {
        severity,
        via: [{ severity, url: 'https://example.test/other' }]
      }
      expect(evaluate(report(all.vulnerabilities))).toEqual([
        `http-cache-semantics:${url}`,
        'other:https://example.test/other'
      ])
    }
  )

  it('does not exempt a lookalike advisory URL', () => {
    const all = full()
    all.vulnerabilities['http-cache-semantics'].via[0].url += '/other'
    expect(evaluate(all)).toEqual([`http-cache-semantics:${url}/other`])
  })

  it('does not exempt a critical escalation of the same advisory', () => {
    const all = full()
    all.vulnerabilities['http-cache-semantics'].via[0].severity = 'critical'
    all.vulnerabilities['http-cache-semantics'].severity = 'critical'
    expect(evaluate(report(all.vulnerabilities))).toEqual([`http-cache-semantics:${url}`])
  })

  it('does not block a report with no high or critical advisory', () => {
    expect(evaluate(report(), report())).toEqual([])
  })

  it.each(['high', 'critical'])('blocks production %s findings without exemptions', (severity) => {
    const prod = report({ 'http-cache-semantics': { ...cache(), severity } })
    expect(evaluate(full(), prod)).toContain('production:http-cache-semantics')
    expect(evaluate(full(), prod)).toContain(`http-cache-semantics:${url}`)
  })

  it('blocks a production-only finding even if full report omits it', () => {
    expect(evaluate(report(), report({ other: { severity: 'high' } }))).toEqual([
      'production:other'
    ])
  })

  it('no longer exempts the esbuild advisory now that the tree is fixed', () => {
    const esbuildUrl = 'https://github.com/advisories/GHSA-g7r4-m6w7-qqqr'
    const esbuild = { severity: 'high', via: [{ severity: 'high', url: esbuildUrl }] }
    expect(evaluate(report({ esbuild }))).toEqual([`esbuild:${esbuildUrl}`])
  })

  it.each([{}, { error: { code: 'ENETWORK' } }, { ...report(), vulnerabilities: [] }])(
    'fails closed on invalid reports',
    (bad) => {
      expect(() => evaluate(bad)).toThrow()
      expect(() => evaluate(full(), bad)).toThrow()
    }
  )

  it('fails closed when a cascade target is absent', () => {
    expect(() => evaluate(report({ other: { via: ['missing'] } }))).toThrow()
  })
})

it('rejects incomplete high findings and cascade-only cycles', () => {
  expect(() => evaluate(report({ other: { severity: 'high', via: [] } }))).toThrow()
  expect(() =>
    evaluate(report({ a: { severity: 'high', via: ['b'] }, b: { severity: 'high', via: ['a'] } }))
  ).toThrow()
})
it('rejects missing production severity and inconsistent metadata', () => {
  const badProduction = report({ other: { severity: 'critical' } })
  delete badProduction.vulnerabilities.other.severity
  expect(() => evaluate(full(), badProduction)).toThrow()
  const missingFinding = report()
  missingFinding.metadata.vulnerabilities.critical = 1
  missingFinding.metadata.vulnerabilities.total = 1
  expect(() => evaluate(missingFinding)).toThrow()
})
it('blocks a high advisory reached through a cascade cycle', () => {
  const all = full()
  all.vulnerabilities.a = { severity: 'high', via: ['b'] }
  all.vulnerabilities.b = { severity: 'high', via: ['a', 'http-cache-semantics'] }
  expect(evaluate(report(all.vulnerabilities))).toEqual([`http-cache-semantics:${url}`])
})

describe('an audit exception', () => {
  const exception = {
    name: 'sample-tool',
    url: 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc',
    reviewBy: '2026-12-18'
  }
  const evaluateExcepted = (all, prod = report(), now = inForce) =>
    evaluate(all, prod, now, [exception])
  const advisory = (overrides = {}) => ({ severity: 'high', url: exception.url, ...overrides })
  const finding = (overrides = {}) => ({ severity: 'high', via: [advisory()], ...overrides })
  const tree = (entry = finding()) =>
    report({
      [exception.name]: entry,
      vite: { severity: 'high', via: [exception.name] }
    })
  const blocked = [`${exception.name}:${exception.url}`]

  it('is not in use: nothing is let through right now', () => {
    expect(auditExceptions).toEqual([])
    expect(evaluate(tree())).toEqual(blocked)
  })

  it('lets the advisory and its cascade parents through while it is in force', () => {
    expect(evaluateExcepted(tree())).toEqual([])
  })

  it('applies through its review date and blocks again the day after', () => {
    expect(evaluateExcepted(tree(), report(), new Date('2026-12-18T23:59:59Z'))).toEqual([])
    expect(evaluateExcepted(tree(), report(), new Date('2026-12-19T00:00:00Z'))).toEqual(blocked)
  })

  it('still blocks every other advisory beside it', () => {
    const all = tree()
    all.vulnerabilities['http-cache-semantics'] = cache()
    expect(evaluateExcepted(report(all.vulnerabilities))).toEqual([`http-cache-semantics:${url}`])
  })

  it('does not cover the same advisory on another package', () => {
    expect(evaluateExcepted(report({ other: finding() }))).toEqual([`other:${exception.url}`])
  })

  it('does not cover another advisory on the same package', () => {
    const other = `${exception.url}/other`
    const both = finding({ via: [advisory(), advisory({ url: other })] })
    expect(evaluateExcepted(report({ [exception.name]: both }))).toEqual([
      `${exception.name}:${other}`
    ])
  })

  it('does not cover a critical rating of the advisory', () => {
    const critical = finding({ severity: 'critical', via: [advisory({ severity: 'critical' })] })
    expect(evaluateExcepted(report({ [exception.name]: critical }))).toEqual(blocked)
  })

  it('does not cover the package once it is in the production report', () => {
    expect(evaluateExcepted(tree(), report({ [exception.name]: finding() }))).toEqual([
      `production:${exception.name}`,
      ...blocked
    ])
    const moderate = report({ [exception.name]: { severity: 'moderate' } })
    expect(evaluateExcepted(tree(), moderate)).toEqual(blocked)
  })

  it('still fails closed on a malformed report', () => {
    const bad = tree()
    bad.metadata.vulnerabilities.total += 1
    expect(() => evaluateExcepted(bad)).toThrow()
    expect(() => evaluateExcepted(tree(), {})).toThrow()
  })
})
