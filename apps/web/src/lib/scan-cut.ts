/**
 * The scan check (docs/spec.md, *Scan check*): a page whose ink runs up to the
 * edge of the scan frame was probably cut by the scanner, and nothing we do
 * afterwards can bring it back. The sooner someone knows, the better: they may
 * still be standing at the scanner.
 *
 * Each page is checked as it came in, beside the slow orient and clean. One
 * page proves little: a cover printed to its edge or a sheet fed askew does the
 * same. Three on the same edge of the frame, and a good share of the pages, is
 * a scanner set to too small a format, and that gets an email at once, once per
 * batch. The rules are in lib/scan-cut-rules.ts.
 */
import { db } from "@/db/index"
import { files, ingestBatchDocuments, ingestBatches } from "@/db/schema"
import { logger } from "@/lib/log"
import { getAppUrl, sendMail } from "@/lib/mail"
import { BODY_FONT, MAIL_COLORS, escapeHtml, mailParagraph, renderMailLayout } from "@/lib/mail-layout"
import { countBatchScanCut } from "@/lib/scan-cut-counts"
import { FILES_HREF } from "@/lib/staging-href"
import { detectScanCut, type ScanCut } from "@notegruva/core/clean"
import { and, eq, isNull } from "drizzle-orm"

const log = logger("ingest")

/** Who else hears about it: the people running Notegruva, so a scanner set up
 *  wrong anywhere is known here too. */
function opsAddress(): string {
  return process.env.SCAN_CUT_NOTIFY_TO?.trim() || "hei@notegruva.no"
}

export interface ScanCutMailDeps {
  listMembers: (orgId: string) => Promise<string[]>
  orgName: (orgId: string) => Promise<string>
}

const defaultDeps: ScanCutMailDeps = {
  // Loaded lazily, as in batch-notify.ts: auth pulls in the WorkOS/Next session layer.
  listMembers: async (orgId) => (await import("@/lib/auth")).listOrgMemberEmails(orgId),
  orgName: async (orgId) => (await import("@/lib/auth")).getOrganizationName(orgId),
}

/** Sent while the pages are still coming in, so there is no title yet: it names
 *  the file instead. Exported for tests and the preview script. */
export function composeScanCutEmail(
  fileName: string,
  appUrl: string,
  orgName: string,
): { subject: string; text: string; html: string } {
  const subject = "Skanningen ser avskåret ut, bør skannes på nytt"
  const intro =
    `Vi har nettopp mottatt ${fileName}. De første sidene ser avskåret ut: noter eller tekst går helt ut til ` +
    "kanten av skanningen. Det skjer når skanneformatet er mindre enn arket."
  const steps = [
    "Velg A3 som skanneformat på skriveren.",
    "Skann arkene på nytt, og send dem inn som vanlig.",
  ]
  const outro =
    "Vi behandler sidene videre, så du kan se dem i Notegruva, men det som er kuttet kan ikke hentes tilbake."
  const text = [
    intro,
    "",
    "Slik retter du det:",
    ...steps.map((step, i) => `${i + 1}. ${step}`),
    "",
    outro,
    "",
    `${appUrl}${FILES_HREF}`,
    "",
    `Du får denne e-posten fordi du er medlem av ${orgName} i Notegruva.`,
  ].join("\n")
  const c = MAIL_COLORS
  const bodyHtml = [
    mailParagraph(escapeHtml(intro)),
    `<p style="margin:16px 0 8px;font-family:${BODY_FONT};font-size:15px;line-height:22px;font-weight:600;color:${c.ink};">Slik retter du det:</p>`,
    `<ol style="margin:0 0 16px;padding-left:22px;font-family:${BODY_FONT};font-size:15px;line-height:22px;color:${c.ink};">`,
    ...steps.map((step) => `<li>${escapeHtml(step)}</li>`),
    "</ol>",
    mailParagraph(outro),
  ].join("\n")
  const html = renderMailLayout({
    preheader: intro,
    heading: subject,
    bodyHtml,
    action: { label: "Se skanningen i Notegruva", url: `${appUrl}${FILES_HREF}` },
    appUrl,
    orgName,
  })
  return { subject, text, html }
}

/**
 * Warn about the batch this page belongs to, if it now shows a wrong scan and
 * nobody has been told. The conditional claim on `scan_cut_warned_at` means two
 * workers finishing their check together send one email. Never throws: a failed
 * warning must not fail the page.
 */
export async function maybeWarnScanCut(fileId: string, deps: ScanCutMailDeps = defaultDeps): Promise<boolean> {
  try {
    const [row] = await db
      .select({
        batchId: ingestBatches.id,
        orgId: ingestBatches.orgId,
        warnedAt: ingestBatches.scanCutWarnedAt,
        fileName: ingestBatchDocuments.name,
      })
      .from(files)
      .innerJoin(ingestBatchDocuments, eq(ingestBatchDocuments.id, files.batchDocumentId))
      .innerJoin(ingestBatches, eq(ingestBatches.id, ingestBatchDocuments.batchId))
      .where(eq(files.id, fileId))
    if (!row || row.warnedAt) return false
    if ((await countBatchScanCut(row.batchId)) === 0) return false

    const [claimed] = await db
      .update(ingestBatches)
      .set({ scanCutWarnedAt: new Date() })
      .where(and(eq(ingestBatches.id, row.batchId), isNull(ingestBatches.scanCutWarnedAt)))
      .returning({ id: ingestBatches.id })
    if (!claimed) return false

    const [members, orgName] = await Promise.all([deps.listMembers(row.orgId), deps.orgName(row.orgId)])
    const message = composeScanCutEmail(row.fileName, getAppUrl(), orgName)
    let sent = 0
    for (const to of new Set([...members, opsAddress()])) {
      try {
        await sendMail({ to, ...message })
        sent++
      } catch (error) {
        log.error("scan warning send failed", error, { orgId: row.orgId, batchId: row.batchId })
      }
    }
    log.warn("scan looks cut off, warned", { orgId: row.orgId, batchId: row.batchId, recipients: sent })
    return sent > 0
  } catch (error) {
    log.error("scan warning failed", error, { fileId })
    return false
  }
}

/**
 * Check a page as it came in, on a frame whose longer side is `longSideMm`, and
 * remember what it found. Never throws: this is
 * advice, and a page must not fail over it.
 */
export async function checkScanCut(
  fileId: string,
  image: Buffer,
  longSideMm: number,
  deps: ScanCutMailDeps = defaultDeps,
): Promise<ScanCut | null> {
  try {
    const cut = await detectScanCut(image, longSideMm)
    if (!cut) return null
    await db.update(files).set({ scanCut: cut }).where(eq(files.id, fileId))
    await maybeWarnScanCut(fileId, deps)
    return cut
  } catch (error) {
    log.warn("scan check failed", { fileId, error: error instanceof Error ? error.message : String(error) })
    return null
  }
}
