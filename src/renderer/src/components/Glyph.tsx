/** The frame every line icon shares: 24 units square, one stroke in the color
 *  of the text beside it. It is decoration, so the words carry the meaning. */
export default function Glyph({
  className = 'h-[18px] w-[18px]',
  ...svg
}: React.SVGProps<SVGSVGElement>): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
      {...svg}
      className={`flex-none ${className}`}
    />
  )
}
