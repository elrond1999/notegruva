/**
 * Every org in WorkOS, newest first: name, plan, created, members, last sign-in.
 * Read-only. Emails are hidden unless you pass --emails (needed only to know
 * whom to contact; keep that output out of the repo, it is public).
 *
 *   cd apps/web && npx tsx --env-file=.env.local ../../.claude/skills/workos-docs/demo-orgs.mts [--emails]
 */
interface List<T> { data: T[] }
interface Org { id: string; name: string; created_at: string; metadata?: Record<string, string> }
interface Membership { user_id: string; status: string; role?: { slug: string } }
interface User { email: string; last_sign_in_at: string | null }

const key = process.env.WORKOS_API_KEY
if (!key) throw new Error("WORKOS_API_KEY is missing: run pnpm env:pull")
const showEmails = process.argv.includes("--emails")

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`https://api.workos.com${path}`, { headers: { Authorization: `Bearer ${key}` } })
  if (!res.ok) throw new Error(`${path.split("?")[0]}: ${res.status}`)
  return (await res.json()) as T
}

const orgs = await get<List<Org>>("/organizations?limit=100&order=desc")
for (const org of orgs.data) {
  console.log(`${org.id} | ${org.name} | plan ${org.metadata?.plan ?? "(none)"} | created ${org.created_at}`)
  const members = await get<List<Membership>>(
    `/user_management/organization_memberships?organization_id=${org.id}&limit=100`,
  )
  for (const m of members.data) {
    const user = await get<User>(`/user_management/users/${m.user_id}`)
    const who = showEmails ? user.email : m.user_id
    console.log(`  ${m.role?.slug ?? "?"} ${m.status} | ${who} | last sign-in ${user.last_sign_in_at ?? "never"}`)
  }
}
