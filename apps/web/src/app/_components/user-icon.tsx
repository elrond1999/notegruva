/**
 * A person in a circle, in the text colour: the top bar's user menu. Drawn by
 * hand like the cog (`gear-icon.tsx`), since the app has no icon library.
 */
export function UserIcon({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <circle cx="8" cy="8" r="7.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="8" cy="6.3" r="2.4" fill="currentColor" />
      <path d="M 3.6 12.9 C 4.3 10.6 6 9.6 8 9.6 C 10 9.6 11.7 10.6 12.4 12.9 C 11.2 14 9.7 14.6 8 14.6 C 6.3 14.6 4.8 14 3.6 12.9 Z" fill="currentColor" />
    </svg>
  )
}
