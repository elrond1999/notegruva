import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { Button, Flex, IconButton } from "@radix-ui/themes"
import { useState } from "react"
import { NoteSetRowView, type NoteSetRowViewProps } from "./note-set-row-view"
import { SelectionCheckboxView } from "./set-selection-view"
import { SectionHeading } from "../notesett/_components/section-heading"

export default { title: "Note Set Row" } satisfies Meta

const base: NoteSetRowViewProps = {
  id: "a",
  title: "Loch Lomond",
  composer: null,
  lyricist: null,
  arranger: ["Ralph Ford"],
  recordingArtist: null,
  fileCount: 14,
  coverFileId: "cover-a",
  status: "voices_complete",
  statusDetail: "14 av 14 stemmer",
  voicesFound: 14,
  voicesTotal: 14,
}

/** A stand-in for the delete button, which imports a server action. */
const trash = (
  <IconButton size="1" variant="soft" color="gray" highContrast aria-label="Slett notesett">
    ×
  </IconButton>
)

const rows: NoteSetRowViewProps[] = [
  {
    ...base,
    id: "p",
    title: null,
    arranger: null,
    fileCount: 6,
    status: "processing",
    statusDetail: null,
    newMarker: "set",
    voicesTotal: 0,
    voicesFound: 0,
  },
  {
    ...base,
    id: "ap",
    title: "Home Alone",
    arranger: ["John Williams", "Paul Lavender"],
    fileCount: 42,
    status: "approved",
    statusDetail: null,
    voicesFound: 18,
    voicesTotal: 18,
  },
  { ...base, id: "r", fileCount: 30, statusWarning: "2 sider uten stemme" },
  {
    ...base,
    id: "m1",
    title: "A Christmas Suite",
    arranger: ["Alfred Reed"],
    fileCount: 51,
    status: "missing_voices",
    statusDetail: "mangler Tuba, Fløyte 2",
    voicesFound: 16,
    voicesTotal: 18,
    newMarker: "pages",
  },
  {
    ...base,
    id: "m2",
    title: "The Hunchback of Notre Dame",
    arranger: ["Alan Menken", "Johnnie Vinson"],
    fileCount: 33,
    status: "missing_voices",
    statusDetail: "mangler 6 stemmer",
    voicesFound: 14,
    voicesTotal: 20,
  },
  {
    ...base,
    id: "m3",
    title: "Locomotive Chase",
    arranger: ["Robert W. Smith"],
    fileCount: 9,
    status: "missing_voices",
    statusDetail: "mangler 9 stemmer",
    voicesFound: 6,
    voicesTotal: 15,
  },
  {
    ...base,
    id: "f",
    title: "Highlights from How to Train Your Dragon: The Hidden World",
    arranger: ["Sean O'Loughlin"],
    fileCount: 22,
    status: "voices_complete",
    statusDetail: "ingen oversiktsside å sjekke mot",
    voicesFound: 1,
    voicesTotal: 0,
  },
  {
    ...base,
    id: "x",
    title: "Gabriel's Oboe",
    fileCount: 12,
    status: "failed",
    statusDetail: null,
    voicesFound: 0,
    voicesTotal: 0,
  },
]

/** The home page's "I arbeid" list, in the default order ("Nærmest ferdig"). */
export const List: StoryFn = () => {
  const [ticked, setTicked] = useState<Set<string>>(new Set(["m1"]))
  return (
    <Flex direction="column" gap="4" p="4">
      <SectionHeading title="I arbeid" count={rows.length + 1} description="Ikke lastet opp til Styreportalen ennå" />
      <div className="set-rows">
        <NoteSetRowView
          {...base}
          id="s"
          title={null}
          arranger={null}
          fileCount={10}
          status="collecting"
          staging={{ batchId: "b", status: "open", processed: 3, total: 10 }}
          rowAction={
            <Button size="1" variant="soft">
              Sorter nå
            </Button>
          }
          controls={trash}
        />
        {rows.map((r) => (
          <NoteSetRowView
            key={r.id}
            {...r}
            selected={ticked.has(r.id)}
            checkbox={
              <SelectionCheckboxView
                checked={ticked.has(r.id)}
                onToggle={() =>
                  setTicked((prev) => {
                    const next = new Set(prev)
                    if (next.has(r.id)) next.delete(r.id)
                    else next.add(r.id)
                    return next
                  })
                }
              />
            }
            controls={trash}
          />
        ))}
      </div>
    </Flex>
  )
}

/** Uploading to Styreportalen: the sync step and its progress take the voices' place. */
export const Syncing: StoryFn = () => (
  <Flex direction="column" p="4">
    <div className="set-rows">
      <NoteSetRowView {...base} status="syncing" sync={{ detail: "Laster opp side 4 av 14", percent: 30 }} />
      <NoteSetRowView
        {...base}
        id="q"
        title="Hymn"
        status="syncing"
        sync={{ detail: "Venter i køen", percent: null }}
      />
    </div>
  </Flex>
)
