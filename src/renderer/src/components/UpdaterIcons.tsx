/** Updater icons, for the sidebar's update button and the Settings update row. */
import Glyph from './Glyph'

export function IconDownload(): React.JSX.Element {
  return (
    <Glyph>
      <path d="M12 3v12M7 12l5 5 5-5M5 21h14" />
    </Glyph>
  )
}

export function IconSpinner(): React.JSX.Element {
  return (
    <Glyph className="h-[18px] w-[18px] motion-safe:animate-spin">
      <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" />
    </Glyph>
  )
}

export function IconRestart(): React.JSX.Element {
  return (
    <Glyph>
      <path d="M20 12a8 8 0 1 1-2.34-5.66M20 4v6h-6" />
    </Glyph>
  )
}

export function IconExternalLink(): React.JSX.Element {
  return (
    <Glyph>
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14 21 3" />
    </Glyph>
  )
}
