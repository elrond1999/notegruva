// Delete all of one organization's data, 3 months after the band stops
// (docs/use-cases.md, UC-11; docs/spec.md, *Deleting an organization*).
//
//   cd apps/web
//   npx tsx --env-file=.env.local scripts/delete-org.mts --org <orgId>          # dry run
//   npx tsx --env-file=.env.local scripts/delete-org.mts --org <orgId> --yes    # deletes
//
// The dry run changes nothing: it prints the org's name, its rows per table,
// its S3 objects and bytes per category, and what goes in WorkOS. With --yes
// it deletes in this order: S3, the database (one transaction), WorkOS (the
// saved portal logins in Vault, each member's user when it is in no other org,
// then the org). A run that stops halfway is started again with the same
// command: rows go only once every blob is gone, and WorkOS needs no row.
//
// Never opens a blob: S3 is listed (keys and sizes) and deleted by key.

import { DeleteObjectsCommand, S3Client, paginateListObjectsV2 } from "@aws-sdk/client-s3"
import { getWorkOS } from "@workos-inc/authkit-nextjs"

const args = process.argv.slice(2)
const yes = args.includes("--yes")
const orgId = args[args.indexOf("--org") + 1]
if (!args.includes("--org") || !orgId || orgId.startsWith("--")) {
  console.error("usage: delete-org.mts --org <orgId> [--yes]")
  process.exit(1)
}

const { countOrgRows, deleteOrgRows, orgBusyReason, orgBlobCategory, readOrgBlobIds } = await import(
  "../src/lib/org-data.js"
)
const { db, rowsOf } = await import("../src/db/index.js")
const { sql } = await import("drizzle-orm")

const KNOWN_PORTALS = ["styreportalen"]

const bucket = process.env.S3_BUCKET
const prefix = process.env.BLOB_PATH_PREFIX || "development"
if (!bucket) throw new Error("S3_BUCKET is not set")
const s3 = new S3Client({ region: process.env.S3_REGION ?? "eu-west-1" })
const workos = getWorkOS()

function gb(bytes: number): string {
  return `${(bytes / 1e9).toFixed(2)} GB`
}

function isNotFound(err: unknown): boolean {
  return err instanceof Error && "status" in err && (err as { status: unknown }).status === 404
}

// --- WorkOS: what the org is, and who goes with it --------------------------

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
    statuses: ["active", "inactive", "pending"],
    limit: 100,
  })
  for (const m of await memberships.autoPagination()) memberUserIds.add(m.userId)
}

/** Members in no other org: their user goes too (owner, 2026-12-09). */
const soleUsers: string[] = []
let usersInOtherOrgs = 0
for (const userId of memberUserIds) {
  const theirs = await workos.userManagement.listOrganizationMemberships({
    userId,
    statuses: ["active", "inactive", "pending"],
    limit: 100,
  })
  const others = (await theirs.autoPagination()).filter((m) => m.organizationId !== orgId)
  if (others.length > 0) {
    usersInOtherOrgs++
    continue
  }
  soleUsers.push(userId)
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

// --- Database and S3: what the org has --------------------------------------

const rows = await countOrgRows(orgId)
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

console.log(`Organization ${orgId}: ${orgName ?? "(not in WorkOS)"}`)
console.log(`\nDatabase rows:`)
for (const c of rows) console.log(`  ${c.table.padEnd(32)} ${String(c.rows).padStart(9)}`)
console.log(`\nS3 (s3://${bucket}/${prefix}/): ${keys.length} objects, ${gb(totalBytes)}`)
for (const [category, t] of [...perCategory].sort((a, b) => b[1].bytes - a[1].bytes)) {
  console.log(`  ${category.padEnd(32)} ${String(t.objects).padStart(9)} objects ${gb(t.bytes).padStart(10)}`)
}
console.log(`\nWorkOS:`)
console.log(`  organization                     ${orgName === null ? "already gone" : "delete"}`)
console.log(`  members                          ${memberUserIds.size}`)
console.log(`  users deleted (no other org)     ${soleUsers.length}`)
console.log(`  users kept (in another org)      ${usersInOtherOrgs}`)
console.log(`  Vault objects                    ${vaultObjects.map((v) => v.name).join(", ") || "none"}`)

if (!yes) {
  console.log(`\nDry run: nothing was deleted. Add --yes to delete all of the above.`)
  process.exit(0)
}

const busy = await orgBusyReason(orgId)
if (busy) {
  console.error(`\nRefused: the org has work running (${busy}). Look at it before deleting.`)
  process.exit(1)
}

// --- Delete: S3, then rows, then WorkOS --------------------------------------

console.log(`\nDeleting ${keys.length} S3 objects…`)
for (let i = 0; i < keys.length; i += 1000) {
  const batch = keys.slice(i, i + 1000)
  const result = await s3.send(
    new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true } }),
  )
  if (result.Errors && result.Errors.length > 0) {
    const first = result.Errors[0]
    throw new Error(`S3 refused ${result.Errors.length} deletes (${first.Key}: ${first.Code}). No rows deleted; run again.`)
  }
}

console.log(`Deleting database rows…`)
for (const c of await deleteOrgRows(orgId)) {
  if (c.rows > 0) console.log(`  ${c.table.padEnd(32)} ${String(c.rows).padStart(9)}`)
}

console.log(`Deleting in WorkOS…`)
for (const v of vaultObjects) await workos.vault.deleteObject({ id: v.id })
for (const userId of soleUsers) await workos.userManagement.deleteUser(userId)
if (orgName !== null) await workos.organizations.deleteOrganization(orgId)

console.log(
  `\nDone ${new Date().toISOString()}: ${orgName ?? orgId} deleted, ${keys.length} S3 objects (${gb(totalBytes)}), ` +
    `${rows.reduce((sum, c) => sum + c.rows, 0)} rows, ${soleUsers.length} users, ${vaultObjects.length} Vault objects.`,
)
process.exit(0)
