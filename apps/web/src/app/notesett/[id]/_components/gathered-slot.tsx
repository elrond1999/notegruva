import { loadUndoableGather } from "@/lib/text-gather"
import { GatheredItem } from "./gathered-item"

/** "Angre" for the pages gathered into this set, loaded apart from the page
 *  like `UnsortedSuggestionSlot`. Shown without the flag too: pages gathered
 *  before it was removed can still be put back. */
export async function GatheredSlot({ orgId, noteSetId }: { orgId: string; noteSetId: string }) {
  const gather = await loadUndoableGather(orgId, noteSetId)
  return gather ? <GatheredItem key={gather.id} noteSetId={noteSetId} gather={gather} /> : null
}
