/**
 * Release lookup for the `beta` and `dev` channels. electron-updater 6.8.9's
 * GitHub provider falls short for both:
 *
 * - It promotes a channel to stable only for the built-in `alpha` and `beta`
 *   names. A custom `dev` channel matches `-dev.N` tags and nothing else, so
 *   `1.2.0-dev.1` stays put after `1.2.0` ships. Mapping dev onto beta would
 *   select a newer beta ahead of an older stable.
 * - GitHub's atom feed lists only the 10 newest releases. After 10 dev builds
 *   it holds nothing for a beta install, and the check fails.
 *
 * This resolver walks the same feed, asks GitHub for the latest stable release
 * when the feed lists none, and fetches the update file of the chosen tag.
 */
import {
  CancellationToken,
  HttpError,
  newError,
  parseXml,
  type UpdateInfo
} from 'builder-util-runtime'
import { getChannelFilename, newUrlFromBase } from 'electron-updater/out/util.js'
import { parseUpdateInfo } from 'electron-updater/out/providers/Provider.js'
import { canonicalReleaseVersion, releasePrereleaseKind, selectReleaseVersion } from './updateFeed'

const PATCHED: unique symbol = Symbol('vrxPrereleaseFeed')
const TAG_HREF = /\/tag\/(v?[^/]+)$/

interface ReleaseTag {
  /** Atom href tag, including a leading `v` when GitHub published one. */
  tag: string
  version: string
}

interface ProviderUpdater {
  channel: string | null
  allowPrerelease: boolean
  currentVersion?: { raw?: string; version?: string } | string
}

interface PrereleaseProvider {
  options: { owner: string; repo: string }
  baseUrl: URL
  updater: ProviderUpdater
  httpRequest(
    url: URL,
    headers?: Record<string, string> | null,
    cancellationToken?: CancellationToken
  ): Promise<string | null>
  executor: {
    request(options: unknown, cancellationToken?: CancellationToken): Promise<string | null>
  }
  createRequestOptions(url: URL): unknown
  getCustomChannelName(channel: string): string
  getDefaultChannelName(): string
  getBaseDownloadPath(tag: string, fileName: string): string
  /** GitHub's own "latest": the newest release that is not a prerelease. */
  getLatestTagName(cancellationToken: CancellationToken): Promise<string | null>
}

interface ProviderProto {
  getLatestVersion: (this: PrereleaseProvider) => Promise<UpdateInfo & { tag: string }>
  [PATCHED]?: boolean
}

function currentVersionOf(updater: ProviderUpdater): string {
  const current = updater.currentVersion
  if (typeof current === 'string') return current
  return current?.raw ?? current?.version ?? '0.0.0'
}

function releaseTags(feedXml: string): ReleaseTag[] {
  const feed = parseXml(feedXml)
  const tags: ReleaseTag[] = []
  for (const entry of feed.getElements('entry')) {
    try {
      const link = entry.elementOrNull('link')
      const href = link?.attribute('href')
      const match = href ? TAG_HREF.exec(href) : null
      const tag = match?.[1]
      if (!tag) continue
      const version = canonicalReleaseVersion(tag)
      if (version == null) continue
      tags.push({ tag, version })
    } catch {
      // A release entry without a tag link is not a VRX build.
    }
  }
  return tags
}

function channelFileName(provider: PrereleaseProvider, version: string): string {
  const kind = releasePrereleaseKind(version)
  const channelName =
    kind == null ? provider.getDefaultChannelName() : provider.getCustomChannelName(kind)
  return getChannelFilename(channelName)
}

async function requestFile(
  provider: PrereleaseProvider,
  tag: string,
  channelFile: string,
  cancellationToken: CancellationToken
): Promise<{ raw: string; channelFile: string; channelFileUrl: URL }> {
  const channelFileUrl = newUrlFromBase(
    provider.getBaseDownloadPath(tag, channelFile),
    provider.baseUrl
  )
  const raw = await provider.executor.request(
    provider.createRequestOptions(channelFileUrl),
    cancellationToken
  )
  if (raw == null) {
    throw newError(
      `Cannot find ${channelFile} in the latest release artifacts (${channelFileUrl.href})`,
      'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND'
    )
  }
  return { raw, channelFile, channelFileUrl }
}

