import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { OpenHistoryList } from '../queries/history'
import LoadFailed from './LoadFailed'

/** A list of saved history: its rows with Show older under them, or why there
 *  are none. "Empty" is said only of an answer. */
export default function HistoryListBody({
  list,
  loading,
  error,
  empty,
  children
}: {
  list: Pick<
    OpenHistoryList<unknown>,
    'rows' | 'isReading' | 'failed' | 'hasMore' | 'showOlder' | 'retry'
  >
  /** Already translated, like `error`. */
  loading: string
  error: string
  empty: ReactNode
  /** The rows. */
  children: ReactNode
}): ReactNode {
  const { t } = useTranslation()
  if (list.failed) return <LoadFailed message={error} onRetry={list.retry} />
  if (list.rows.length === 0) {
    return list.isReading ? <p className="text-sm text-[var(--text-dim)]">{loading}</p> : empty
  }
  return (
    <>
      {children}
      {list.hasMore && (
        <div className="mt-[var(--space-3)] flex justify-center">
          <button
            type="button"
            onClick={list.showOlder}
            className="rounded-control bg-[var(--control-fill)] px-[var(--space-4)] py-[var(--space-2)] text-xs font-medium text-[var(--text-dim)] hover:bg-[var(--control-fill-hover)] hover:text-[var(--text)] motion-safe:transition-colors"
          >
            {t('activity.showOlder')}
          </button>
        </div>
      )}
    </>
  )
}
