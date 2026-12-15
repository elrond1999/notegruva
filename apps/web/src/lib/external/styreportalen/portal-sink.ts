/**
 * The body of `BrowserSink.ingest()`. Composes the Styreportalen page objects
 * into the end-to-end ingest flow described in
 * `docs/specs/third-party-ingest-styreportalen.md#end-to-end-ingest-flow`.
 */
import type { Page } from "playwright"
import type { Logger } from "@notegruva/log"
import { db } from "@/db/index"
import { noteSets } from "@/db/schema"
import { and, eq } from "drizzle-orm"
import {
  IngestAbortedError,
  RemoteValidationError,
  UnexpectedRemoteShapeError,
  UploadFailedError,
  checkAborted,
} from "../errors"
import { assemblePdf } from "../pdf-assemble"
import type {
  ExternalPart,
  IngestFile,
  IngestOptions,
  IngestPayload,
  IngestResult,
  IngestWarning,
} from "../types"
import { entryCompleteFlag } from "./complete-flag"
import { choosePages, diffNotefils, isSiblingFile, planNotefils, recordPart, sentPagesOf } from "./notefil-plan"
import type { PlannedPart } from "./notefil-plan"
import { CreatePage } from "./pages/create"
import { EntryPage } from "./pages/entry"
import { UploadPage } from "./pages/upload"
import { VoicesPage } from "./pages/voices"
import { matchVoice } from "./voice-match"
import { instrumentsOf, proposeMissingVoices } from "./voice-plan"
import type { ProposedVoice } from "./voice-plan"

/**
 * `log` is the sync's own logger (`SyncRecorder.log`): info lines are the step
 * trail in `fly logs` and Sentry breadcrumbs; warn lines are the soft
 * fallbacks that often mean the portal's UI changed, and become Sentry events.
 */
