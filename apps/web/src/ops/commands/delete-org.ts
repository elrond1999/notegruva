/**
 * Delete all of one organization's data, 3 months after the band stops
 * (docs/use-cases.md, UC-11; docs/spec.md, *Deleting an organization*).
 *
 *   pnpm ops delete-org --org <orgId>             # dry run
 *   pnpm ops delete-org --org <orgId> --execute   # deletes
 *
 * The order is S3, then the database (one transaction), then WorkOS (the saved
 * portal logins in Vault, each member's user when it is in no other org, then
 * the org). A run that stops halfway is started again with the same flags:
 * rows go only once every blob is gone, and WorkOS needs no row.
 *
 * Never opens a blob: S3 is listed (keys and sizes) and deleted by key.
 */
import { DeleteObjectsCommand, S3Client, paginateListObjectsV2 } from "@aws-sdk/client-s3"
import { InvalidArgumentError } from "@commander-js/extra-typings"
import { sql } from "drizzle-orm"
import { db, rowsOf } from "@/db/index"
import {
  countOrgRows,
  deleteOrgRows,
  orgBlobCategory,
  orgBusyReason,
  readOrgBlobIds,
} from "@/lib/org-data"
import { defineOpsCommand } from "@/ops/define"

const KNOWN_PORTALS = ["styreportalen"]
const MEMBERSHIP_STATUSES: Array<"active" | "inactive" | "pending"> = ["active", "inactive", "pending"]

/** A WorkOS organization id: `org_` and a 26-character ULID. */
export function parseOrgId(value: string): string {
  if (!/^org_[0-9A-HJKMNP-TV-Z]{26}$/.test(value)) {
    throw new InvalidArgumentError("expected a WorkOS organization id, org_ and 26 characters")
  }
  return value
}

function gb(bytes: number): string {
  return `${(bytes / 1e9).toFixed(2)} GB`
}

function isNotFound(err: unknown): boolean {
  return err instanceof Error && "status" in err && (err as { status: unknown }).status === 404
}

