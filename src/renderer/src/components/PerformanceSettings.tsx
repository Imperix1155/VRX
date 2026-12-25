import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { ConnectionHealth, Platform } from '@shared/types'
import {
  formatByteSize,
  formatCpuPercent,
  formatDurationMs,
  formatPerformanceReport,
  formatReadAt,
  formatWorkingSetKiB,
  type PerformanceProcessKind,
  type PerformanceSnapshot
} from '@shared/performance'
import { useCopy } from '../hooks/useCopy'
import { SETTINGS_BUTTON, SettingRow, SettingText } from './SettingRow'

const PERFORMANCE_POLL_MS = 2_000

const KIND_LABEL_KEYS: Record<PerformanceProcessKind, string> = {
  browser: 'settings.performance.kind.browser',
  renderer: 'settings.performance.kind.renderer',
  gpu: 'settings.performance.kind.gpu',
  utility: 'settings.performance.kind.utility',
  other: 'settings.performance.kind.other'
}

const SOCKET_KEYS: Record<ConnectionHealth, string> = {
  live: 'shell.connection.live',
  reconnecting: 'shell.connection.reconnecting',
  down: 'shell.connection.down'
}

const PLATFORM_LABEL_KEYS: Record<Platform, string> = {
  vrchat: 'friends.platform.vrchat',
  chilloutvr: 'friends.platform.chilloutvr'
}

function readRendererJsHeapBytes(): number | null {
  const memory = (performance as Performance & { memory?: { usedJSHeapSize?: unknown } }).memory
  const used = memory?.usedJSHeapSize
  return typeof used === 'number' && Number.isFinite(used) && used >= 0 ? used : null
}

function startupText(label: string, ms: number | null, notYet: string): string {
  return `${label} ${ms === null ? notYet : formatDurationMs(ms)}`
}

