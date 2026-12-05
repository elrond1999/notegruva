/** Three bars, for "the archive in numbers". The app has no icon library. */
export function StatsIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M1 9h4v6h-4zM6 1h4v14h-4zM11 5h4v10h-4z" fill="currentColor" />
    </svg>
  )
}