export async function runIngestFlow(
  page: Page,
  payload: IngestPayload,
  opts: IngestOptions,
  log: Logger,
): Promise<IngestResult> {
  if (!payload.title.trim()) {
    throw new RemoteValidationError("Tittel must be non-empty before ingest", "title")
  }

  // Create the voices the director confirmed first, before anything on the
  // portal changes, so the upload loop below finds them in its panel.
  const warnings: IngestWarning[] = []
  if (opts.createVoices && opts.createVoices.length > 0) {
    opts.onProgress?.({ type: "step", step: "create-voices" })
    warnings.push(...(await createConfirmedVoices(page, payload, opts.createVoices, opts, log)))
    checkAborted(opts.signal)
  }
  const notCreated = new Set(warnings.map((w) => w.voice))

  // Re-sync = send the difference (`docs/specs/third-party-ingest-styreportalen.md#re-ingest-policy`):
  // keep the entry an earlier sync made, unless someone deleted it in the
  // portal. Then start over with a new entry and an empty record. A first
  // upload into an existing entry (`#adding-to-an-existing-entry`) starts
  // here too, with that entry and an empty record.
  let externalId = payload.externalId
  let entryCreated = payload.entryCreated
  let parts: ExternalPart[] = [...payload.parts]
  // Where the browser is, so each voice knows how to reach a fresh upload page.
  let at: "upload" | "noteset" | "staged" = "noteset"
  if (externalId && !(await new EntryPage(page, externalId).exists())) {
    // A real deletion, or EntryPage.exists() no longer reads the page right
    // (then this makes a duplicate entry): worth a look either way.
    log.warn("entry is gone from the portal; creating a new one", { externalId })
    externalId = null
    entryCreated = null
    parts = []
    await saveSyncState(payload, {
      externalId: null,
      externalUrl: null,
      externalParts: null,
      externalEntryCreated: null,
    })
  } else if (externalId && parts.length === 0) {
    // An existing entry we have not uploaded into yet: link it now, so a
    // sync that stops halfway resumes into it rather than making a new one.
    // Unless an earlier run of ours made it, it is the band's.
    entryCreated = entryCreated ?? false
    await saveSyncState(payload, { externalId, externalEntryCreated: entryCreated })
  }
  checkAborted(opts.signal)

  // Plan before creating anything, so a set with nothing to upload leaves no
  // empty entry behind.
  const plan = planUpload(payload, parts, externalId)
  warnings.push(...plan.warnings)
  const planned = plan.planned

  const existed = externalId !== null
  if (!externalId) {
    opts.onProgress?.({ type: "step", step: "create-entry" })
    const createPage = new CreatePage(page)
    await createPage.open()
    checkAborted(opts.signal)

    await createPage.fillMetadata({
      title: payload.title,
      composer: payload.composer,
      arranger: payload.arranger,
      comment: buildCommentLines(payload),
    })
    checkAborted(opts.signal)

    externalId = await createPage.submit()
    entryCreated = true
    // Persist immediately so a crash mid-upload doesn't orphan the entry.
    await saveSyncState(payload, { externalId, externalEntryCreated: true })
    checkAborted(opts.signal)
    at = "upload"
  }

  let todo = planned.filter((p) => p.change !== "unchanged")

  // A new part whose voice the entry already has (a hand-made entry, or
  // one another note set filled): keep that file, upload nothing.
  const fresh = todo.filter((p) => p.change === "new")
  if (existed && fresh.length > 0) {
    opts.onProgress?.({ type: "step", step: "read-entry" })
    const uploaded = parts
    const already = await voicesAlreadyThere(page, new EntryPage(page, externalId), fresh, log)
    checkAborted(opts.signal)
    for (const [key, label] of already) {
      const { plan } = fresh.find((p) => p.plan.key === key)!
      if (isSiblingFile(plan, label, uploaded)) {
        already.delete(key)
        continue
      }
      log.info(`keeping the entry's own "${label}" for ${key}`)
      warnings.push({
        kind: "kept-existing",
        voice: key,
        message: `Oppføringen har allerede «${label}». Den filen er beholdt`,
      })
      parts = recordPart(parts, {
        key,
        label,
        notefilId: null,
        fingerprint: plan.fingerprint,
        uploadedAt: new Date().toISOString(),
        kept: true,
      })
    }
    if (already.size > 0) {
      todo = todo.filter((p) => !already.has(p.plan.key))
      await saveSyncState(payload, { externalParts: parts })
    }
  }
  log.info(`${todo.length} of ${planned.length} parts to send`, { externalId })
  if (process.env.NODE_ENV !== "production" && process.env.INGEST_FILE_LIMIT) {
    const limit = parseInt(process.env.INGEST_FILE_LIMIT, 10)
    if (Number.isFinite(limit) && limit > 0 && limit < todo.length) {
      log.info(`INGEST_FILE_LIMIT=${limit}: capping ${todo.length} → ${limit} notefils`)
      todo = todo.slice(0, limit)
    }
  }

  // Per-voice loop: the portal's upload page only supports staging ONE batch
  // of files at a time. After clicking "Knytt stemmer til fil" the file
  // input is removed from the DOM. To add another voice we must commit
  // (top-right "Last opp notefiler" → /noteset/<id>) and click that page's
  // own "Last opp notefiler" link to land on a fresh upload page. So each
  // voice = one upload-assign-commit cycle. See
  // `docs/specs/third-party-ingest-styreportalen.md#per-voice-upload-cycle-v1-implementation`.
  const uploadPage = new UploadPage(page, externalId)
  const entryPage = new EntryPage(page, externalId)
  const skipped: Array<{ filename: string; reason: string }> = []

  for (let i = 0; i < todo.length; i++) {
    checkAborted(opts.signal)
    const { plan, previous } = todo[i]
    log.info(`voice ${i + 1}/${todo.length}: ${plan.stemme} (${todo[i].change})`)
    opts.onProgress?.({
      type: "step",
      step: "upload",
      fileIndex: i + 1,
      total: todo.length,
      voice: plan.key,
    })

    if (at === "upload") {
      // We landed on /upload_notefiles/<id> from the create form submit, so
      // just defuse the beforeunload guard.
      await uploadPage.open()
    } else if (at === "noteset") {
      await entryPage.goToUploadPage()
      await uploadPage.defuseBeforeUnload()
    } else {
      // Previous voice was skipped → we're stuck on /upload_notefiles/<id>
      // with a staged-but-unassigned file. Reload to throw it away.
      await uploadPage.reloadFresh()
    }
    checkAborted(opts.signal)

    // Build the PDF on demand right before sending it, not all upfront, so
    // the user sees per-voice progress from the start.
    const content = await assemblePdf(plan.files.map((f) => ({ png: f.contentBuffer })))
    checkAborted(opts.signal)

    // The voice the file is found by afterwards. A shared part can sit under
    // several (`also`): one voice per instrument it names.
    let matched: string
    let also: string[] = []
    try {
      try {
        await uploadPage.uploadOne({ filename: plan.filename, content })
      } catch (err) {
        if (!(err instanceof UploadFailedError)) throw err
        // The portal sometimes ignores the file pick (its upload handler
        // was not bound yet). Load the page again, which drops anything
        // half-staged, and try once more.
        log.warn("portal ignored the file pick, retrying once", { voice: plan.stemme, externalId })
        await uploadPage.reloadFresh()
        checkAborted(opts.signal)
        await uploadPage.uploadOne({ filename: plan.filename, content })
      }
      checkAborted(opts.signal)

      opts.onProgress?.({
        type: "step",
        step: "assign-voices",
        fileIndex: i + 1,
        total: todo.length,
      })
      const voices = await uploadPage.assignVoiceToRow(plan.filename, [
        { label: plan.stemme, members: plan.members, other: plan.other },
      ])
      matched = voices[0] ?? plan.stemme
      also = voices.slice(1)
      checkAborted(opts.signal)

      await uploadPage.commit()
      checkAborted(opts.signal)
      // Confirm the file actually landed on /noteset/<id> before moving
      // on. Catches silent commits where the portal redirects but the file
      // didn't persist. The portal renames files using the matched panel
      // label (not what we uploaded), so verify by that.
      await entryPage.verifyVoiceUploaded(matched)
      checkAborted(opts.signal)
      at = "noteset"
    } catch (err) {
      if (err instanceof UnexpectedRemoteShapeError && /finnes ikke/i.test(err.message)) {
        log.info(`skipping voice ${i + 1}/${todo.length} (${plan.stemme}): ${err.message}`)
        skipped.push({ filename: plan.filename, reason: err.message })
        if (!notCreated.has(plan.key)) {
          warnings.push({
            kind: "missing-voice",
            voice: plan.key,
            message: "Stemmen finnes ikke i Styreportalen",
          })
        }
        at = "staged"
        continue
      }
      throw err
    }

    // The new file's id: the row with this voice that no earlier sync made.
    // On a replace this is also the real proof the upload landed, since
    // `verifyVoiceUploaded` is satisfied by the old file's row too.
    const known = new Set(parts.flatMap((p) => (p.notefilId ? [p.notefilId] : [])))
    const added = await entryPage.waitForNewNotefils(matched, known, { shared: also.length > 0 })
    checkAborted(opts.signal)
    if (added.length === 0 && previous) {
      throw new UnexpectedRemoteShapeError(
        `Fant ikke den nye filen for "${matched}" etter opplasting. Den gamle er ikke slettet`,
      )
    }
    if (added.length !== 1) {
      // The next re-sync can't replace this file: the entry page's file list
      // may read differently now.
      log.warn("could not tell the new file's id", { voice: matched, found: added })
    }

    // Replacing: the new version is in, so take the old one out.
    if (previous) {
      opts.onProgress?.({
        type: "step",
        step: "delete-old",
        fileIndex: i + 1,
        total: todo.length,
      })
      const kept = await deleteOldNotefil(entryPage, previous, opts, log)
      if (kept) warnings.push({ kind: "old-file-kept", voice: plan.key, message: kept })
    }

    parts = recordPart(parts, {
      key: plan.key,
      label: matched,
      filename: plan.filename,
      notefilId: added.length === 1 ? added[0] : null,
      fingerprint: plan.fingerprint,
      uploadedAt: new Date().toISOString(),
      pages: plan.files.length,
      sent: sentPagesOf(plan),
    })
    // After every part, so a sync that stops halfway resumes where it was.
    await saveSyncState(payload, { externalParts: parts })
  }

  if (skipped.length > 0) {
    log.info(`done with ${skipped.length} skipped voice(s)`, {
      skipped: skipped.map((s) => `${s.filename}: ${s.reason}`),
    })
  }

  // If the last voice was skipped, we're still on /upload_notefiles/<id>;
  // navigate to the noteset page so subsequent reads land cleanly.
  if (at !== "noteset") {
    await entryPage.open()
  }

  opts.onProgress?.({ type: "step", step: "read-back" })
  // Last, once the files are in: the set's own voice check decides the
  // entry's `Komplett` (the portal defaults it to "Ja").
  const complete = entryCompleteFlag({
    voicesComplete: payload.voicesComplete,
    warnings,
    entryCreated,
  })
  if (complete !== null) await entryPage.setComplete(complete)
  const externalUrl = entryPage.url()
  return { externalId, externalUrl, ingestedAt: new Date(), warnings }
}

