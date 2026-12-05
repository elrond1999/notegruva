import "./note-spinner.css"

export interface NoteSpinnerProps {
  /** Width and height in px. Defaults to a little above the font size, to sit in a line of text. */
  size?: number
  /** What the wait is for, read out instead of the ring. */
  label?: string
}

/**
 * The app's one spinner: a still eighth note inside a spinning ring. Use it
 * for any wait where we can't show how far along we are, inline in text or
 * as a step's mark in a list (16 to 18 px, the size of a check circle).
 * Always in the accent colour, so it looks the same everywhere.
 */
export function NoteSpinner({ size, label = "Laster" }: NoteSpinnerProps) {
  const side = size ?? "1.25em"
  return (
    <svg
      className="note-spinner"
      role="status"
      aria-label={label}
      width={side}
      height={side}
      viewBox="0 0 18 18"
      fill="none"
    >
      <circle cx="9" cy="9" r="8" stroke="currentColor" strokeOpacity="0.25" strokeWidth="1.5" />
      <path
        className="note-spinner-arc"
        d="M9 1a8 8 0 0 1 8 8"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <svg x="5" y="3.5" width="8" height="11" viewBox="0 0 20 28" fill="currentColor">
        <ellipse cx="7" cy="22" rx="5.6" ry="4" transform="rotate(-22 7 22)" />
        <rect x="11.2" y="2" width="1.7" height="20" />
        <path d="M12.9 2c0 5 6.5 6 4.6 13 0-4-2.6-6.2-4.6-6.8z" />
      </svg>
    </svg>
  )
}
