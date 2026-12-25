/**
 * The VRX wordmark (DESIGN.md §1): VT323, each letter in its own color, one
 * image to a screen reader. `className` gives its size and display.
 */
export default function Wordmark({ className }: { className: string }): React.JSX.Element {
  return (
    <span
      role="img"
      aria-label="VRX"
      className={`font-mono leading-none tracking-[2px] ${className}`}
    >
      <span style={{ color: 'var(--vrc)' }}>V</span>
      <span style={{ color: 'var(--bridge)' }}>R</span>
      <span style={{ color: 'var(--cvr)' }}>X</span>
    </span>
  )
}
