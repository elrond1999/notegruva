import type { ReactNode } from "react"

export type ScanTipArt = "cut" | "overview" | "cover"

const INK = "var(--gray-11)"
const FAINT = "var(--gray-a7)"
const PAPER = "var(--gray-1)"
const ACCENT = "var(--accent-9)"

/** One staff: five thin lines. */
function Staff({ x, y, width }: { x: number; y: number; width: number }) {
  return (
    <g stroke={FAINT} strokeWidth="0.7">
      {[0, 2, 4, 6, 8].map((dy) => (
        <line key={dy} x1={x} y1={y + dy} x2={x + width} y2={y + dy} />
      ))}
    </g>
  )
}

function Sheet({ x, y, width, height }: { x: number; y: number; width: number; height: number }) {
  return <rect x={x} y={y} width={width} height={height} rx="2" fill={PAPER} stroke={INK} strokeWidth="1.2" />
}

/** A small four-point sparkle. */
function Sparkle({ x, y, r }: { x: number; y: number; r: number }) {
  const k = r * 0.28
  return (
    <path
      d={`M${x} ${y - r} L${x + k} ${y - k} L${x + r} ${y} L${x + k} ${y + k} L${x} ${y + r} L${x - k} ${y + k} L${x - r} ${y} L${x - k} ${y - k} Z`}
      fill={ACCENT}
    />
  )
}

/** A big sheet cut in two, each half with its own voice name on top. */
function Cut() {
  const half = (x: number, tilt: number) => (
    <g transform={`rotate(${tilt} ${x + 27} 54)`}>
      <Sheet x={x} y={22} width={54} height={66} />
      <rect x={x + 6} y={28} width={20} height={4} rx="1" fill={ACCENT} />
      {[38, 52, 66].map((y) => (
        <Staff key={y} x={x + 6} y={y} width={42} />
      ))}
    </g>
  )
  return (
    <>
      {half(20, -4)}
      {half(86, 4)}
      <line x1="80" y1="24" x2="80" y2="96" stroke={ACCENT} strokeWidth="1.2" strokeDasharray="3 3" />
      <g stroke={INK} strokeWidth="1.4" fill={PAPER} strokeLinecap="round">
        <line x1="76" y1="11" x2="84" y2="25" />
        <line x1="84" y1="11" x2="76" y2="25" />
        <circle cx="74" cy="7" r="4" />
        <circle cx="86" cy="7" r="4" />
      </g>
    </>
  )
}

/** The overview page: every voice ticked off, one still missing. */
function Overview() {
  const rows = [30, 42, 54, 66, 78]
  return (
    <>
      <Sheet x={48} y={8} width={64} height={84} />
      <rect x={56} y={15} width={30} height={4} rx="1" fill={INK} />
      {rows.map((y, i) => {
        const missing = i === rows.length - 1
        return (
          <g key={y}>
            {missing ? (
              <circle cx={60} cy={y} r="3.5" fill="none" stroke={ACCENT} strokeWidth="1" strokeDasharray="2 1.5" />
            ) : (
              <>
                <circle cx={60} cy={y} r="3.5" fill={ACCENT} />
                <path
                  d={`M${58.2} ${y} l1.3 1.4 l2.4 -2.8`}
                  fill="none"
                  stroke={PAPER}
                  strokeWidth="1"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </>
            )}
            <rect x={68} y={y - 1.5} width={[34, 26, 30, 22, 28][i]} height="3" rx="1" fill={FAINT} />
          </g>
        )
      })}
      <text x="122" y="82" fontSize="16" fontWeight="600" fill={ACCENT}>
        ?
      </text>
    </>
  )
}

/** A front page with a picture on it, a bit proud of itself. */
function Cover() {
  return (
    <>
      <g transform="rotate(-5 80 50)">
        <Sheet x={50} y={8} width={60} height={84} />
        <rect x={58} y={16} width={44} height={44} rx="2" fill="var(--accent-a3)" stroke={ACCENT} strokeWidth="1" />
        {/* an eighth note */}
        <ellipse cx="75" cy="48" rx="6.5" ry="4.8" transform="rotate(-20 75 48)" fill={INK} />
        <path d="M80.5 46 V24 c1 6 9 6 8 15" fill="none" stroke={INK} strokeWidth="1.8" strokeLinecap="round" />
        <rect x={62} y={68} width={36} height={4} rx="1" fill={INK} />
        <rect x={68} y={77} width={24} height={3} rx="1" fill={FAINT} />
      </g>
      <Sparkle x={36} y={24} r={7} />
      <Sparkle x={126} y={18} r={5} />
      <Sparkle x={130} y={70} r={8} />
      <Sparkle x={30} y={76} r={4} />
    </>
  )
}

const ART: Record<ScanTipArt, () => ReactNode> = { cut: Cut, overview: Overview, cover: Cover }

/**
 * The small drawing above a tip in the scanning guide. Decoration only: the
 * tip's text says everything, so the drawing is hidden from screen readers.
 * Drawn in theme colours, so it follows light and dark mode.
 */
export function ScanTipArtwork({ kind }: { kind: ScanTipArt }) {
  const Art = ART[kind]
  return (
    <div
      aria-hidden
      style={{
        background: "var(--accent-a2)",
        borderRadius: "var(--radius-3)",
        padding: "var(--space-3)",
        display: "flex",
        justifyContent: "center",
      }}
    >
      <svg viewBox="0 0 160 100" width="100%" style={{ maxWidth: 220, height: "auto", display: "block" }}>
        <Art />
      </svg>
    </div>
  )
}
