import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { Button, Flex, IconButton } from "@radix-ui/themes"
import { useRef, useState } from "react"
import { NoteSetCardView, type NoteSetCardViewProps } from "./note-set-card-view"
import { toggleSelection } from "./multi-select-model"
import { SelectionBarView, SelectionCheckboxView } from "./set-selection-view"
import { SectionHeading } from "../notesett/_components/section-heading"

export default { title: "Note Set Card" } satisfies Meta

const base: NoteSetCardViewProps = {
  id: "a",
  title: "Loch Lomond",
  composer: null,
  lyricist: null,
  arranger: ["Ralph Ford"],
  recordingArtist: null,
  fileCount: 14,
  coverFileId: null,
  status: "voices_complete",
  statusDetail: "14 av 14 stemmer",
}

/** Stand-ins for the controls, which import server actions. */
const trash = (
  <IconButton size="1" variant="soft" color="gray" highContrast aria-label="Slett notesett">
    ×
  </IconButton>
)
const sortNow = (
  <Button size="1" variant="soft">
    Sorter nå
  </Button>
)

const grid = { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: "var(--space-5)" }

export const Plain: StoryFn = () => <NoteSetCardView {...base} controls={trash} />

export const Collecting: StoryFn = () => (
  <NoteSetCardView {...base} title={null} fileCount={2} status="collecting" statusDetail={null} controls={trash} />
)

export const Processing: StoryFn = () => (
  <NoteSetCardView {...base} title={null} status="processing" statusDetail={null} newMarker="set" controls={trash} />
)

export const Failed: StoryFn = () => (
  <NoteSetCardView {...base} status="failed" statusDetail={null} newMarker="set" controls={trash} />
)

export const MissingVoices: StoryFn = () => (
  <NoteSetCardView {...base} status="missing_voices" statusDetail="mangler Tuba, Horn 2" controls={trash} />
)

/** Ready, but five pages got no voice: an amber warning beside the status. */
export const UnplacedPages: StoryFn = () => (
  <NoteSetCardView
    {...base}
    status="voices_complete"
    statusDetail="22 av 22 stemmer"
    statusWarning="5 sider uten stemme"
    controls={trash}
  />
)

export const Approved: StoryFn = () => <NoteSetCardView {...base} status="approved" statusDetail={null} controls={trash} />

export const Syncing: StoryFn = () => (
  <NoteSetCardView
    {...base}
    status="syncing"
    statusDetail={null}
    sync={{ detail: "Laster opp stemmer, 3 av 7", percent: 46 }}
  />
)

/** Just taken by the server: the first step, the bar barely started. */
export const SyncingConnecting: StoryFn = () => (
  <NoteSetCardView
    {...base}
    status="syncing"
    statusDetail={null}
    sync={{ detail: "Kobler til Styreportalen", percent: 2 }}
  />
)

/** Waiting behind another set of the same org. */
export const SyncingQueued: StoryFn = () => (
  <NoteSetCardView {...base} status="syncing" statusDetail={null} sync={{ detail: "Venter på tur", percent: null }} />
)

/** The home page with a set on its way: "I arbeid", then "Laster opp", then "Publisert". */
export const UploadingSection: StoryFn = () => (
  <Flex direction="column" gap="8">
    <Flex direction="column" gap="4">
      <SectionHeading title="I arbeid" count={1} description="Ikke lastet opp til Styreportalen ennå" />
      <div style={grid}>
        <NoteSetCardView {...base} title="Yuletide Festival" status="missing_voices" statusDetail="mangler Tuba" controls={trash} />
      </div>
    </Flex>
    <Flex direction="column" gap="4">
      <SectionHeading
        title="Laster opp"
        count={2}
        description="Går til Styreportalen nå. Du kan lukke siden, det fortsetter likevel."
      />
      <div style={grid}>
        <NoteSetCardView
          {...base}
          title="Theme From Spider-Man"
          fileCount={75}
          status="syncing"
          statusDetail={null}
          sync={{ detail: "Laster opp stemmer, 3 av 7, tildeler stemme", percent: 46 }}
        />
        <NoteSetCardView {...base} title="Amazing Grace" status="syncing" statusDetail={null} sync={{ detail: "Venter på tur", percent: null }} />
      </div>
    </Flex>
    <Flex direction="column" gap="4">
      <SectionHeading title="Publisert" count={1} description="Lastet opp til Styreportalen" done />
      <div style={grid}>
        <NoteSetCardView {...base} title="Gabriel's Oboe" status="synced" statusDetail={null} controls={trash} />
      </div>
    </Flex>
  </Flex>
)

export const Synced: StoryFn = () => <NoteSetCardView {...base} status="synced" statusDetail={null} controls={trash} />

export const New: StoryFn = () => <NoteSetCardView {...base} newMarker="set" controls={trash} />

/** Synced, then given pages by sorting: back to review, and the card says why. */
export const NewPagesAfterSync: StoryFn = () => (
  <NoteSetCardView
    {...base}
    newMarker="pages"
    pagesAddedAfterSync
    status="missing_voices"
    statusDetail="mangler Tuba"
    controls={trash}
  />
)

export const StagingOpen: StoryFn = () => (
  <NoteSetCardView
    {...base}
    title="Skanning fra skriveren"
    arranger={null}
    fileCount={9}
    status="collecting"
    statusDetail={null}
    newMarker="set"
    staging={{ batchId: "b", status: "open", processed: 4, total: 9 }}
    footerAction={sortNow}
    controls={trash}
  />
)

