/**
 * What a demo org may do. A user with no organization can start a demo
 * (`startDemo`, app/_components/org-actions.ts): they get their own org,
 * tagged `plan: demo` in WorkOS, with room for {@link DEMO_NOTE_SET_LIMIT}
 * note sets and no email or SFTP channel. The owner opens an org for real by
 * changing its metadata in the WorkOS dashboard (lib/auth.ts `getOrgPlan`).
 * See docs/use-cases.md, *UC-8*.
 */
import { getOrgPlan } from "@/lib/auth"
import { countNoteSetsUsed } from "@/lib/org-usage"

export const DEMO_NOTE_SET_LIMIT = 3

/** Where a demo user asks for full access. */
export const SUPPORT_EMAIL = "hei@notegruva.no"

export const DEMO_LIMIT_MESSAGE = `Demoen har plass til ${DEMO_NOTE_SET_LIMIT} notesett. Kontakt ${SUPPORT_EMAIL} for full tilgang.`

export type DemoState =
  | { demo: false }
  | { demo: true; used: number; limit: number; exhausted: boolean }

export async function getDemoState(orgId: string): Promise<DemoState> {
  if ((await getOrgPlan(orgId)) !== "demo") return { demo: false }
  const used = await countNoteSetsUsed(orgId)
  return { demo: true, used, limit: DEMO_NOTE_SET_LIMIT, exhausted: used >= DEMO_NOTE_SET_LIMIT }
}

/**
 * Stop a demo org that has used its note sets. Called before anything that
 * makes a set or starts a batch. Checked at the start only: a drop that
 * starts with room left is sorted in full, even if it makes more sets than
 * the room that was left.
 */
export async function assertCanCreateNoteSet(orgId: string): Promise<void> {
  const state = await getDemoState(orgId)
  if (state.demo && state.exhausted) throw new Error(DEMO_LIMIT_MESSAGE)
}

/** Email and SFTP ingestion need full access. */
export async function assertFullPlan(orgId: string): Promise<void> {
  if ((await getOrgPlan(orgId)) === "demo") {
    throw new Error(`Krever full tilgang. Kontakt ${SUPPORT_EMAIL}.`)
  }
}