export default function PerformanceSettings({
  active = true
}: {
  /** False while the About disclosure is closed, so this section does not poll. */
  active?: boolean
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const {
    data: snapshot,
    dataUpdatedAt,
    isRefetchError,
    errorUpdateCount
  } = useQuery({
    queryKey: ['performance'],
    enabled: active,
    queryFn: async (): Promise<PerformanceSnapshot> => {
      const read = window.vrx?.getPerformance
      if (!read) throw new Error('unavailable')
      return read()
    },
    refetchInterval: active ? PERFORMANCE_POLL_MS : false,
    refetchIntervalInBackground: false,
    retry: false,
    networkMode: 'always',
    staleTime: 0,
    gcTime: 0
  })

  // A failed refresh keeps the last good reading and says when it was taken.
  const staleLine = isRefetchError
    ? t('settings.performance.refreshFailed', { time: formatReadAt(dataUpdatedAt, i18n.language) })
    : null
  const rendererHeapBytes = snapshot === undefined ? null : readRendererJsHeapBytes()
  const [copyState, copy] = useCopy()
  const copyWord =
    copyState === 'copied'
      ? t('settings.performance.copied')
      : copyState === 'failed'
        ? t('settings.performance.copyFailed')
        : t('settings.performance.copy')

  return (
    <>
      <SettingRow
        card
        label={t('settings.performance.workingSet')}
        description={t('settings.performance.description')}
        more={
          snapshot !== undefined ? (
            <>
              {staleLine !== null ? (
                <p className="mt-[var(--space-1)] text-xs text-[var(--error)]" role="status">
                  {staleLine}
                </p>
              ) : null}
              <p className="mt-[var(--space-1)] text-sm font-semibold tabular-nums text-[var(--text)]">
                {formatWorkingSetKiB(snapshot.totalWorkingSetKiB)}
              </p>
              <p className="mt-[var(--space-0-5)] text-xs text-[var(--text-dim)]">
                {t('settings.performance.workingSetNote')}
              </p>
              <p className="mt-[var(--space-1)] text-xs tabular-nums text-[var(--text)]">
                {startupText(
                  t('settings.performance.windowReady'),
                  snapshot.windowReadyMs,
                  t('settings.performance.notYet')
                )}
                {' · '}
                {startupText(
                  t('settings.performance.firstRender'),
                  snapshot.firstRenderMs,
                  t('settings.performance.notYet')
                )}
              </p>
              <p className="text-xs text-[var(--text-dim)]">
                {t('settings.performance.startupNote')}
              </p>
              <p className="mt-[var(--space-1)] text-xs tabular-nums text-[var(--text)]">
                {t('settings.performance.mainHeap')} {formatByteSize(snapshot.mainHeapUsedBytes)}
                {rendererHeapBytes === null
                  ? ''
                  : ` · ${t('settings.performance.rendererHeap')} ${formatByteSize(rendererHeapBytes)}`}
              </p>
              <p className="mt-[var(--space-1)] text-xs text-[var(--text)]">
                {`${t('settings.performance.sockets')}: ${t(PLATFORM_LABEL_KEYS.vrchat)} ${t(SOCKET_KEYS[snapshot.sockets.vrchat])} · ${t(PLATFORM_LABEL_KEYS.chilloutvr)} ${t(SOCKET_KEYS[snapshot.sockets.chilloutvr])}`}
              </p>
            </>
          ) : (
            <p className="mt-[var(--space-1)] text-xs text-[var(--text-dim)]" role="status">
              {errorUpdateCount > 0
                ? t('settings.performance.unavailable')
                : t('settings.performance.measuring')}
            </p>
          )
        }
      >
        <button
          type="button"
          data-copy-state={copyState}
          disabled={snapshot === undefined}
          onClick={() => {
            if (snapshot === undefined) return
            copy(formatPerformanceReport(snapshot, readRendererJsHeapBytes(), staleLine))
          }}
          className={SETTINGS_BUTTON}
        >
          {copyWord}
        </button>
        <span role="status" className="sr-only">
          {copyState === 'idle' ? '' : copyWord}
        </span>
      </SettingRow>

      {snapshot !== undefined ? (
        <div className="setting-card">
          <SettingText
            label={t('settings.performance.processes')}
            description={
              snapshot.cpuIntervalMs === null
                ? t('settings.performance.cpuNote')
                : t('settings.performance.cpuInterval', {
                    seconds: (snapshot.cpuIntervalMs / 1000).toFixed(1)
                  })
            }
          />
          <table className="mt-[var(--space-2)] w-full text-xs">
            <caption className="sr-only">{t('settings.performance.processes')}</caption>
            <thead>
              <tr className="text-[var(--text-dim)]">
                <th scope="col" className="pb-[var(--space-1)] text-left font-medium">
                  {t('settings.performance.process')}
                </th>
                <th scope="col" className="pb-[var(--space-1)] text-right font-medium">
                  {t('settings.performance.memory')}
                </th>
                <th scope="col" className="pb-[var(--space-1)] text-right font-medium">
                  {t('settings.performance.cpu')}
                </th>
              </tr>
            </thead>
            <tbody>
              {snapshot.processes.map((entry) => (
                <tr key={entry.pid} className="text-[var(--text)]">
                  <th scope="row" className="py-[2px] text-left font-medium">
                    {t(KIND_LABEL_KEYS[entry.kind])}
                    {entry.name !== null ? (
                      <span className="font-normal text-[var(--text-dim)]"> {entry.name}</span>
                    ) : null}
                    <span className="font-normal tabular-nums text-[var(--text-dim)]">
                      {' '}
                      {entry.pid}
                    </span>
                  </th>
                  <td className="py-[2px] text-right tabular-nums">
                    {formatWorkingSetKiB(entry.workingSetKiB)}
                  </td>
                  <td className="py-[2px] text-right tabular-nums">
                    {entry.cpuPercent === null
                      ? t('settings.performance.measuring')
                      : formatCpuPercent(entry.cpuPercent)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </>
  )
}
