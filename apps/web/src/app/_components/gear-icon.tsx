/** Teeth on the cog, and the radii (in a 16-unit box) of its body and tips. */
const TEETH = 8
const BODY = 5.4
const TIP = 7.4
const HOLE = 2.3

/** Degrees either side of a tooth's centre: at its base, and at its tip. */
const BASE_HALF = 16
const TIP_HALF = 9

function point(radius: number, degrees: number): string {
  const rad = (degrees * Math.PI) / 180
  return `${(8 + radius * Math.cos(rad)).toFixed(2)} ${(8 + radius * Math.sin(rad)).toFixed(2)}`
}

/** The cog's outline, a hole in the middle (even-odd fill). Built once. */
const COG_PATH = (() => {
  const outline = Array.from({ length: TEETH }, (_, i) => {
    const a = (i * 360) / TEETH
    return [
      point(BODY, a - BASE_HALF),
      point(TIP, a - TIP_HALF),
      point(TIP, a + TIP_HALF),
      point(BODY, a + BASE_HALF),
    ].join(" L ")
  }).join(" L ")
  const hole = `M ${8 + HOLE} 8 A ${HOLE} ${HOLE} 0 1 0 ${8 - HOLE} 8 A ${HOLE} ${HOLE} 0 1 0 ${8 + HOLE} 8 Z`
  return `M ${outline} Z ${hole}`
})()

/** A settings cog in the text colour. The app has no icon library. */
export function GearIcon({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d={COG_PATH} fill="currentColor" fillRule="evenodd" />
    </svg>
  )
}
