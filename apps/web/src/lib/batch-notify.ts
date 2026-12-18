/**
 * The "your scans are ready" email for an SFTP or email batch.
 *
 * Called whenever a note set's Phase 2 run ends. A batch is mailed when it is
 * grouped, not yet notified, and every set in its outcome (new, added to, or
 * needing review) is `done` or `failed`; the conditional claim on
 * `notified_at` makes a re-run of a straggler unable to send a second email.
 * A drop on the home page is not mailed: that director is in the app. Every
 * org member gets one message. See docs/spec.md, *Batch ingestion* →
 * *Notification*.
 */
import { latestApprovalSql, unreviewedPagesSql } from "@/lib/note-set-review-sql"
import { db } from "@/db/index";
import { files, ingestBatches, noteSets } from "@/db/schema";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { getAppUrl, sendMail } from "@/lib/mail";
import {
  BODY_FONT,
  MAIL_COLORS,
  escapeHtml,
  mailParagraph,
  renderMailLayout,
} from "@/lib/mail-layout";
import { parseOutcome, type OutcomeEntry } from "@/lib/ingest-grouping";
import {
  NOTE_SET_STATUS_ORDER,
  NOTE_SET_STATUS_TEXT,
  noteSetStatus,
  noteSetStatusDetail,
  noteSetStatusWarning,
  parseVoiceSummary,
  toDate,
  type NoteSetStatus,
  type NoteSetStatusColor,
  type NoteSetStatusInput,
} from "@/lib/note-set-status";
import { logger } from "@/lib/log";
import { countBatchScanCut } from "@/lib/scan-cut-counts";
import { SCAN_CUT_FIX } from "@/lib/scan-cut-rules";

const log = logger("sftp");

export interface NotifyDeps {
  listMembers: (orgId: string) => Promise<string[]>;
  orgName: (orgId: string) => Promise<string>;
}

const defaultDeps: NotifyDeps = {
  // Loaded lazily: auth pulls in the WorkOS/Next session layer, which the
  // pipeline (and its tests) has no other reason to load.
  listMembers: async (orgId) =>
    (await import("@/lib/auth")).listOrgMemberEmails(orgId),
  orgName: async (orgId) =>
    (await import("@/lib/auth")).getOrganizationName(orgId),
};

export interface ReadySet {
  id: string;
  title: string | null;
  pipelineStatus: string;
  kind: OutcomeEntry["kind"];
  /** Where the set stands in the workflow (lib/note-set-status.ts), so the
   *  reader knows from the inbox which sets need their hands and which only
   *  need a sign-off. */
  status: NoteSetStatus;
  /** The status's one-line detail (which voices are missing, found/total). */
  statusDetail: string | null;
  /** "5 ukategorisert": pages with no voice, said after the status
   *  (`noteSetStatusWarning`). */
  statusWarning: string | null;
}

/** Mail-safe hex for the Radix badge colors the status UI uses. */
const STATUS_HEX: Record<NoteSetStatusColor, string> = {
  gray: "#6f6a62",
  amber: "#9e6c00",
  red: "#ce2c31",
  orange: "#cc4e00",
  green: "#2a7e3b",
  bronze: "#7d5e54",
};

/** One row of the email: a set with its status, or the unsorted-pages pointer. */
interface MailLine {
  name: string;
  url: string;
  /** A set's status: the badge under its name in html, "(…)" after it in text. */
  status?: {
    label: string;
    labelColor: string;
    detail: string | null;
    warning: string | null;
    line: string;
  };
  /** A muted sentence tail right after the name (the unsorted-pages line). */
  note?: string;
}

/** "Mangler stemmer: mangler Tuba, Horn 2", as the set's own page says it,
 *  with the warning last: "Klar til godkjenning: 22 av 22 stemmer, 5
 *  ukategorisert". */
export function statusLine(
  set: Pick<ReadySet, "status" | "statusDetail" | "statusWarning">,
): string {
  const label = NOTE_SET_STATUS_TEXT[set.status].label;
  const line = set.statusDetail ? `${label}: ${set.statusDetail}` : label;
  return set.statusWarning ? `${line}, ${set.statusWarning}` : line;
}

