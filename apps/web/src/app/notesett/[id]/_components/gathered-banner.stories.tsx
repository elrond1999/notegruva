import type { UndoableGather } from "@/lib/text-gather-types"
import { GatheredBanner } from "./gathered-banner"

export default { title: "Gathered banner" }

const gather: UndoableGather = {
  id: "g",
  ready: true,
  moved: 23,
  unsorted: 9,
  from: [{ title: "West Side Story", count: 14 }],
}
const noop = () => undefined

export const Ready = () => <GatheredBanner gather={gather} busy={false} error={null} onUndo={noop} />
export const WhileAnalyzed = () => (
  <GatheredBanner gather={{ ...gather, ready: false }} busy={false} error={null} onUndo={noop} />
)
export const Refused = () => (
  <GatheredBanner gather={gather} busy={false} error="Dette kan ikke angres lenger" onUndo={noop} />
)