export const deleteOrg = defineOpsCommand({
  name: "delete-org",
  description: "delete all of one organization's data: S3 blobs, database rows, and the org in WorkOS",
  mutates: true,
  options: (cmd) => cmd.requiredOption("--org <orgId>", "the WorkOS organization id", parseOrgId),
  async run({ options, execute, apply, log }) {
    const orgId = options.org
    const bucket = process.env.S3_BUCKET
    const prefix = process.env.BLOB_PATH_PREFIX || "development"
    if (!bucket) throw new Error("S3_BUCKET is not set")
    const s3 = new S3Client({ region: process.env.S3_REGION ?? "eu-west-1" })
    // Loaded here, not at the top: authkit-nextjs imports `next/cache`, which
    // only resolves at run time, so tests of this file could not import it.
    const { getWorkOS } = await import("@workos-inc/authkit-nextjs")
    const workos = getWorkOS()

    // --- What there is ---------------------------------------------------------

    let orgName: string | null = null
    try {
      orgName = (await workos.organizations.getOrganization(orgId)).name
    } catch (err) {
      if (!isNotFound(err)) throw err
    }

    const memberUserIds = new Set<string>()
    if (orgName !== null) {
      const memberships = await workos.userManagement.listOrganizationMemberships({
        organizationId: orgId,
        statuses: MEMBERSHIP_STATUSES,
        limit: 100,
      })
      for (const m of await memberships.autoPagination()) memberUserIds.add(m.userId)
    }

    // Members in no other org: their user goes too (owner, 2026-12-09).
    const soleUsers: string[] = []
    for (const userId of memberUserIds) {
      const theirs = await workos.userManagement.listOrganizationMemberships({
        userId,
        statuses: MEMBERSHIP_STATUSES,
        limit: 100,
      })
      const others = (await theirs.autoPagination()).filter((m) => m.organizationId !== orgId)
      if (others.length === 0) soleUsers.push(userId)
    }

    const portals = new Set(KNOWN_PORTALS)
    for (const r of rowsOf<{ portal: string }>(
      await db.execute(sql`select portal from external_sessions where org_id = ${orgId}`),
    )) {
      portals.add(r.portal)
    }
    const vaultObjects: Array<{ id: string; name: string }> = []
    for (const portal of portals) {
      const name = `${portal}-login-${orgId}`
      try {
        vaultObjects.push({ id: (await workos.vault.readObjectByName(name)).id, name })
      } catch (err) {
        if (!isNotFound(err)) throw err
      }
    }

    const rows = await countOrgRows(orgId)
    const totalRows = rows.reduce((sum, c) => sum + c.rows, 0)
    const ids = await readOrgBlobIds(orgId)
    const keys: string[] = []
    const perCategory = new Map<string, { objects: number; bytes: number }>()
    for await (const page of paginateListObjectsV2({ client: s3 }, { Bucket: bucket, Prefix: `${prefix}/` })) {
      for (const o of page.Contents ?? []) {
        const category = o.Key ? orgBlobCategory(o.Key, prefix, ids) : null
        if (!category || !o.Key) continue
        keys.push(o.Key)
        const t = perCategory.get(category) ?? { objects: 0, bytes: 0 }
        t.objects++
        t.bytes += o.Size ?? 0
        perCategory.set(category, t)
      }
    }
    const totalBytes = [...perCategory.values()].reduce((sum, t) => sum + t.bytes, 0)

    log(`Organization ${orgId}: ${orgName ?? "(not in WorkOS)"}`)
    log(`\nDatabase rows: ${totalRows}`)
    for (const c of rows) log(`  ${c.table.padEnd(32)} ${String(c.rows).padStart(9)}`)
    log(`\nS3: ${keys.length} objects, ${gb(totalBytes)}`)
    for (const [category, t] of [...perCategory].sort((a, b) => b[1].bytes - a[1].bytes)) {
      log(`  ${category.padEnd(32)} ${String(t.objects).padStart(9)} objects ${gb(t.bytes).padStart(10)}`)
    }
    log(`\nWorkOS:`)
    log(`  organization                     ${orgName === null ? "already gone" : "present"}`)
    log(`  members                          ${memberUserIds.size}`)
    log(`  users in no other org            ${soleUsers.length}`)
    log(`  users kept (in another org)      ${memberUserIds.size - soleUsers.length}`)
    log(`  Vault objects                    ${vaultObjects.map((v) => v.name).join(", ") || "none"}`)
    log()

    const busy = await orgBusyReason(orgId)
    if (busy) {
      const refusal = `the org has work running (${busy}). Look at it before deleting.`
      if (execute) throw new Error(`Refused: ${refusal}`)
      log(`--execute would be refused now: ${refusal}\n`)
    }

    // --- Delete: S3, then rows, then WorkOS ------------------------------------

    await apply(`delete ${keys.length} S3 objects (${gb(totalBytes)})`, async () => {
      for (let i = 0; i < keys.length; i += 1000) {
        const batch = keys.slice(i, i + 1000)
        const result = await s3.send(
          new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true } }),
        )
        if (result.Errors && result.Errors.length > 0) {
          const first = result.Errors[0]
          throw new Error(
            `S3 refused ${result.Errors.length} deletes (${first.Key}: ${first.Code}). No rows deleted; run again.`,
          )
        }
      }
    })
    await apply(`delete ${totalRows} database rows in one transaction`, () => deleteOrgRows(orgId))
    await apply(`delete ${vaultObjects.length} Vault objects`, async () => {
      for (const v of vaultObjects) await workos.vault.deleteObject({ id: v.id })
    })
    await apply(`delete ${soleUsers.length} WorkOS users in no other org`, async () => {
      for (const userId of soleUsers) await workos.userManagement.deleteUser(userId)
    })
    if (orgName !== null) {
      await apply(`delete the WorkOS organization with its memberships`, () =>
        workos.organizations.deleteOrganization(orgId),
      )
    }

    if (execute) {
      log(
        `\nDone ${new Date().toISOString()}: ${orgId} deleted, ${keys.length} S3 objects (${gb(totalBytes)}), ` +
          `${totalRows} rows, ${soleUsers.length} users, ${vaultObjects.length} Vault objects.`,
      )
    }
  },
})
