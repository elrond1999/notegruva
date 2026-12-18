export const dynamic = "force-dynamic"

import Link from "next/link"
import { Flex, Text } from "@radix-ui/themes"
import { getOrgId } from "@/lib/auth"
import { DEMO_LIMIT_MESSAGE, SUPPORT_EMAIL, getDemoState } from "@/lib/org-plan"
import { DemoNotice } from "@/app/_components/demo-notice"
import { closeQuietBatches } from "@/lib/ingest-batch"
import { loadBatchSummaries } from "@/lib/batch-summary"
import { listPickableSets } from "@/lib/pickable-sets"
import { orgHasFeature } from "@/lib/org-features"
import { countUnsortedPages, loadStagingArea } from "@/lib/staging-area"
import { HomeDropzone } from "@/app/_components/home-dropzone"
import { UploadFilesButton } from "@/app/_components/upload-files-button"
import { AutoRefresh } from "@/app/notesett/_components/auto-refresh"
import { BatchItem } from "./_components/batch-item"
import { StagingArea } from "./_components/staging-area"
import { FILER_TABS, FILES_LEAD, FilerHeader, STAGING_LEAD } from "./_components/filer-header"

/** Batches to show; older ones are history the batch log under Innstillinger
 *  also keeps. */
const BATCH_LIMIT = 30

/**
 * The files page, one tab at a time (`?fane=`, like Innstillinger), and only
 * the open tab's data is loaded:
 *
 * - *Usorterte sider* (the default): the staging area, every page that is in
 *   no note set, waiting for a person to place it (docs/use-cases.md, UC-7).
 *   Grouping puts pages here when it has no strong enough signal; a person
 *   puts pages here with "Flytt til usorterte" on a set's page.
 * - *Innleveringer*: what came in, file by file, what is being processed,
 *   what needs a decision, and where every page ended up. The entry point for
 *   "I scanned a stack, where is it?". See docs/use-cases.md, *Workflow* → *1*.
 */
export default async function FilerPage({ searchParams }: { searchParams: Promise<{ fane?: string }> }) {
  const [orgId, { fane }] = await Promise.all([getOrgId(), searchParams])
  const active = FILER_TABS.find((t) => t === fane) ?? FILER_TABS[0]
  return active === "innleveringer" ? <FilesTab orgId={orgId} /> : <StagingTab orgId={orgId} />
}

/** *Innleveringer*: every batch, newest first. Files dropped anywhere on it
 *  upload. */
async function FilesTab({ orgId }: { orgId: string }) {
  // Same backstop as the home page: close batches whose quiet time passed.
  await closeQuietBatches(orgId)
  // The tab's count is read after that, so it agrees with the cards below.
  const [batches, pickable, demo, unsorted] = await Promise.all([
    loadBatchSummaries(orgId, BATCH_LIMIT),
    listPickableSets(orgId),
    getDemoState(orgId),
    countUnsortedPages(orgId),
  ])
  const active = batches.some(
    (b) => b.state === "receiving" || b.state === "sorting" || b.state === "processing",
  )
  // The batches' sets, so the cards keep in step with the activity pill (auto-refresh.tsx).
  const shownSets = batches.flatMap((b) => b.sets)
  const processingSteps = Object.fromEntries(
    shownSets.filter((s) => s.status === "processing").map((s) => [s.id, s.pipelineStatus]),
  )

  return (
    <HomeDropzone lockedMessage={demo.demo && demo.exhausted ? DEMO_LIMIT_MESSAGE : null}>
      <AutoRefresh active={active} steps={processingSteps} shown={shownSets.map((s) => s.id)} />
      <Flex direction="column" gap="6">
        <FilerHeader
          active="innleveringer"
          unsorted={unsorted}
          lead={FILES_LEAD}
          action={<UploadFilesButton />}
          LinkComponent={Link}
        />

        {demo.demo && (
          <DemoNotice used={demo.used} limit={demo.limit} supportEmail={SUPPORT_EMAIL} />
        )}

        {batches.length === 0 ? (
          <Flex direction="column" align="center" gap="2" py="8">
            <Text size="3" color="gray" style={{ fontStyle: "italic" }}>
              Ingen innleveringer ennå.
            </Text>
            <Text size="2" color="gray">
              Last opp filer, eller slipp dem hvor som helst på siden.
            </Text>
          </Flex>
        ) : (
          <Flex direction="column" gap="4">
            {batches.map((batch) => (
              <BatchItem key={batch.id} batch={batch} pickable={pickable} />
            ))}
          </Flex>
        )}
      </Flex>
    </HomeDropzone>
  )
}

/** *Usorterte sider*: the staging area, every holder's pages to place. */
async function StagingTab({ orgId }: { orgId: string }) {
  const [area, pickable, unsorted, canGather] = await Promise.all([
    loadStagingArea(orgId),
    listPickableSets(orgId),
    countUnsortedPages(orgId),
    orgHasFeature(orgId, "gather"),
  ])
  const total = [...area.suggestions, ...area.sections].reduce((n, s) => n + s.pages.length, 0)
  // Pages read again by hand ("Kjør OCR på nytt") show as working until done.
  const reading = [...area.suggestions, ...area.sections].some((s) =>
    s.pages.some((p) => p.status === "pending" || p.status === "processing"),
  )

  return (
    <Flex direction="column" gap="6">
      <AutoRefresh active={reading} />
      <FilerHeader
        active="usorterte"
        unsorted={unsorted}
        lead={`${total > 0 ? `${total} ${total === 1 ? "side" : "sider"} venter på å bli plassert. ` : ""}${STAGING_LEAD}`}
        LinkComponent={Link}
      />
      <StagingArea area={area} pickable={pickable} canGather={canGather} />
    </Flex>
  )
}