/**
 * What a sync sends, before anything in the portal changes: the parts to
 * upload, replace or leave alone, and the warnings for the parts held back
 * (`not-approved`) or sent without some pages (`pages-left-out`). Throws when
 * there is nothing to send. Shared with the fake portal (`fake-portal.ts`),
 * so a local run reports what a real one would.
 */
export function planUpload(
  payload: IngestPayload,
  parts: ReadonlyArray<ExternalPart>,
  externalId: string | null,
): { planned: PlannedPart<IngestFile>[]; warnings: IngestWarning[] } {
  const warnings: IngestWarning[] = []
  const all = planNotefils(payload.files, payload.voiceNames)
  if (all.length === 0) {
    throw new UnexpectedRemoteShapeError("Note set has no uploadable files (score/instrument)")
  }
  // Only approved pages, if the director chose so: a part goes up without
  // the pages nobody approved; one with none (or fewer than its file in the
  // portal) is held back, and that file left alone.
  const { send, held, trimmed } = choosePages(all, payload.pages, parts)
  for (const part of held) {
    warnings.push({
      kind: "not-approved",
      voice: part.key,
      message: part.files.some((f) => f.approved === true)
        ? "Færre godkjente sider enn filen i Styreportalen, så den filen er beholdt"
        : "Ingen av sidene er godkjent, så stemmen ble ikke lastet opp",
    })
  }
  if (send.length === 0 && !externalId) {
    // A new entry with no file in it would be worse than none.
    throw new RemoteValidationError("Ingen stemmer har godkjente sider", "pages")
  }
  const planned = diffNotefils(send, parts)
  for (const p of planned) {
    const t = trimmed[p.plan.key]
    if (!t || p.change === "unchanged") continue
    warnings.push({
      kind: "pages-left-out",
      voice: p.plan.key,
      message: `${t.sent} av ${t.total} sider`,
    })
  }
  return { planned, warnings }
}

