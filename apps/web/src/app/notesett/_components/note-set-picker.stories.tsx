import { useState } from "react"
import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { NoteSetPicker, pickableSetLabel, type PickableSet } from "./note-set-picker"

export default { title: "Note Set Picker" } satisfies Meta

// Titles from the band's real library (Tb2Y printer batch, 2026-11-17).
const sets: PickableSet[] = [
  { id: "ha", title: "A Home Alone Christmas", arranger: ["Paul Lavender"] },
  { id: "hf", title: "Home for Christmas", arranger: ["John Philip Hannevik", "Paul Lavender"] },
  { id: "gf", title: "Goddess of Fire", arranger: null },
  { id: "ll", title: "Loch Lomond", arranger: ["Frank Ticheli"] },
  { id: "lc", title: "The Great Locomotive Chase", arranger: null },
  { id: "fr", title: "Highlights from Frozen", arranger: ["Sean O'Loughlin"] },
  { id: "cs", title: "A Christmas Suite", arranger: ["Philip Sparke"] },
  { id: "ma", title: "Mars", arranger: ["Gustav Holst"] },
  { id: "sw", title: "Star Wars Saga", arranger: ["Johnnie Vinson"] },
  { id: "jb", title: "Jingle Bell Rock", arranger: null },
  { id: "rs", title: "Rudolph the Red-Nosed Reindeer", arranger: ["Johnnie Vinson"] },
  { id: "ws", title: null, arranger: null },
]

/** Holds `open` and prints what was picked, so a screenshot after keys
 *  proves which row Enter took. */
function Host({ candidateIds, withNew = true }: { candidateIds?: string[]; withNew?: boolean }) {
  const [open, setOpen] = useState(true)
  const [picked, setPicked] = useState("nothing yet")
  return (
    <>
      <output id="picked">picked: {picked}</output>
      <button onClick={() => setOpen(true)}>Åpne</button>
      <NoteSetPicker
        open={open}
        onOpenChange={setOpen}
        title="Hvor hører 3 sider til?"
        description="Sidene legges dit, og notesettet blir analysert på nytt."
        sets={sets}
        excludeId=""
        candidateIds={candidateIds}
        onPick={async (set) => setPicked(pickableSetLabel(set))}
        onPickNew={withNew ? async () => setPicked("new set") : undefined}
      />
    </>
  )
}

/** The staging area's "Legg i notesett…": nothing marked until you type or
 *  press ↓, so Enter on an empty field does nothing. */
export const Plain: StoryFn = () => <Host />

/** A suggestion that fits two sets: those two first, the first one marked. */
export const WithLikelySets: StoryFn = () => <Host candidateIds={["ll", "lc"]} />

/** A host that offers no "Nytt notesett" (moving pages out of a set). */
export const WithoutNewSet: StoryFn = () => <Host withNew={false} />
