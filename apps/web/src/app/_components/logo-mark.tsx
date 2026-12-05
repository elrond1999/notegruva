/**
 * The Notegruva logo: a pixel-art eighth note on a 16 by 16 grid. Inline so it
 * takes `currentColor` (ink in light mode, paper in dark) and stays crisp at
 * integer multiples of 16 px. Next to the wordmark it sits on the text
 * baseline like a glyph: 16 px beside the 18 px header wordmark. The path is generated from
 * `.claude/skills/brand/grids.mjs` (variant a-slim) by `build-icons.mjs`; the
 * favicon, Apple touch icon and the marketing site share the same grid.
 */
export function LogoMark({ size = 16 }: { size?: number }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
      style={{ display: "block", flexShrink: 0 }}
    >
      <path
        fill="currentColor"
        d="M8 0h2v1h-2zM8 1h1v1h-1zM10 1h1v1h-1zM8 2h1v1h-1zM11 2h1v1h-1zM8 3h1v1h-1zM12 3h1v1h-1zM8 4h1v1h-1zM12 4h1v1h-1zM8 5h1v1h-1zM13 5h1v1h-1zM8 6h1v1h-1zM13 6h1v1h-1zM8 7h1v1h-1zM12 7h1v1h-1zM8 8h1v1h-1zM11 8h1v1h-1zM8 9h1v1h-1zM8 10h1v1h-1zM5 11h4v1h-4zM3 12h6v1h-6zM2 13h7v1h-7zM2 14h6v1h-6zM3 15h4v1h-4z"
      />
    </svg>
  );
}
