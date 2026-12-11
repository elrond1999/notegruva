/**
 * Which flags and plan does each org really have in the WorkOS environment the
 * app uses? The flags are read with the app's own code (WorkOS Feature Flags);
 * the metadata beside them holds the plan, and a flag left there does nothing.
 * Read-only. Prints no org name or id, only the number of note sets, so the
 * output is safe to quote. From the repo root:
 *
 *   npx tsx --tsconfig apps/web/tsconfig.json --env-file=apps/web/.env.local .claude/skills/workos-docs/org-flags.mts
 */
import { resolve } from "node:path"

const lib = resolve(import.meta.dirname, "../../../apps/web/src")
const { db } = (await import(`${lib}/db/index.ts`)) as typeof import("../../../apps/web/src/db/index")
const { noteSets } = (await import(`${lib}/db/schema.ts`)) as typeof import("../../../apps/web/src/db/schema")
const { getOrgFeatureFlags, getOrgMetadata } = (await import(`${lib}/lib/auth.ts`)) as typeof import("../../../apps/web/src/lib/auth")

const failed = (err: unknown) => `could not read: ${err instanceof Error ? err.message : "error"}`

const sets = await db.select({ orgId: noteSets.orgId }).from(noteSets)
const count = new Map<string, number>()
for (const { orgId } of sets) count.set(orgId, (count.get(orgId) ?? 0) + 1)
for (const [orgId, n] of [...count].sort((a, b) => b[1] - a[1])) {
  const flags = await getOrgFeatureFlags(orgId).then((slugs) => [...slugs].join(", ") || "none", failed)
  const metadata = await getOrgMetadata(orgId).then((m) => JSON.stringify(m), failed)
  console.log(`org with ${n} note sets: flags: ${flags}; metadata: ${metadata}`)
}
process.exit(0)
