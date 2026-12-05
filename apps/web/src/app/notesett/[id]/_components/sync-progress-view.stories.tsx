import { useEffect, useState } from "react"
import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { Flex, Text } from "@radix-ui/themes"
import type { IngestProgress } from "@/app/_components/external-sync"
import { NoteSpinner } from "@/app/_components/note-spinner"
import { EMPTY_TRAIL, syncSteps, trackProgress, type SyncPlan } from "@/app/_components/sync-steps"
import { SyncProgressView } from "./sync-progress-view"

export default { title: "Sync Progress View" } satisfies Meta

const firstUpload: SyncPlan = { createVoices: 2, newEntry: true }

function at(plan: SyncPlan, ...events: IngestProgress[]) {
  return syncSteps(plan, events.reduce(trackProgress, EMPTY_TRAIL))
}

function View({ plan, events, queued }: { plan: SyncPlan; events: IngestProgress[]; queued?: boolean }) {
  const { rows, percent } = at(plan, ...events)
  return (
    <SyncProgressView title="A Christmas Suite" queued={queued} rows={rows} percent={percent} onCancel={() => {}} />
  )
}

export const Queued: StoryFn = () => <View plan={firstUpload} events={[]} queued />

export const Starting: StoryFn = () => <View plan={firstUpload} events={[]} />

export const CreatingVoices: StoryFn = () => (
  <View plan={firstUpload} events={[{ step: "rehydrate" }, { step: "create-voices" }]} />
)

export const UploadingFiles: StoryFn = () => (
  <View
    plan={firstUpload}
    events={[
      { step: "rehydrate" },
      { step: "create-voices" },
      { step: "create-entry" },
      { step: "assign-voices", fileIndex: 3, total: 7 },
    ]}
  />
)

export const Resync: StoryFn = () => (
  <View
    plan={{ createVoices: 0, newEntry: false }}
    events={[{ step: "rehydrate" }, { step: "read-entry" }, { step: "delete-old", fileIndex: 2, total: 3 }]}
  />
)

const SCRIPT: IngestProgress[] = [
  { step: "rehydrate" },
  { step: "create-voices" },
  { step: "create-entry" },
  ...[1, 2, 3, 4, 5, 6, 7].flatMap((i): IngestProgress[] => [
    { step: "upload", fileIndex: i, total: 7 },
    { step: "assign-voices", fileIndex: i, total: 7 },
  ]),
  { step: "read-back" },
]

export const Simulated: StoryFn = () => {
  const [n, setN] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setN((v) => (v + 1) % (SCRIPT.length + 1)), 700)
    return () => clearInterval(t)
  }, [])
  return <View plan={firstUpload} events={SCRIPT.slice(0, n)} />
}

export const Spinner: StoryFn = () => (
  <Flex direction="column" gap="4" p="4">
    <Text size="2">
      <NoteSpinner /> Laster…
    </Text>
    <Flex gap="3" align="center">
      <NoteSpinner size={14} />
      <NoteSpinner size={18} />
      <NoteSpinner size={20} />
      <NoteSpinner size={40} />
    </Flex>
  </Flex>
)