export const StagingClosed: StoryFn = () => (
  <NoteSetCardView
    {...base}
    title="Skanning fra skriveren"
    arranger={null}
    fileCount={9}
    status="processing"
    statusDetail={null}
    staging={{ batchId: "b", status: "closed", processed: 9, total: 9 }}
    controls={trash}
  />
)

/** The home page grid with every stage side by side. */
export const InContext: StoryFn = () => (
  <div style={grid}>
    <NoteSetCardView
      {...base}
      title="Skanning fra skriveren"
      arranger={null}
      status="collecting"
      statusDetail={null}
      staging={{ batchId: "b", status: "open", processed: 4, total: 9 }}
      footerAction={sortNow}
      controls={trash}
    />
    <NoteSetCardView {...base} title={null} status="processing" statusDetail={null} newMarker="set" controls={trash} />
    <NoteSetCardView {...base} title="Finlandia" status="failed" statusDetail={null} controls={trash} />
    <NoteSetCardView {...base} title="Highland Cathedral" status="missing_voices" statusDetail="mangler Tuba, Horn 2" newMarker="set" controls={trash} />
    <NoteSetCardView {...base} controls={trash} />
    <NoteSetCardView {...base} title="All I Want for Christmas Is You" statusDetail="22 av 22 stemmer" statusWarning="5 sider uten stemme" controls={trash} />
    <NoteSetCardView {...base} title="Amazing Grace" status="approved" statusDetail={null} controls={trash} />
    <NoteSetCardView {...base} title="Nessun dorma" status="syncing" statusDetail={null} sync={{ detail: "Kobler til Styreportalen", percent: 2 }} />
    <NoteSetCardView {...base} title="Gabriel's Oboe" status="synced" statusDetail={null} controls={trash} />
    <NoteSetCardView {...base} title="Sing, Sing, Sing" newMarker="pages" pagesAddedAfterSync status="missing_voices" statusDetail="mangler Tuba" controls={trash} />
  </div>
)

const barActions = {
  busy: null,
  error: null,
  uploadDisabledReason: null,
  onMerge: () => {},
  onApprove: () => {},
  onUpload: () => {},
  onCancel: () => {},
} as const

/** Three of four cards ticked, the bar floating at the bottom with every action. */
export const Selection: StoryFn = () => {
  const controls = (checked: boolean) => (
    <Flex gap="2" align="center">
      <SelectionCheckboxView checked={checked} onToggle={() => {}} />
      {trash}
    </Flex>
  )
  return (
    <>
      <div style={grid}>
        <NoteSetCardView {...base} id="a" title="Et lys imot mørketida" fileCount={52} selected controls={controls(true)} />
        <NoteSetCardView {...base} id="b" title="Highland Cathedral" status="missing_voices" statusDetail="mangler Tuba" selected controls={controls(true)} />
        <NoteSetCardView {...base} id="c" title="Amazing Grace" status="approved" statusDetail={null} selected controls={controls(true)} />
        <NoteSetCardView {...base} id="d" title="Finlandia" controls={controls(false)} />
      </div>
      <SelectionBarView {...barActions} count={3} approvable={2} uploadable={1} />
    </>
  )
}

/** Live: tick a box, hold Shift and tick another, and the run between them
 *  ticks (same rule as the page, from multi-select-model.ts). The bar counts. */
export const SelectionRange: StoryFn = () => {
  const ids = ["a", "b", "c", "d", "e", "f"]
  const titles = ["Et lys imot mørketida", "Highland Cathedral", "Amazing Grace", "Finlandia", "Gabriel's Oboe", "Sing, Sing, Sing"]
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const anchor = useRef<string | null>(null)
  const toggle = (id: string, range: boolean) => {
    const from = anchor.current
    anchor.current = id
    setSelected((prev) => toggleSelection(prev, ids, from, id, range))
  }
  return (
    <>
      <div style={grid}>
        {ids.map((id, i) => (
          <NoteSetCardView
            key={id}
            {...base}
            id={id}
            title={titles[i]}
            selected={selected.has(id)}
            controls={
              <Flex gap="2" align="center">
                <SelectionCheckboxView checked={selected.has(id)} onToggle={({ range }) => toggle(id, range)} />
                {trash}
              </Flex>
            }
          />
        ))}
      </div>
      {selected.size > 0 && <SelectionBarView {...barActions} count={selected.size} approvable={selected.size} uploadable={0} />}
    </>
  )
}

/** One ticked: "Slå sammen" needs two. */
export const SelectionBarOneTicked: StoryFn = () => (
  <SelectionBarView {...barActions} count={1} approvable={1} uploadable={0} />
)

/** A member: no upload button. */
export const SelectionBarMember: StoryFn = () => (
  <SelectionBarView {...barActions} count={2} approvable={2} uploadable={null} />
)

export const SelectionBarApproving: StoryFn = () => (
  <SelectionBarView {...barActions} count={2} approvable={2} uploadable={0} busy="approve" />
)

export const SelectionBarUploadRunning: StoryFn = () => (
  <SelectionBarView
    {...barActions}
    count={2}
    approvable={0}
    uploadable={2}
    uploadDisabledReason="En opplasting til Styreportalen kjører allerede"
  />
)

export const SelectionBarError: StoryFn = () => (
  <SelectionBarView
    {...barActions}
    count={3}
    approvable={0}
    uploadable={0}
    error="Vent til notesettene er ferdig behandlet"
  />
)