/**
 * Which of `todo`'s parts the entry already has a file for, by part key, with
 * the entry's voice. The voice a part would be uploaded under is the band's
 * voice its label matches (what the upload page does), so that is what we
 * look for among the entry's files. The band's list is only read when a
 * part looks like it could be there; without it we match the entry's voices
 * directly.
 */
async function voicesAlreadyThere(
  page: Page,
  entryPage: EntryPage,
  todo: ReadonlyArray<PlannedPart>,
  log: Logger,
): Promise<Map<string, string>> {
  const found = new Map<string, string>()
  const inEntry = await entryPage.voiceLabels()
  const maybe = todo.filter((p) => matchVoice(p.plan.stemme, inEntry) !== null)
  if (maybe.length === 0) return found

  let band: string[] = []
  try {
    const voicesPage = new VoicesPage(page)
    await voicesPage.open()
    band = (await voicesPage.list()).map((v) => v.name)
  } catch (err) {
    if (err instanceof IngestAbortedError) throw err
    log.warn("could not read the voice list, matching the entry's voices directly", {
      error: err instanceof Error ? err.message : String(err),
    })
  }

  const lower = new Map(inEntry.map((l) => [l.toLowerCase(), l]))
  for (const { plan } of maybe) {
    const voice = matchVoice(plan.stemme, band) ?? matchVoice(plan.stemme, inEntry)
    const there = voice ? lower.get(voice.toLowerCase()) : undefined
    if (there) found.set(plan.key, there)
  }
  return found
}

/**
 * Delete the file an earlier sync uploaded for a part that was just replaced.
 * Returns why the old file is still there, or null once it is gone. A failure
 * leaves both files in the entry, which is better than none: the director
 * sees a warning and can delete the old one by hand.
 */
