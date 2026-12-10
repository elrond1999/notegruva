# WorkOS Feature Flags (the product)

Read 2026-12-10, SDK `@workos-inc/node` 9.3.1. Whether the app reads this product or
the org metadata for a given flag: see `docs/spec/organizations.md`, *Organization
feature flags*. `docs/changes/workos-feature-flags/` proposes the move for `music`
and `costs`.

## The call for one organization

`getWorkOS().featureFlags.listOrganizationFeatureFlags({ organizationId, limit: 100 })`,
which is `GET /organizations/{id}/feature-flags`. It is **not** under
`workos.organizations`. It needs the API key only, no session, so workers and ops
commands can use it. `.data` holds only the flags that are enabled for the org;
match on `slug`. About 0.15 s per call.

| flag served to | in the org's list | known from |
|---|---|---|
| the org | yes | Production, 2026-12-10 |
| another org, *Everyone else* False | no | Production, 2026-12-10 |
| a user only | no | docs, not tried |
| *Everyone else* True | yes, for every org | docs, not tried |
| disabled for the environment | no | docs, not tried |

## Traps

- Flags exist in every environment, but rules and the enable switch are per
  environment (Staging, Production).
- "Serves N users" on the dashboard page does not have to mean user rules: `music`
  said 2 users while its target list held one org and no user.
- The `feature_flags` claim in the session token is for a signed-in user and
  includes that user's own rules. Do not use it for an org's answer.
- The SDK's polling client (`featureFlags.createRuntimeClient()`) ignores rules that
  serve False before SDK 12.0.0.
- Rate limit: 6,000 requests a minute per API key.

## Looking at the rules (read-only)

`(await getWorkOS().get("/sdk/feature-flags")).data` gives every flag with `enabled`,
`default_value` and `targets` (`organizations`, `users`). It is the SDK's internal
poll endpoint: fine for a check by hand, not for the app. Print counts, never ids.

A script outside the app cannot `require.resolve("@workos-inc/authkit-nextjs")` (ESM
only). Import `apps/web/src/lib/auth.ts`, or the package's `dist/esm/index.js` by
path, with `npx tsx --tsconfig apps/web/tsconfig.json --env-file=apps/web/.env.local`.

Docs: https://workos.com/docs/feature-flags.md,
https://workos.com/docs/reference/feature-flags/targeting/list-for-organization.md,
https://workos.com/docs/feature-flags/custom-targets.md (not captured: rules on
things WorkOS has no model for, such as a plan).
