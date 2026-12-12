import { describe, it, expect } from "vitest"
import { getTableName, is } from "drizzle-orm"
import { PgTable } from "drizzle-orm/pg-core"
import * as schema from "@/db/schema"
import { NOT_ORG_DATA, ORG_ROW_SETS, orgBlobCategory, type OrgBlobIds } from "./org-data"

describe("ORG_ROW_SETS", () => {
  it("covers every table in the schema, so no org's rows outlive it", () => {
    const tables = (Object.values(schema) as unknown[]).flatMap((value) =>
      is(value, PgTable) ? [getTableName(value)] : [],
    )
    const listed = new Set([...ORG_ROW_SETS.map((s) => s.table), ...NOT_ORG_DATA])
    expect(tables.filter((t) => !listed.has(t))).toEqual([])
    expect(ORG_ROW_SETS.length).toBe(new Set(ORG_ROW_SETS.map((s) => s.table)).size)
  })

  it("deletes what points at a page or a set before the page and the set", () => {
    const order = ORG_ROW_SETS.map((s) => s.table)
    for (const before of ["staging_suggestion_dismissals", "stage_runs", "stage_timings", "omr_jobs", "music_matches"]) {
      expect(order.indexOf(before)).toBeLessThan(order.indexOf("files"))
    }
    expect(order.indexOf("files")).toBeLessThan(order.indexOf("note_sets"))
    expect(order.indexOf("ingest_batch_documents")).toBeLessThan(order.indexOf("ingest_batches"))
  })
})

describe("orgBlobCategory", () => {
  const ids: OrgBlobIds = {
    files: new Set(["page1"]),
    sources: new Set(["src1"]),
    downloads: new Set(["export1"]),
    held: new Set(["hold1"]),
  }

  it("matches every page category of the org's pages", () => {
    for (const [category, ext] of [
      ["raw", "png"],
      ["original", "png"],
      ["raw-preview", "webp"],
      ["cleaned", "png"],
      ["preview", "webp"],
      ["bars", "json"],
    ]) {
      expect(orgBlobCategory(`production/${category}/page1.${ext}`, "production", ids)).toBe(category)
    }
  })

  it("matches the org's source PDFs and held attachments by their own ids", () => {
    expect(orgBlobCategory("production/download/export1.bin", "production", ids)).toBe("download")
    expect(orgBlobCategory("production/source/src1.pdf", "production", ids)).toBe("source")
    expect(orgBlobCategory("production/email-hold/hold1.bin", "production", ids)).toBe("email-hold")
  })

  it("leaves blobs of other orgs, other environments and other kinds of id alone", () => {
    expect(orgBlobCategory("production/raw/other.png", "production", ids)).toBeNull()
    expect(orgBlobCategory("development/raw/page1.png", "production", ids)).toBeNull()
    // A page id is not a source id, and the other way round.
    expect(orgBlobCategory("production/source/page1.pdf", "production", ids)).toBeNull()
    expect(orgBlobCategory("production/raw/src1.png", "production", ids)).toBeNull()
    expect(orgBlobCategory("production/email-hold/page1.bin", "production", ids)).toBeNull()
    // Debug bundles have no org.
    expect(orgBlobCategory("production/external-debug/page1.zip", "production", ids)).toBeNull()
    expect(orgBlobCategory("production/raw/x/page1.png", "production", ids)).toBeNull()
  })
})
