/**
 * Per-organization feature flags (docs/spec.md, *Organization feature flags*).
 *
 * A flag is set on WorkOS's own Feature Flags page, and its slug is the key
 * here. The org has the feature when WorkOS lists the flag as enabled for it.
 * The org's WorkOS metadata holds the plan, never a flag.
 *
 * `orgHasFeature` answers the question. `withOrgFeature` runs a piece of work
 * with the answer applied, for a flag that code below the web app asks about
 * (a flag with a `scope`). To add a flag, add an entry to `ORG_FEATURES`.
 */
import { eq } from "drizzle-orm"
import { runWithAi } from "@notegruva/core/ai-policy"
import { db } from "@/db/index"
import { noteSets } from "@/db/schema"
import { logger } from "@/lib/log"

const log = logger("pipeline")

export interface OrgFeature {
  /** The slug of the WorkOS Feature Flag. Also the flag's name in logs. */
  key: string
  /**
   * Applies the answer to a piece of work, for a feature the packages ask
   * about on their own (they know nothing about orgs). Without it,
   * `withOrgFeature` only runs the work, and callers ask `orgHasFeature`.
   */
  scope?: <T>(enabled: boolean, fn: () => T) => T
}

export const ORG_FEATURES = {
  /**
   * The org's pages and OCR text may go to an AI model vendor. Sheet music is
   * licensed, so this is opt-in (docs/spec.md, *AI is opt-in per
   * organization*): in WorkOS it is served to one org at a time, never to
   * "Everyone else". The scope is the packages' AI policy: outside it, the web
   * app allows no model call at all (`instrumentation.ts`).
   */
  ai: { key: "ai", scope: runWithAi },
  /**
   * The org's directors see what the org costs, as direct cost (the *Kostnad*
   * tab under Innstillinger). Enabled for an org that pays direct cost. An org
   * that pays a margin must not have it: the tab knows no margin.
   */
  costs: { key: "costs" },
  /**
   * The music on the org's pages may be read (by homr, on our own machine)
   * to place pages that print nothing about their song (docs/spec,
   * *Music reading is opt-in per organization*). It costs machine time, so
   * the owner enables it. No scope: only the music pass and the staging
   * area ask, with `orgHasFeature`.
   */
  music: { key: "music" },
  /**
   * A tap on a line of text on a page gathers every page with that text into
   * one note set (docs/spec, *Gathering pages by a line of text*). No setting
   * for directors: nothing happens until a person presses a button.
   */
  gather: { key: "gather" },
} satisfies Record<string, OrgFeature>

export type OrgFeatureKey = keyof typeof ORG_FEATURES

function resolve(feature: OrgFeature | OrgFeatureKey): OrgFeature {
  return typeof feature === "string" ? ORG_FEATURES[feature] : feature
}

/**
 * Does the org have the feature? "No" when WorkOS cannot say: every flag is
 * opt-in, so disabled is the safe side, and the warning tells the operator why.
 */
export async function orgHasFeature(
  orgId: string,
  feature: OrgFeature | OrgFeatureKey,
): Promise<boolean> {
  try {
    // Loaded here, not at the top: `lib/auth` pulls in the WorkOS Next.js
    // package, which the page workers' own modules (and their tests) must not
    // need just to be imported.
    const { getOrgFeatureFlags } = await import("@/lib/auth")
    return (await getOrgFeatureFlags(orgId)).has(resolve(feature).key)
  } catch (err) {
    log.warn("could not read an org feature flag, treating it as disabled", {
      orgId,
      feature: resolve(feature).key,
      error: err instanceof Error ? err.message : String(err),
    })
    return false
  }
}

/** Run `fn` with the org's answer for the feature applied to it. */
export async function withOrgFeature<T>(
  orgId: string,
  feature: OrgFeature | OrgFeatureKey,
  fn: () => Promise<T>,
): Promise<T> {
  const { scope } = resolve(feature)
  if (!scope) return fn()
  return scope(await orgHasFeature(orgId, feature), fn)
}

// A note set never changes org, so the lookup is kept for the process's life
// (a worker asks once per page). Bounded: a worker lives for hours at most.
const orgOfNoteSet = new Map<string, string>()

/** `withOrgFeature` for work that only knows its note set. A set that no
 *  longer exists runs with the feature disabled. */
export async function withNoteSetFeature<T>(
  noteSetId: string,
  feature: OrgFeature | OrgFeatureKey,
  fn: () => Promise<T>,
): Promise<T> {
  let orgId = orgOfNoteSet.get(noteSetId)
  if (!orgId) {
    const row = await db.query.noteSets.findFirst({
      where: eq(noteSets.id, noteSetId),
      columns: { orgId: true },
    })
    if (!row) {
      const { scope } = resolve(feature)
      return scope ? scope(false, fn) : fn()
    }
    orgId = row.orgId
    orgOfNoteSet.set(noteSetId, orgId)
  }
  return withOrgFeature(orgId, feature, fn)
}
