/**
 * Read/write the persisted Playwright `storageState` blob keyed by
 * (orgId, portal). See `docs/specs/third-party-ingest.md#layers` (item 5).
 */
import type { BrowserContextOptions } from "playwright"
import { db } from "@/db/index"
import { externalSessions } from "@/db/schema"
import { and, eq } from "drizzle-orm"

/** The shape Playwright accepts back via `browser.newContext({ storageState })`. */
export type StorageState = Exclude<BrowserContextOptions["storageState"], string | undefined>

export interface LoadedSession {
  storageState: StorageState
  capturedAt: Date
  lastSeenValidAt: Date | null
}

export async function loadSession(
  orgId: string,
  portal: string,
): Promise<LoadedSession | null> {
  const row = await db.query.externalSessions.findFirst({
    where: and(eq(externalSessions.orgId, orgId), eq(externalSessions.portal, portal)),
  })
  if (!row) return null
  return {
    storageState: row.storageState as StorageState,
    capturedAt: row.capturedAt,
    lastSeenValidAt: row.lastSeenValidAt,
  }
}

export async function saveSession(
  orgId: string,
  portal: string,
  storageState: StorageState,
): Promise<void> {
  const now = new Date()
  await db
    .insert(externalSessions)
    .values({
      orgId,
      portal,
      storageState,
      capturedAt: now,
      lastSeenValidAt: now,
    })
    .onConflictDoUpdate({
      target: [externalSessions.orgId, externalSessions.portal],
      set: { storageState, capturedAt: now, lastSeenValidAt: now },
    })
}

export async function markSessionValid(orgId: string, portal: string): Promise<void> {
  await db
    .update(externalSessions)
    .set({ lastSeenValidAt: new Date() })
    .where(and(eq(externalSessions.orgId, orgId), eq(externalSessions.portal, portal)))
}
