/**
 * Who may mail scans into an org.
 *
 * The allowlist is the union of two sources: the org's WorkOS members (managed
 * in the WorkOS dashboard) and any extra addresses the director has approved
 * from the delivery log (`org_allowed_senders`). The second exists because the
 * address people actually scan from is often not a member — a second personal
 * account, or a scanner that sends as its own device address.
 *
 * Approval is always per **exact address**. A domain rule would be convenient
 * for an org on its own domain but catastrophic on a public host: approving
 * `@gmail.com` would open the channel to anyone who learned the address, and
 * the address is the only thing identifying the org.
 */
import { db } from "@/db/index"
import { orgAllowedSenders } from "@/db/schema"
import { and, asc, eq } from "drizzle-orm"
import { listOrgMemberEmails } from "@/lib/auth"

export interface AllowedSender {
  address: string
  addedAt: Date
  addedBy: string | null
}

function normalize(address: string): string {
  return address.trim().toLowerCase()
}

/** Extra approved addresses for the org, oldest first. */
export async function listAllowedSenders(orgId: string): Promise<AllowedSender[]> {
  const rows = await db
    .select({
      address: orgAllowedSenders.address,
      addedAt: orgAllowedSenders.addedAt,
      addedBy: orgAllowedSenders.addedBy,
    })
    .from(orgAllowedSenders)
    .where(eq(orgAllowedSenders.orgId, orgId))
    .orderBy(asc(orgAllowedSenders.addedAt))
  return rows
}

/**
 * May this envelope sender mail into the org? Members are consulted live
 * (uncached) so a removed member loses access at once; approved extras come
 * from our own table.
 */
export async function isSenderAllowed(orgId: string, fromAddress: string): Promise<boolean> {
  const address = normalize(fromAddress)
  const members = await listOrgMemberEmails(orgId)
  if (members.includes(address)) return true

  const row = await db.query.orgAllowedSenders.findFirst({
    where: and(eq(orgAllowedSenders.orgId, orgId), eq(orgAllowedSenders.address, address)),
    columns: { address: true },
  })
  return row != null
}

/** Approve an address. Idempotent — re-approving keeps the original record. */
export async function addAllowedSender(
  orgId: string,
  fromAddress: string,
  addedBy: string | null,
): Promise<void> {
  await db
    .insert(orgAllowedSenders)
    .values({ orgId, address: normalize(fromAddress), addedBy })
    .onConflictDoNothing()
}

/** Revoke an approved address. Members are unaffected — they are not in this
 *  table, and removing their access means removing them in WorkOS. */
export async function removeAllowedSender(orgId: string, fromAddress: string): Promise<void> {
  await db
    .delete(orgAllowedSenders)
    .where(
      and(eq(orgAllowedSenders.orgId, orgId), eq(orgAllowedSenders.address, normalize(fromAddress))),
    )
}
