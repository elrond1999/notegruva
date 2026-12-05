import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { Box } from "@radix-ui/themes"
import { RescanListView } from "./rescan-list-view"

export default { title: "Rescan List View" } satisfies Meta

const at = new Date("2026-10-31T10:15:00Z")

export const Several: StoryFn = () => (
  <Box p="4" style={{ maxWidth: 820 }}>
    <RescanListView
      onClear={() => undefined}
      pending={new Set(["s2|voice:Tuba||1|"])}
      sets={[
        {
          noteSetId: "s1",
          href: "/notesett/s1",
          title: "Loch Lomond",
          voices: [
            {
              key: "voice:Horn|F|2|",
              label: "Horn 2 (F)",
              pages: [{ id: "p1", updatedAt: null }],
              totalPages: 3,
              requestedAt: at,
              requestedBy: "hakon@example.no",
            },
            {
              key: "voice:Trompet|B♭|1|",
              label: "Trompet 1 (B♭)",
              pages: [
                { id: "p2", updatedAt: null },
                { id: "p3", updatedAt: null },
              ],
              totalPages: 2,
              requestedAt: at,
              requestedBy: null,
            },
          ],
        },
        {
          noteSetId: "s2",
          href: "/notesett/s2",
          title: "Highland Cathedral",
          voices: [
            {
              key: "voice:Tuba||1|",
              label: "Tuba",
              pages: [{ id: "p4", updatedAt: null }],
              totalPages: 1,
              requestedAt: at,
              requestedBy: "hakon@example.no",
            },
          ],
        },
      ]}
    />
  </Box>
)

export const Empty: StoryFn = () => (
  <Box p="4" style={{ maxWidth: 820 }}>
    <RescanListView sets={[]} onClear={() => undefined} />
  </Box>
)
