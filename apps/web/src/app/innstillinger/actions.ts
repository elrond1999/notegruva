"use server"

import { revalidatePath } from "next/cache"
import { withAuth } from "@workos-inc/authkit-nextjs"
import { assertDirector, createMembersWidgetToken, getOrgId } from "@/lib/auth"
import { assertFullPlan } from "@/lib/org-plan"
import { inboxAddress, rotateInboxToken } from "@/lib/org-inbox"
import { addAllowedSender, removeAllowedSender } from "@/lib/allowed-senders"
import { replayHeldDeliveries } from "@/lib/email-replay"
import { issueSftpPassword } from "@/lib/sftp-account"
import { forgetLogin } from "@/lib/external/saved-login"

/**
 * Issue a new inbound address for the org. Director-only, and destructive in
 * the sense that matters: mail to the previous address stops being routable
 * immediately, so anything already in a scanner's address book has to be
 * updated. That is the point — rotation is the response to a leaked address.
 */
export async function rotateInboxAddress(): Promise<string> {
  await assertDirector()
  const orgId = await getOrgId()
  await assertFullPlan(orgId)
  const token = await rotateInboxToken(orgId)
  revalidatePath("/innstillinger")
  return inboxAddress(token)
}

export interface ApprovalResult {
  /** Note sets created by replaying that sender's held deliveries. */
  created: number
  /** Held deliveries whose files could no longer be read. */
  failed: number
}

/**
 * Approve an address to mail into the org, and immediately replay anything of
 * theirs still being held. Approving without the replay would leave the
 * director to chase the sender for a resend, which is the friction this whole
 * feature exists to remove.
 */
export async function approveSender(address: string): Promise<ApprovalResult> {
  await assertDirector()
  const orgId = await getOrgId()
  await assertFullPlan(orgId)
  const { user } = await withAuth()
  const approvedBy = user?.email ?? null

  await addAllowedSender(orgId, address, approvedBy)
  const outcome = await replayHeldDeliveries(orgId, address, approvedBy)

  revalidatePath("/innstillinger")
  revalidatePath("/notesett")
  return { created: outcome.noteSetIds.length, failed: outcome.failed }
}

/**
 * Revoke an approved address. Does not touch org members — their access comes
 * from WorkOS membership, so removing it means removing them there.
 */
export async function revokeSender(address: string): Promise<void> {
  await assertDirector()
  const orgId = await getOrgId()
  await removeAllowedSender(orgId, address)
  revalidatePath("/innstillinger")
}

/** Fresh token for the members widget. The widget calls this itself (on mount
 *  and whenever the one-hour token runs out), so a long-open page keeps working. */
export async function getMembersWidgetToken(): Promise<string> {
  return createMembersWidgetToken()
}

/**
 * Create the org's SFTP login, or replace its password. Director-only. The
 * plaintext password is returned this once and never stored, and the previous
 * one stops working at once, so a printer set up with it must be updated.
 */
export async function issueSftpLogin(): Promise<{ username: string; password: string }> {
  await assertDirector()
  const orgId = await getOrgId()
  await assertFullPlan(orgId)
  const login = await issueSftpPassword(orgId)
  revalidatePath("/innstillinger")
  return login
}

/**
 * Delete the org's saved Styreportalen login (WorkOS Vault). The stored
 * session stays, so syncs work until it expires; after that the director
 * logs in with the form again.
 */
export async function forgetPortalLogin(): Promise<void> {
  await assertDirector()
  const orgId = await getOrgId()
  await forgetLogin(orgId, "styreportalen")
  revalidatePath("/innstillinger")
}
