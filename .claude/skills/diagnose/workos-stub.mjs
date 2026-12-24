/**
 * Answers the one WorkOS question a new note set asks (the org's plan) for a
 * run against a local copy, and refuses every other request. Use with
 * `NODE_OPTIONS="--import <this file>"`: SKILL.md, *Rehearse moves and merges*.
 */
globalThis.fetch = async (input) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url)
  if (url.hostname !== "api.workos.com" || !url.pathname.startsWith("/organizations/")) {
    throw new Error(`no network in a rehearsal: ${url.hostname}`)
  }
  const at = "2026-01-01T00:00:00Z"
  return Response.json({ object: "organization", id: "org_local", name: "Local", domains: [], metadata: {}, created_at: at, updated_at: at })
}
