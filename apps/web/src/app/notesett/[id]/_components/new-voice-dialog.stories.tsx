import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { useState } from "react"
import type { SetVoice } from "@/lib/voice-similar"
import { NewVoiceDialogView, type NewVoiceDialogViewProps, type NewVoiceValues } from "./new-voice-dialog"

export default { title: "New Voice Dialog" } satisfies Meta

const noop = () => {}

const VOICES: SetVoice[] = [
  { instrument: { name: "trumpet", key: "Bb", voice: 1 }, heading: "1st Bb Trumpet" },
  { instrument: { name: "trumpet", key: "Bb", voice: 2 }, heading: "2nd Bb Trumpet" },
  { instrument: { name: "tuba", key: "", voice: 1 }, heading: "Tuba" },
]

// What OCR read at the top of the Hal Leonard page (set 6Spjdm79JVYYfehz3Iy9q).
const SUGGESTIONS = ["BASS LINE REINFORCEMENT", "Themes from JURASSIC PARK", "Composed by JOHN WILLIAMS"]

function Open({ initial, ...props }: Partial<NewVoiceDialogViewProps> & { initial?: Partial<NewVoiceValues> }) {
  const [values, setValues] = useState<NewVoiceValues>({
    name: SUGGESTIONS[0],
    group: null,
    asTyped: false,
    ...initial,
  })
  return (
    <NewVoiceDialogView
      open
      onOpenChange={noop}
      pageName="scan-0412.pdf, side 37"
      suggestions={SUGGESTIONS}
      voices={VOICES}
      values={values}
      onChange={setValues}
      pending={false}
      error={null}
      onSubmit={noop}
      {...props}
    />
  )
}

/** As it opens: the page's top line is the name, and since Notegruva does not
 *  know it, a section must be chosen before "Lag stemmen" is live. */
export const NeedsSection: StoryFn = () => <Open />

/** Section chosen: ready to make the voice. */
export const Ready: StoryFn = () => <Open initial={{ group: "tuba-bass" }} />

/** The name is a voice the set already has: the page goes there, no section. */
export const ExistingVoice: StoryFn = () => <Open initial={{ name: "Trompet 2" }} />

/** The parser reads an instrument the set has no row for: a normal voice. */
export const KnownInstrument: StoryFn = () => <Open initial={{ name: "3rd Bb Trumpet" }} />

/** The parser reads "tuba" out of a longer name. "Lag ... som egen stemme"
 *  keeps the name as a voice of its own. */
export const ReadsAsAnotherVoice: StoryFn = () => <Open initial={{ name: "Bass Line Reinforcement (Tuba)" }} />

/** After "Lag ... som egen stemme": a custom voice again, so it needs a section. */
export const OwnVoice: StoryFn = () => (
  <Open initial={{ name: "Bass Line Reinforcement (Tuba)", asTyped: true, group: "tuba-bass" }} />
)

/** No OCR text on the page: an empty name and no suggestions. */
export const NoSuggestions: StoryFn = () => <Open suggestions={[]} initial={{ name: "" }} />

export const Saving: StoryFn = () => <Open initial={{ group: "tuba-bass" }} pending />

export const Failed: StoryFn = () => (
  <Open initial={{ group: "tuba-bass" }} error="Stemmen ble ikke laget. Prøv igjen." />
)
