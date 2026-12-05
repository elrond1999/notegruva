/**
 * Email ingestion channel — the machine-to-machine endpoint the Cloudflare
 * Email Worker (`apps/email-worker`) posts a parsed inbound message to.
 *
 * One message becomes one `email` batch (lib/ingest-batch.ts): every
 * supported attachment is landed through the same intake seam the browser
 * upload uses, and once Phase 1 is done the pages are sorted into songs and
 * matched against existing note sets like any other batch. The subject is
 * the batch's title hint, used only where no title can be read.
 *
 * Three gates, in order — each one records a row in `email_deliveries` before
 * answering, because mail that is silently dropped is indistinguishable from
 * mail that never arrived:
 *
 *  1. **The shared secret.** No session exists for inbound mail, so the caller
 *     proves it is our Email Worker with `EMAIL_INGEST_TOKEN`. This is the only
 *     gate that answers with a non-200: an unauthenticated caller gets 401 and
 *     no delivery row (it is not a delivery, it is a stranger).
 *  2. **The recipient token** decides *which* org (lib/org-inbox.ts). Unknown →
 *     rejected; the token is unguessable, so this is a stale address or a probe.
 *  3. **The sender allowlist** decides *whether* the mail is let in: the
 *     envelope sender must be an active WorkOS member of the org, or an address
 *     its director has approved (lib/allowed-senders.ts). A refused sender's
 *     usable attachments are *parked* (lib/email-hold.ts) so approving them
 *     later replays the mail instead of demanding it be sent again.
 *
 * A message can also fail all three gates and still have carried notes: above
 * roughly 18 MB every mail provider swaps the attachments for a link to its
 * own cloud, so zero attachments is not the same as nothing sent. The body is
 * scanned for those links (lib/email-share-links.ts) and they are recorded on
 * the delivery, so the log can say what actually happened and hand the
 * director the link.
 *
 * A rejection answers HTTP 200 with `accepted: false` and a reason. That is
 * deliberate: the Worker turns the reason into an SMTP rejection so the sender
 * gets a real bounce, and a non-2xx here would instead look like a transport
 * failure and be retried.
 */
import { db } from "@/db/index"
import { emailDeliveries } from "@/db/schema"
import { isSenderAllowed } from "@/lib/allowed-senders"
import { getOrgPlan } from "@/lib/auth"
import { holdAttachments } from "@/lib/email-hold"
import { deleteOldDeliveries } from "@/lib/email-retention"
import { classifyUpload } from "@/lib/ingest-intake"
import { addBatchFile, closeBatch, openBatch } from "@/lib/ingest-batch"
import { HOLD_TTL_MS, type HeldFile } from "@/lib/email-hold"
import { kickProcessing } from "@/lib/ingest-kick"
import { createId } from "@/lib/ids"
import { titleFromSubject } from "@/lib/email-subject"
import { inboxTokenFromAddress, resolveOrgByInboxToken } from "@/lib/org-inbox"
import { describeShareLinks, findShareLinks, type ShareLink } from "@/lib/email-share-links"
import { logger } from "@/lib/log"

const log = logger("email")

/** Delivery outcomes, mirroring the `email_delivery_status` enum. */
type DeliveryStatus =
  | "accepted"
  | "rejected_unknown_address"
  | "rejected_sender"
  | "rejected_no_attachments"
  | "rejected_share_link"
  | "failed"

interface DeliveryRecord {
  orgId: string | null
  toAddress: string
  fromAddress: string
  subject: string | null
  messageId: string | null
  attachmentCount: number
  /** Cloud links found in the body — see lib/email-share-links.ts. */
  shareLinks: ShareLink[]
}

