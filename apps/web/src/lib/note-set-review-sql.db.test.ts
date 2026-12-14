import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { eq } from "drizzle-orm"
import { files } from "../db/schema.js"
import { connectTestDb, disconnectTestDb, hasTestDb, resetDb, seedFile, seedNoteSet } from "../test/db.js"
import { latestApprovalSql, reviewedSetIds, unreviewedPagesSql } from "./note-set-review-sql.js"
import { reviewFacts } from "./page-verdict.js"

const t = (minutes: number) => new Date(Date.UTC(2026, 11, 14, 12, minutes))

describe.skipIf(!hasTestDb)("review facts in SQL", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(() => disconnectTestDb())
  beforeEach(async () => {
    await resetDb()
  })

  /** One page of each kind; returns the set id. */
  async function seedMixedSet(): Promise<string> {
    const db = connectTestDb()
    const noteSetId = await seedNoteSet({ pipelineStatus: "done" })
    const page = async (patch: Partial<typeof files.$inferInsert>) => {
      const id = await seedFile({ noteSetId, status: "done" })
      if (Object.keys(patch).length > 0) await db.update(files).set(patch).where(eq(files.id, id))
      return id
    }
    const approved = await page({ pageApprovedAt: t(3), pageCategory: "instrument" })
    await page({ pageCategory: "instrument" }) // waits for a verdict
    await page({ rescanRequestedAt: t(1), pageCategory: "instrument" }) // a verdict
    await page({ pageCategory: "cover" }) // not counted
    await page({ pageCategory: "overview" }) // not counted
    await page({}) // no voice: still waits
    await page({ duplicateOfId: approved, pageCategory: "instrument" }) // an older version
    await page({ ignoredAt: t(0), pageApprovedAt: t(9) }) // ignored: neither count nor newest approval
    return noteSetId
  }

  async function sqlFacts(noteSetId: string) {
    const [row] = await connectTestDb()
      .select({ unreviewed: unreviewedPagesSql, latest: latestApprovalSql })
      .from(files)
      .where(eq(files.noteSetId, noteSetId))
      .groupBy(files.noteSetId)
    return { unreviewedPages: row.unreviewed, latestApprovalAt: row.latest === null ? null : new Date(row.latest) }
  }

  it("counts the same pages as the set page's reviewFacts", async () => {
    const noteSetId = await seedMixedSet()
    const rows = await connectTestDb().select().from(files).where(eq(files.noteSetId, noteSetId))
    const client = reviewFacts(
      rows.map((r) => ({
        ignoredAt: r.ignoredAt?.toISOString() ?? null,
        rescanRequestedAt: r.rescanRequestedAt?.toISOString() ?? null,
        pageApprovedAt: r.pageApprovedAt?.toISOString() ?? null,
        duplicateOfId: r.duplicateOfId,
        pageCategory: r.pageCategory,
      })),
    )
    expect(client).toEqual({ unreviewedPages: 2, latestApprovalAt: t(3) })
    expect(await sqlFacts(noteSetId)).toEqual(client)
  })

  it("names the sets whose every page has a verdict", async () => {
    const db = connectTestDb()
    const open = await seedMixedSet()
    const done = await seedMixedSet()
    await db.update(files).set({ pageApprovedAt: t(5) }).where(eq(files.noteSetId, done))
    const empty = await seedNoteSet({ pipelineStatus: "done" })
    expect(await reviewedSetIds([open, done, empty])).toEqual(new Set([done]))
    expect(await reviewedSetIds([])).toEqual(new Set())
  })
})
