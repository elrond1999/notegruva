import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest"
import { asc } from "drizzle-orm"
import { emailDeliveries } from "../db/schema.js"
import { hasTestDb, connectTestDb, disconnectTestDb } from "../test/db.js"
import { createId } from "./ids.js"
import { deleteOldDeliveries, deliveryCutoff } from "./email-retention.js"

describe("deliveryCutoff", () => {
  it("is 12 months before now", () => {
    expect(deliveryCutoff(new Date("2026-11-13T10:00:00Z")).toISOString()).toBe("2025-11-13T10:00:00.000Z")
  })
})

describe.skipIf(!hasTestDb)("deleteOldDeliveries", () => {
  beforeAll(() => {
    connectTestDb()
  })
  afterAll(async () => {
    await disconnectTestDb()
  })
  beforeEach(async () => {
    await connectTestDb().delete(emailDeliveries)
  })

  async function seed(subject: string, receivedAt: Date, extra: Partial<typeof emailDeliveries.$inferInsert> = {}) {
    await connectTestDb()
      .insert(emailDeliveries)
      .values({
        id: createId(),
        orgId: "test-org",
        toAddress: "noter+abc@notegruva.no",
        fromAddress: "sender@band.no",
        subject,
        status: "accepted",
        receivedAt,
        ...extra,
      })
  }

  it("deletes rows older than 12 months, of known and unknown orgs, and keeps the rest", async () => {
    const now = new Date("2026-11-13T10:00:00Z")
    await seed("old", new Date("2025-11-01T00:00:00Z"))
    await seed("old, unknown address", new Date("2025-06-01T00:00:00Z"), { orgId: null, status: "rejected_unknown_address" })
    await seed("just inside", new Date("2025-11-14T00:00:00Z"))
    await seed("new", new Date("2026-11-12T00:00:00Z"))

    expect(await deleteOldDeliveries(now)).toBe(2)
    const left = await connectTestDb()
      .select({ subject: emailDeliveries.subject })
      .from(emailDeliveries)
      .orderBy(asc(emailDeliveries.receivedAt))
    expect(left.map((r) => r.subject)).toEqual(["just inside", "new"])
  })

  it("purges an old row's expired hold that nobody purged, then deletes the row", async () => {
    const now = new Date("2026-11-13T10:00:00Z")
    await seed("held", new Date("2025-01-01T00:00:00Z"), {
      status: "rejected_sender",
      heldUntil: new Date("2025-01-08T00:00:00Z"),
      heldFiles: [{ blobId: "b1", name: "a.pdf", mimeType: "application/pdf", size: 1 }],
    })
    expect(await deleteOldDeliveries(now)).toBe(1)
    expect(await connectTestDb().select().from(emailDeliveries)).toEqual([])
  })
})