async function logDelivery(
  record: DeliveryRecord,
  status: DeliveryStatus,
  reason: string | null,
  noteSetId: string | null,
  held: { heldUntil: Date; heldFiles: HeldFile[] } | null = null,
): Promise<void> {
  try {
    await db.insert(emailDeliveries).values({
      id: createId(),
      orgId: record.orgId,
      toAddress: record.toAddress,
      fromAddress: record.fromAddress,
      subject: record.subject,
      messageId: record.messageId,
      status,
      reason,
      noteSetId,
      attachmentCount: record.attachmentCount,
      heldUntil: held?.heldUntil ?? null,
      heldFiles: held?.heldFiles ?? null,
      shareLinks: record.shareLinks.length > 0 ? record.shareLinks : null,
    })
  } catch (error) {
    // The log must never be the reason a delivery fails — an accepted message
    // whose row didn't write is still processing correctly.
    log.error("failed to record delivery", error, {
      orgId: record.orgId,
      status,
      noteSetId,
    })
  }
  // The log keeps a row 12 months (lib/email-retention.ts). No scheduler, so
  // each new row clears the old ones. Like the insert, it never fails the mail.
  try {
    await deleteOldDeliveries()
  } catch (error) {
    log.error("failed to delete old deliveries", error)
  }
}

async function reject(
  record: DeliveryRecord,
  status: Exclude<DeliveryStatus, "accepted">,
  reason: string,
  held: { heldUntil: Date; heldFiles: HeldFile[] } | null = null,
): Promise<Response> {
  await logDelivery(record, status, reason, null, held)
  return Response.json({ accepted: false, reason })
}

