import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { useState } from "react"
import type { PageEntry } from "@/app/_components/types"
import { UncategorisedSection } from "./uncategorised-section"

export default { title: "Uncategorised Section" } satisfies Meta

const page = (n: number): PageEntry => ({
  id: `scan-0412-${n}`,
  name: `scan-0412.pdf, side ${n}`,
  jobId: "story",
  cleanStatus: "done",
  activeStage: null,
  pageCategory: null,
})

const PAGES = [37, 38, 41, 52, 53].map(page)

function Section({ idle = true, pages = PAGES }: { idle?: boolean; pages?: PageEntry[] }) {
  const [last, setLast] = useState("ingenting trykket")
  return (
    <>
      {/* What the last click did, so a driven screenshot proves it. */}
      <output id="last">{last}</output>
      <UncategorisedSection
        pages={pages}
        onPageClick={(idx) => setLast(`åpnet ${pages[idx].id}`)}
        onPickVoice={idle ? (id) => setLast(`velg stemme for ${id}`) : undefined}
      />
    </>
  )
}

/** Five pages with no voice: each opens full size on a click, and has
 *  "Velg stemme" under it. */
export const Pages: StoryFn = () => <Section />

export const OnePage: StoryFn = () => <Section pages={PAGES.slice(0, 1)} />

/** While the set is still processing no page can be given a voice. */
export const Processing: StoryFn = () => <Section idle={false} />
