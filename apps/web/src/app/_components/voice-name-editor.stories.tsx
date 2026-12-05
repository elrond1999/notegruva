import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { useState } from "react"
import { Flex, Theme } from "@radix-ui/themes"
import { voiceNameId } from "@/lib/voice-names"
import { findSameSetVoices, suggestLibraryNames, voiceMeant } from "@/lib/voice-similar"
import { LightboxTitle } from "./voice-name-editor"

export default { title: "Voice Name Editor" } satisfies Meta

const self = { name: "mallet percussion", key: "", voice: 1 }
const others = [
  { instrument: { name: "percussion", key: "", voice: 1 }, heading: "Percussion I (Snare Drum, Bass Drum)" },
  { instrument: { name: "tuba", key: "", voice: 1 }, heading: "Tuba" },
]
const library = [{ [voiceNameId({ name: "percussion", key: "", voice: 1 })]: "Slagverk 1" }]

/** The lightbox's title on its dark frame, with the real name check. Open the ✎
 *  and type "Percussion I" for the merge offer. */
export const LightboxTitleOnFrame: StoryFn = () => {
  const [name, setName] = useState("Mallet Percussion")
  const [log, setLog] = useState("")
  return (
    <Theme appearance="dark" accentColor="bronze" grayColor="sand" hasBackground={false}>
      <Flex direction="column" gap="3" p="4" style={{ background: "rgb(24, 16, 10)", minHeight: 420 }}>
        <Flex align="center" style={{ minHeight: 36 }}>
          <LightboxTitle
            text={`${name} · side 1 av 2`}
            detail="(Marimba, Chimes)"
            rename={{
              value: name,
              renamed: name !== "Mallet Percussion",
              pageCount: 2,
              onSave: async (typed, opts) => {
                const next = typed.trim()
                if (!opts?.keep && next) {
                  const sameSet = findSameSetVoices(next, self, others)
                  const offered = suggestLibraryNames(next, voiceMeant(next, self), library)
                  if (sameSet.length > 0 || offered.length > 0) return { saved: false, sameSet, library: offered }
                }
                setName(next || "Mallet Percussion")
                return { saved: true }
              },
              onMerge: async (target) => setLog(`Sidene flyttet til ${target.heading}`),
            }}
          />
        </Flex>
        {log && <span style={{ color: "white" }}>{log}</span>}
      </Flex>
    </Theme>
  )
}