async function readChannelFile(
  provider: PrereleaseProvider,
  tag: string,
  version: string,
  cancellationToken: CancellationToken,
  allowLatestFallback: boolean
): Promise<{ raw: string; channelFile: string; channelFileUrl: URL }> {
  try {
    return await requestFile(provider, tag, channelFileName(provider, version), cancellationToken)
  } catch (error) {
    const missing = error instanceof HttpError && error.statusCode === 404
    if (!missing || !allowLatestFallback) throw error
    return requestFile(
      provider,
      tag,
      getChannelFilename(provider.getDefaultChannelName()),
      cancellationToken
    )
  }
}

function nothingNewer(version: string): UpdateInfo & { tag: string } {
  return {
    tag: version.startsWith('v') ? version : `v${version}`,
    version,
    files: [],
    path: '',
    sha512: '',
    releaseDate: new Date(0).toISOString(),
    releaseName: null,
    releaseNotes: null
  }
}

/**
 * Newest stable release or build of `channel` that is newer than the running
 * one. An older release is not a result.
 */
async function latestOnChannel(
  provider: PrereleaseProvider,
  channel: 'beta' | 'dev'
): Promise<UpdateInfo & { tag: string }> {
  const cancellationToken = new CancellationToken()
  const feedUrl = newUrlFromBase(
    `/${provider.options.owner}/${provider.options.repo}/releases.atom`,
    provider.baseUrl
  )
  const feedXml = await provider.httpRequest(
    feedUrl,
    { accept: 'application/xml, application/atom+xml, text/xml, */*' },
    cancellationToken
  )
  if (feedXml == null) {
    throw newError('No published versions on GitHub', 'ERR_UPDATER_NO_PUBLISHED_VERSIONS')
  }
  let tags: ReleaseTag[]
  try {
    tags = releaseTags(feedXml)
  } catch (error) {
    const message = error instanceof Error ? error.stack || error.message : String(error)
    throw newError(`Cannot parse releases feed: ${message}`, 'ERR_UPDATER_INVALID_RELEASE_FEED')
  }
  if (tags.length === 0) {
    throw newError('No published versions on GitHub', 'ERR_UPDATER_NO_PUBLISHED_VERSIONS')
  }
  const current = currentVersionOf(provider.updater)
  const newest = (from: readonly ReleaseTag[]): ReleaseTag | undefined => {
    const versions = from.map((entry) => entry.version)
    const version = selectReleaseVersion(versions, channel, current)
    return from.find((entry) => entry.version === version)
  }
  let selected = newest(tags)
  if (selected == null && tags.every((entry) => releasePrereleaseKind(entry.version) != null)) {
    const tag = await provider.getLatestTagName(cancellationToken)
    const version = tag == null ? null : canonicalReleaseVersion(tag)
    if (tag != null && version != null) selected = newest([{ tag, version }])
  }
  if (selected == null) return nothingNewer(current)
  const file = await readChannelFile(
    provider,
    selected.tag,
    selected.version,
    cancellationToken,
    releasePrereleaseKind(selected.version) != null
  )
  const parsed = parseUpdateInfo(file.raw, file.channelFile, file.channelFileUrl)
  return { tag: selected.tag, ...parsed }
}

/**
 * Give GitHubProvider this lookup for the `beta` and `dev` channels. Stable
 * keeps the library's own. Idempotent.
 */
export function installPrereleaseFeed(providerClass: { prototype: object }): void {
  const proto = providerClass.prototype as ProviderProto
  if (proto[PATCHED]) return
  const original = proto.getLatestVersion
  proto.getLatestVersion = function (this: PrereleaseProvider) {
    const channel = this.updater?.channel
    if ((channel !== 'dev' && channel !== 'beta') || this.updater.allowPrerelease !== true) {
      return original.call(this)
    }
    return latestOnChannel(this, channel)
  }
  proto[PATCHED] = true
}