const SECTION_HEADINGS: Record<OutcomeEntry["kind"] | "unsorted", string> = {
  new: "Nye notesett",
  added: "Nye sider i eksisterende notesett",
  review: "Trenger tilsyn (Notegruva var usikker på hvor disse hører hjemme)",
  unsorted: "Usorterte sider (ingen tittel kunne leses)",
};

/**
 * Subject and body of the notification. `unsortedPages` is what grouping
 * left in the batch's staging set: those pages are listed with a link to
 * Filer, where someone places them. Exported for tests.
 */
export function composeBatchEmail(
  sets: ReadySet[],
  appUrl: string,
  orgName: string,
  unsortedPages = 0,
  scanCutPages = 0,
): { subject: string; text: string; html: string } {
  const done = sets.filter((s) => s.pipelineStatus === "done");
  const review = sets.filter((s) => s.kind === "review").length;
  const cutPages = `${scanCutPages} ${scanCutPages === 1 ? "side" : "sider"}`;
  const subject =
    sets.length === 0 && unsortedPages > 0
      ? "Skanningene kunne ikke sorteres"
      : done.length === 0
        ? "Skanningene kunne ikke behandles"
        : scanCutPages > 0
          ? `Skanningene er behandlet, ${cutPages} ser avskåret ut`
        : review > 0
          ? `Skanningene er behandlet, ${review} trenger tilsyn`
          : unsortedPages > 0
            ? `Skanningene er behandlet, ${unsortedPages} sider er usortert`
            : done.length === 1
              ? "1 notesett er klart for gjennomgang"
              : `${done.length} notesett er klare for gjennomgang`;

  const sections = (["new", "added", "review"] as const)
    .map((kind) => ({
      heading: SECTION_HEADINGS[kind],
      lines: sets
        .filter((s) => s.kind === kind)
        .map((s): MailLine => ({
          name: s.title?.trim() || "Uten tittel",
          url: `${appUrl}/notesett/${s.id}`,
          status: {
            label: NOTE_SET_STATUS_TEXT[s.status].label,
            labelColor: STATUS_HEX[NOTE_SET_STATUS_TEXT[s.status].color],
            detail: s.statusDetail,
            warning: s.statusWarning,
            line: statusLine(s),
          },
        })),
    }))
    .filter((section) => section.lines.length > 0);
  if (unsortedPages > 0) {
    sections.push({
      heading: SECTION_HEADINGS.unsorted,
      lines: [
        {
          name: `${unsortedPages} ${unsortedPages === 1 ? "side" : "sider"} ligger under Filer`,
          note: " til noen plasserer dem, eller en senere skanning gjør det mulig",
          url: `${appUrl}/filer`,
        },
      ],
    });
  }

  // The home page's status strip, as one sentence: how many sets stand at
  // each stage, in workflow order, stages with no sets left out.
  const counts = NOTE_SET_STATUS_ORDER.map((status) => ({
    status,
    n: sets.filter((s) => s.status === status).length,
  })).filter((c) => c.n > 0);
  const summary = counts
    .map((c) => `${c.n} ${NOTE_SET_STATUS_TEXT[c.status].label.toLowerCase()}`)
    .join(", ");
  const onlyUnsorted = sets.length === 0 && unsortedPages > 0;
  const intro = onlyUnsorted
    ? "Skanningene er behandlet, men ingen av sidene hadde en tittel Notegruva kunne lese."
    : summary
      ? `Skanningene er ferdig behandlet: ${summary}.`
      : "Skanningene er ferdig behandlet.";
  const outro = onlyUnsorted
    ? "Under Filer kan du legge sidene i et notesett, nytt eller et som finnes."
    : "Se over sidene og rett det som er feil før du synkroniserer.";
  // First, since it may mean scanning everything again: the reader should know
  // that before spending time on the sets below.
  const scanCutNote =
    scanCutPages > 0
      ? `${cutPages} ser avskåret ut: noter eller tekst går helt ut til kanten av skanningen, og flere sider kan mangle tittel eller stemmenavn. ${SCAN_CUT_FIX}`
      : null;
  const text = [
    ...(scanCutNote ? [scanCutNote, ""] : []),
    intro,
    ...sections.flatMap((section) => [
      "",
      `${section.heading}:`,
      ...section.lines.map(
        (l) =>
          `- ${l.name}${l.status ? ` (${l.status.line})` : ""}${l.note ?? ""}: ${l.url}`,
      ),
    ]),
    "",
    outro,
    "",
    `Du får denne e-posten fordi du er medlem av ${orgName} i Notegruva.`,
  ].join("\n");
  const c = MAIL_COLORS;
  const bodyHtml = [
    ...(scanCutNote
      ? [
          `<p style="margin:0 0 16px;padding:12px 14px;border-radius:6px;background:#fff7ed;font-family:${BODY_FONT};font-size:15px;line-height:22px;color:${STATUS_HEX.orange};font-weight:600;">${escapeHtml(scanCutNote)}</p>`,
        ]
      : []),
    mailParagraph(intro),
    ...sections.flatMap((section) => [
      `<p style="margin:24px 0 8px;font-family:${BODY_FONT};font-size:12px;line-height:16px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:${c.muted};">${escapeHtml(section.heading)}</p>`,
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 8px;border-top:1px solid ${c.border};">`,
      ...section.lines.map(
        (l) =>
          `<tr><td style="padding:10px 0;border-bottom:1px solid ${c.border};font-family:${BODY_FONT};font-size:15px;line-height:22px;">` +
          `<a href="${escapeHtml(l.url)}" style="color:${c.bronzeText};font-weight:600;text-decoration:none;">${escapeHtml(l.name)}</a>` +
          (l.note
            ? `<span style="color:${c.muted};">${escapeHtml(l.note)}</span>`
            : "") +
          (l.status
            ? `<br><span style="font-size:13px;line-height:18px;font-weight:600;color:${l.status.labelColor};">${escapeHtml(l.status.label)}</span>` +
              (l.status.detail
                ? `<span style="font-size:13px;line-height:18px;color:${c.muted};">: ${escapeHtml(l.status.detail)}</span>`
                : "") +
              (l.status.warning
                ? `<span style="font-size:13px;line-height:18px;color:${c.muted};"> · </span>` +
                  `<span style="font-size:13px;line-height:18px;font-weight:600;color:${STATUS_HEX.orange};">${escapeHtml(l.status.warning)}</span>`
                : "")
            : "") +
          `</td></tr>`,
      ),
      "</table>",
    ]),
    `<div style="height:16px;"></div>`,
    mailParagraph(outro),
  ].join("\n");
  const html = renderMailLayout({
    preheader: outro,
    heading: subject,
    bodyHtml,
    action: { label: "Åpne Notegruva", url: appUrl },
    appUrl,
    orgName,
  });
  return { subject, text, html };
}