export async function POST(request: Request) {
  const expected = process.env.EMAIL_INGEST_TOKEN?.trim()
  if (!expected) {
    // Fail closed: an unconfigured deployment must not accept anonymous mail.
    log.error("EMAIL_INGEST_TOKEN is not set — refusing inbound mail")
    return Response.json({ error: "Email ingestion is not configured" }, { status: 503 })
  }
  const presented = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim()
  if (presented !== expected) {
    return Response.json({ error: "Unauthorized" }, { status: 401 })
  }

  const formData = await request.formData()
  const toAddress = (formData.get("to") as string | null)?.trim() ?? ""
  const fromAddress = (formData.get("from") as string | null)?.trim().toLowerCase() ?? ""
  const subject = (formData.get("subject") as string | null)?.trim() || null
  const messageId = (formData.get("messageId") as string | null)?.trim() || null
  // The body matters only for spotting share links: when a message is too big,
  // the sender's provider uploads the files to its own cloud and leaves a link
  // in the body, so a delivery with zero attachments is not always a mistake.
  const textBody = (formData.get("text") as string | null) ?? null
  const htmlBody = (formData.get("html") as string | null) ?? null
  const attachments = formData.getAll("attachment").filter((v): v is File => v instanceof File)
  // Parallel repeated field, one per attachment in the same order — FormData
  // preserves insertion order, and filenames can repeat within one message.
  const dispositions = formData.getAll("disposition").map((v) => String(v))

  if (!toAddress || !fromAddress) {
    return Response.json({ error: "Missing to or from" }, { status: 400 })
  }

  const record: DeliveryRecord = {
    orgId: null,
    toAddress,
    fromAddress,
    subject,
    messageId,
    attachmentCount: attachments.length,
    shareLinks: [],
  }

  // Gate 2 — which org does this address belong to?
  const token = inboxTokenFromAddress(toAddress)
  const orgId = token ? await resolveOrgByInboxToken(token) : null
  if (!orgId) {
    return reject(
      record,
      "rejected_unknown_address",
      `Ukjent mottakeradresse: ${toAddress}. Sjekk innleveringsadressen i Notegruva.`,
    )
  }
  // A demo org has no email channel (lib/org-plan.ts). Its address is never
  // shown, so this only catches an org moved back to demo.
  if ((await getOrgPlan(orgId)) === "demo") {
    return reject(
      record,
      "rejected_unknown_address",
      `Organisasjonen bruker en demo uten e-post: ${toAddress}.`,
    )
  }
  record.orgId = orgId
  record.shareLinks = findShareLinks(textBody, htmlBody)

  // Only attachments the pipeline can actually read. Inline images below the
  // threshold are signature logos and tracking pixels, not scans — a real page
  // photo or scanned PDF is never this small. Computed *before* the sender gate
  // so a refused sender's real files can be parked for approval.
  const INLINE_MIN_BYTES = 20 * 1024
  const usable = attachments.filter((file, index) => {
    const kind = classifyUpload(file.name, file.type)
    if (kind === "unsupported") return false
    const isInline = dispositions[index] === "inline"
    return !isInline || file.size >= INLINE_MIN_BYTES
  })

  // Gate 3 — may this sender mail into the org? Members, plus any address the
  // director approved from the delivery log.
  if (!(await isSenderAllowed(orgId, fromAddress))) {
    record.attachmentCount = usable.length
    const hold =
      usable.length > 0
        ? await holdAttachments(
            orgId,
            await Promise.all(
              usable.map(async (file) => ({
                name: file.name,
                mimeType: file.type,
                buffer: Buffer.from(await file.arrayBuffer()),
              })),
            ),
          )
        : { held: [], skipped: null }

    // Tell the sender what happens next: a parked delivery only needs an
    // approval, an unparked one has to be sent again.
    const base = `${fromAddress} er ikke godkjent som avsender for denne organisasjonen.`
    const reason =
      hold.held.length > 0
        ? `${base} Vedleggene er tatt vare på — når en administrator godkjenner adressen i Notegruva, blir de behandlet automatisk.`
        : `${base} Be en administrator godkjenne adressen i Notegruva, og send e-posten på nytt.`

    return reject(
      record,
      "rejected_sender",
      reason,
      hold.held.length > 0
        ? { heldUntil: new Date(Date.now() + HOLD_TTL_MS), heldFiles: hold.held }
        : null,
    )
  }

  if (usable.length === 0) {
    // The sender did attach the notes; their provider replaced them with a
    // link. Saying "no attachments found" here would be plainly wrong, and
    // "attach them again" would send them round the same loop.
    if (record.shareLinks.length > 0) {
      return reject(record, "rejected_share_link", describeShareLinks(record.shareLinks))
    }
    return reject(
      record,
      "rejected_no_attachments",
      "Fant ingen noter i e-posten. Legg ved skannede sider som PDF, PNG eller JPG. " +
        "Er filene større enn ca. 18 MB, bytter mange e-postklienter dem ut med en " +
        "delingslenke — da må de lastes opp i Notegruva i stedet.",
    )
  }
  record.attachmentCount = usable.length

  let noteSetId: string | null = null
  try {
    const hint = titleFromSubject(subject)
    const batch = await openBatch(orgId, "email", { title: hint, titleHint: hint })
    noteSetId = batch.stagingNoteSetId

    // Sequential on purpose: intake derives each file's sort_order from the max
    // already in the set, so concurrent attachments would collide on it.
    for (const file of usable) {
      await addBatchFile(batch, {
        name: file.name,
        mimeType: file.type,
        buffer: Buffer.from(await file.arrayBuffer()),
      })
    }

    // Every page row is `pending`: same server-driven drain as an upload. The
    // whole message lands in this one request, so the batch is complete now;
    // grouping runs once Phase 1 is done.
    await kickProcessing(noteSetId, orgId)
    await closeBatch(batch.id, orgId)

    await logDelivery(record, "accepted", null, noteSetId)
    return Response.json({ accepted: true, noteSetId })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error"
    // The recipient address carries the org's inbox token — anyone holding it
    // can mail into that org — so the org id goes to the vendor, never the
    // address (docs/spec.md — *Operational alerting*).
    log.error("ingest failed", error, { orgId, noteSetId })
    // Keep a partially-filled set: the director can see what did land and
    // re-send the rest. Only link the set if it actually exists.
    await logDelivery(record, "failed", message, noteSetId)
    return Response.json({
      accepted: false,
      reason: "Notegruva klarte ikke å ta imot vedleggene. Prøv igjen senere.",
    })
  }
}
