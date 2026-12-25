#!/usr/bin/env node
/**
 * Release CI gate: refuse to tag or publish a commit unless it is on the
 * channel branch (`main`, `beta`, or `dev`) and CI passed on the push that put
 * it there. A pull request's CI on the same commit does not count: it tests
 * the merge into another branch, and a newer push cancels it.
 *
 * Usage (in release.yml, GH_TOKEN and GITHUB_REPOSITORY set):
 *   node scripts/require-green-ci.mjs <sha> <main|beta|dev>
 * Waits while CI is queued or running (CI and Release start together on
 * a merge), then exits 0 on success and 1 on failure, absence or timeout.
 */
import { pathToFileURL } from 'node:url'

const RELEASE_BRANCHES = new Set(['main', 'beta', 'dev'])

export function assertReleaseBranch(branch) {
  if (!RELEASE_BRANCHES.has(branch)) {
    throw new Error('Releases ship only from main, beta, or dev')
  }
}

/**
 * Decide from CI's runs for that push. `pending` keeps waiting; anything else
 * is final. A re-run is the same run with a new outcome, so an earlier attempt
 * neither hides a failed one nor holds back a good one.
 */
export function ciVerdict(runs) {
  const [latest] = runs.toSorted((a, b) => b.id - a.id)
  if (latest === undefined) return { state: 'pending', detail: 'CI has not started' }
  if (latest.status !== 'completed') return { state: 'pending', detail: latest.status }
  if (latest.conclusion === 'success') return { state: 'success', detail: latest.html_url }
  return { state: 'failure', detail: `${latest.conclusion} ${latest.html_url}` }
}

/** Compare `<branch>...sha`: the commit is on that branch when the branch already contains it. */
export function isOnBranch(compareStatus) {
  return compareStatus === 'identical' || compareStatus === 'behind'
}

async function api(path) {
  const response = await fetch(`https://api.github.com/${path}`, {
    headers: {
      Authorization: `Bearer ${process.env.GH_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    }
  })
  if (!response.ok) throw new Error(`GitHub API ${response.status} for ${path}`)
  return response.json()
}

async function main() {
  const sha = process.argv[2]
  const branch = process.argv[3]
  const repo = process.env.GITHUB_REPOSITORY
  if (!sha || !/^[0-9a-f]{40}$/.test(sha) || !repo) {
    throw new Error(
      'Usage: require-green-ci.mjs <40-char sha> <main|beta|dev> (GITHUB_REPOSITORY set)'
    )
  }
  assertReleaseBranch(branch)
  const compare = await api(`repos/${repo}/compare/${branch}...${sha}`)
  if (!isOnBranch(compare.status)) {
    console.error(
      `::error::${sha} is not on ${branch} (${compare.status}); releases ship only commits on that channel branch.`
    )
    process.exit(1)
  }
  const timeoutMs = Number(process.env.CI_GATE_TIMEOUT_MS ?? 60 * 60 * 1000)
  const pollMs = Number(process.env.CI_GATE_POLL_MS ?? 30 * 1000)
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const { workflow_runs: runs } = await api(
      `repos/${repo}/actions/workflows/ci.yml/runs?event=push&branch=${branch}&head_sha=${sha}`
    )
    const verdict = ciVerdict(runs)
    if (verdict.state === 'success') {
      console.log(`CI passed on ${sha}: ${verdict.detail}`)
      return
    }
    if (verdict.state === 'failure') {
      console.error(`::error::CI did not pass on ${sha}: ${verdict.detail}`)
      process.exit(1)
    }
    if (Date.now() >= deadline) {
      console.error(`::error::Timed out waiting for CI on ${sha} (${verdict.detail}).`)
      process.exit(1)
    }
    console.log(`Waiting for CI on ${sha} (${verdict.detail})…`)
    await new Promise((resolve) => setTimeout(resolve, pollMs))
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`::error::${error.message}`)
    process.exit(1)
  })
}
