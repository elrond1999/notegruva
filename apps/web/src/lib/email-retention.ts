/**
 * How long the email delivery log keeps a row (docs/spec.md, *The delivery
 * log*). A row holds the sender's address and the subject, which is personal
 * data, so it is deleted after 12 months. Rows of mail to unknown addresses
 * (`org_id` null) go too.
 *
 * There is no scheduler in this app, so the delete is lazy, like the purge of
 * held attachments: it runs on every inbound mail and on every load of the
 * settings page's E-post tab. One indexed delete on `received_at`.
 */
import { db } from "@/db/index"
import { emailDeliveries } from "@/db/schema"
import { and, isNotNull, isNull, lt } from "drizzle-orm"
import { purgeExpiredHolds } from "@/lib/email-hold"

/** How many months a delivery row is kept. */
export const DELIVERY_RETENTION_MONTHS = 12

/** The oldest `received_at` a row may have and still be kept. */
export function deliveryCutoff(now: Date): Date {
  const cutoff = new Date(now)
  cutoff.setUTCMonth(cutoff.getUTCMonth() - DELIVERY_RETENTION_MONTHS)
  return cutoff
}

/**
 * Delete delivery rows older than the retention period. A row whose hold
 * expired but was never purged (its org has not opened the E-post tab or had
 * a new hold since) gets its blobs purged first, so no file stays in storage
 * with nothing pointing at it. A hold still inside its 7 days is left alone,
 * which cannot happen to a 12-month-old row.
 *
 * Returns how many rows were deleted.
 */
export async function deleteOldDeliveries(now: Date = new Date()): Promise<number> {
  const cutoff = deliveryCutoff(now)
  const unpurged = await db
    .selectDistinct({ orgId: emailDeliveries.orgId })
    .from(emailDeliveries)
    .where(
      and(
        lt(emailDeliveries.receivedAt, cutoff),
        isNotNull(emailDeliveries.heldUntil),
        lt(emailDeliveries.heldUntil, now),
      ),
    )
  for (const { orgId } of unpurged) {
    if (orgId) await purgeExpiredHolds(orgId)
  }

  const deleted = await db
    .delete(emailDeliveries)
    .where(and(lt(emailDeliveries.receivedAt, cutoff), isNull(emailDeliveries.heldUntil)))
    .returning({ id: emailDeliveries.id })
  return deleted.length
}