interface NotifiableBatch {
  id: string;
  orgId: string;
  outcome: unknown;
  unsortedPages: number;
}

async function notifyBatch(
  batch: NotifiableBatch,
  deps: NotifyDeps,
): Promise<boolean> {
  const outcome = parseOutcome(batch.outcome);
  // A batch with nothing placed and nothing left over made no sets at all.
  if (outcome.length === 0 && batch.unsortedPages === 0) return false;
  const rows =
    outcome.length === 0
      ? []
      : await db
          .select({
            id: noteSets.id,
            title: noteSets.title,
            pipelineStatus: noteSets.pipelineStatus,
            uploadingUntil: noteSets.uploadingUntil,
            voiceSummary: noteSets.voiceSummary,
            pagesAddedAt: noteSets.pagesAddedAt,
            externalIngestStatus: noteSets.externalIngestStatus,
            externalIngestedAt: noteSets.externalIngestedAt,
          })
          .from(noteSets)
          .where(
            inArray(
              noteSets.id,
              outcome.map((o) => o.noteSetId),
            ),
          );
  // A set the director already merged away is simply no longer waited for.
  if (
    rows.some(
      (s) => s.pipelineStatus !== "done" && s.pipelineStatus !== "failed",
    )
  )
    return false;

  const [claimed] = await db
    .update(ingestBatches)
    .set({ notifiedAt: new Date() })
    .where(
      and(eq(ingestBatches.id, batch.id), isNull(ingestBatches.notifiedAt)),
    )
    .returning({ id: ingestBatches.id });
  if (!claimed) return false;

  // Every non-ignored page of each set, for the status: how many there are and
  // when the newest arrived (the same input the files view builds).
  const pageStats =
    rows.length > 0
      ? await db
          .select({
            noteSetId: files.noteSetId,
            count: sql<number>`count(*)::int`,
            latestAt: sql<Date | string | null>`max(${files.createdAt})`,
            unreviewedPages: unreviewedPagesSql,
            latestApprovalAt: latestApprovalSql,
          })
          .from(files)
          .where(
            and(
              inArray(
                files.noteSetId,
                rows.map((r) => r.id),
              ),
              isNull(files.ignoredAt),
            ),
          )
          .groupBy(files.noteSetId)
      : [];
  const statsById = new Map(pageStats.map((p) => [p.noteSetId, p]));
  const now = Date.now();
  const sets: ReadySet[] = outcome.flatMap((o) => {
    const row = rows.find((r) => r.id === o.noteSetId);
    if (!row) return [];
    const stats = statsById.get(row.id);
    const input: NoteSetStatusInput = {
      pipelineStatus: row.pipelineStatus,
      fileCount: stats?.count ?? 0,
      collecting:
        row.uploadingUntil != null && row.uploadingUntil.getTime() > now,
      voiceSummary: parseVoiceSummary(row.voiceSummary),
      unreviewedPages: stats?.unreviewedPages ?? 0,
      latestApprovalAt: toDate(stats?.latestApprovalAt ?? null),
      pagesAddedAt: row.pagesAddedAt,
      latestPageAt: toDate(stats?.latestAt ?? null),
      externalIngestStatus: row.externalIngestStatus,
      externalIngestedAt: row.externalIngestedAt,
    };
    const status = noteSetStatus(input);
    return [
      {
        id: row.id,
        title: row.title,
        pipelineStatus: row.pipelineStatus,
        kind: o.kind,
        status,
        statusDetail: noteSetStatusDetail(input, status),
        statusWarning: noteSetStatusWarning(input, status),
      },
    ];
  });
  const [members, orgName, scanCutPages] = await Promise.all([
    deps.listMembers(batch.orgId),
    deps.orgName(batch.orgId),
    countBatchScanCut(batch.id),
  ]);
  const message = composeBatchEmail(
    sets,
    getAppUrl(),
    orgName,
    batch.unsortedPages,
    scanCutPages,
  );
  let sent = 0;
  for (const to of members) {
    try {
      await sendMail({ to, ...message });
      sent++;
    } catch (error) {
      log.error("notification send failed", error, {
        orgId: batch.orgId,
        batchId: batch.id,
      });
    }
  }
  log.info("batch notification sent", {
    orgId: batch.orgId,
    batchId: batch.id,
    recipients: sent,
  });
  return sent > 0;
}