async function deleteOldNotefil(
  entryPage: EntryPage,
  previous: ExternalPart,
  opts: IngestOptions,
  log: Logger,
): Promise<string | null> {
  if (!previous.notefilId) {
    return "Den gamle filen er ikke registrert. Slett den for hånd i Styreportalen"
  }
  try {
    await entryPage.deleteNotefil(previous.notefilId, previous.label)
    return null
  } catch (err) {
    checkAborted(opts.signal)
    const message = err instanceof Error ? err.message : "Unknown error"
    log.warn("could not delete the old file", {
      notefilId: previous.notefilId,
      voice: previous.label,
      error: message,
    })
    // Leave the page clean (a modal may still be open) for the next voice.
    await entryPage.reload()
    return `Den gamle filen ble ikke slettet (${message}). Slett den for hånd i Styreportalen`
  }
}

export async function saveSyncState(
  payload: IngestPayload,
  state: {
    externalId?: string | null
    externalUrl?: string | null
    externalParts?: ExternalPart[] | null
    externalEntryCreated?: boolean | null
  },
): Promise<void> {
  await db
    .update(noteSets)
    .set({ ...state, updatedAt: new Date() })
    .where(and(eq(noteSets.id, payload.noteSetId), eq(noteSets.orgId, payload.orgId)))
}

/**
 * Create the confirmed voices the band's list still lacks. The list is read
 * again here (not trusted from the earlier check) so a voice someone added in
 * the meantime is not created twice, and `create()` searches for each exact
 * name before adding it. The first failure ends the step: it is almost always
 * missing admin rights, which every later voice would hit too. A list we can't
 * read in full (paged) creates nothing. Either way the voices come back as
 * `create-failed` warnings and the upload skips them.
 */
async function createConfirmedVoices(
  page: Page,
  payload: IngestPayload,
  keys: ReadonlyArray<string>,
  opts: IngestOptions,
  log: Logger,
): Promise<IngestWarning[]> {
  const voicesPage = new VoicesPage(page)
  const wanted = new Set(keys)
  let proposals: ProposedVoice[]
  try {
    await voicesPage.open()
    proposals = proposeMissingVoices(
      instrumentsOf(payload.files),
      await voicesPage.list(),
    ).filter((p) => wanted.has(p.key))
  } catch (err) {
    if (err instanceof IngestAbortedError) throw err
    const message = err instanceof Error ? err.message : "Unknown error"
    log.warn("could not read the voice list before creating voices", { error: message })
    return keys.map((key) => ({
      kind: "create-failed" as const,
      voice: key,
      message: `Ble ikke opprettet: ${message}`,
    }))
  }

  for (let i = 0; i < proposals.length; i++) {
    checkAborted(opts.signal)
    opts.onProgress?.({
      type: "step",
      step: "create-voices",
      fileIndex: i + 1,
      total: proposals.length,
    })
    try {
      const outcome = await voicesPage.create(proposals[i])
      log.info(`voice "${proposals[i].name}" (${proposals[i].gruppe}): ${outcome}`)
    } catch (err) {
      if (err instanceof IngestAbortedError) throw err
      const message = err instanceof Error ? err.message : "Unknown error"
      // Usually no admin rights; the director sees it as a warning too.
      log.warn("could not create a voice", { voice: proposals[i].name, error: message })
      return proposals.slice(i).map((p) => ({
        kind: "create-failed" as const,
        voice: p.key,
        message: `Kunne ikke opprette «${p.name}»: ${message}`,
      }))
    }
  }
  return []
}

/**
 * Build the Kommentar field. Lines are labelled so the data is at least
 * legible when the portal can't index it. Empty when no leftover credits.
 *
 * See `docs/specs/third-party-ingest-styreportalen.md#data-model--notegruva--styreportalen`.
 */
function buildCommentLines(payload: IngestPayload): string {
  const lines: string[] = []
  if (payload.composer.length > 1) {
    lines.push(`Co-composer: ${payload.composer.slice(1).join(", ")}`)
  }
  if (payload.arranger.length > 1) {
    lines.push(`Co-arranger: ${payload.arranger.slice(1).join(", ")}`)
  }
  if (payload.lyricist.length > 0) {
    lines.push(`Lyricist: ${payload.lyricist.join(", ")}`)
  }
  if (payload.recordingArtist.length > 0) {
    lines.push(`Recording artist: ${payload.recordingArtist.join(", ")}`)
  }
  return lines.join("\n")
}
