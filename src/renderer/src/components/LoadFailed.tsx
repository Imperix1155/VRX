import RetryButton from './RetryButton'

/** Nothing could be loaded here: what failed, in words, and Retry beside it. */
export default function LoadFailed({
  message,
  onRetry
}: {
  /** Already translated. */
  message: string
  onRetry: () => void
}): React.JSX.Element {
  return (
    <div className="flex items-center gap-[var(--space-3)]">
      <p className="text-sm text-[var(--error)]">{message}</p>
      <RetryButton onRetry={onRetry} />
    </div>
  )
}