/**
 * Send the email of every batch this set was the last to finish for. Never
 * throws: a failed notification must not fail the pipeline that called it.
 */
export async function maybeNotifyBatch(
  noteSetId: string,
  deps: NotifyDeps = defaultDeps,
): Promise<boolean> {
  try {
    const batches = await db
      .select(notifiableColumns)
      .from(ingestBatches)
      .where(
        and(
          eq(ingestBatches.status, "grouped"),
          isNull(ingestBatches.notifiedAt),
          inArray(ingestBatches.channel, ["sftp", "email"]),
          sql`${ingestBatches.outcome} @> ${JSON.stringify([{ noteSetId }])}::jsonb`,
        ),
      );
    let any = false;
    for (const batch of batches) {
      if (await notifyBatch(batch, deps)) any = true;
    }
    return any;
  } catch (error) {
    log.error("batch notification failed", error, { noteSetId });
    return false;
  }
}

const notifiableColumns = {
  id: ingestBatches.id,
  orgId: ingestBatches.orgId,
  outcome: ingestBatches.outcome,
  unsortedPages: ingestBatches.unsortedPages,
};

/**
 * Send one batch's email now, if it is owed: for a batch grouping left with
 * only unsorted pages, where no set's Phase 2 run will ever call
 * `maybeNotifyBatch`. Never throws.
 */
export async function notifyBatchNow(
  batchId: string,
  deps: NotifyDeps = defaultDeps,
): Promise<boolean> {
  try {
    const [batch] = await db
      .select(notifiableColumns)
      .from(ingestBatches)
      .where(
        and(
          eq(ingestBatches.id, batchId),
          eq(ingestBatches.status, "grouped"),
          isNull(ingestBatches.notifiedAt),
          inArray(ingestBatches.channel, ["sftp", "email"]),
        ),
      );
    return batch ? await notifyBatch(batch, deps) : false;
  } catch (error) {
    log.error("batch notification failed", error, { batchId });
    return false;
  }
}
