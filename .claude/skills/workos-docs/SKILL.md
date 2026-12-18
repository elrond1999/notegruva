---
name: workos-docs
description: Knowledge about how Notegruva uses WorkOS (AuthKit login, organizations, roles, members) and what WorkOS offers around it (Widgets). Also how to see which orgs and demos exist and are active. Load before changing auth, org membership, roles or member management, or before researching WorkOS.
---
# WorkOS in Notegruva

WorkOS is the auth provider: login (AuthKit, `@workos-inc/authkit-nextjs`), organizations (one per ensemble), and memberships with a role. We store no users or roles in our DB.

Facts that are always true here:
- Code lives in `apps/web/src/lib/auth.ts` (role checks, org resolution, member lists) and `apps/web/src/app/_components/org-actions.ts` (org switching).
- "Director" = the WorkOS role slug `admin`. Roles are set in the WorkOS dashboard, never in env or DB.
- Two route guards in `auth.ts`: `directorGuard()` (admin only: dev routes, settings actions, members widget) and `memberGuard()` (any signed-in member of the org: the Styreportalen upload routes since 2026-12-01; most other routes, like approving, only call `getOrgId()`). Pages hide a button with `isDirector()`; when you change a guard, change the button's visibility too, or members get a clickable button that answers 403 "Kontoen har ikke tilgang".
- `listMemberships(userId)` caches for 60 seconds. Member changes happen in the WorkOS widget, outside our server, so the TTL is the only thing that makes them show up.
- Roles are defined per WorkOS environment (Staging, Production) and every org, including new ones, inherits them. Permissions on `admin` therefore apply to all orgs. An org only diverges if someone creates org-level custom roles for it (slug prefixed `org`); we don't.
- `listOrgMemberEmails(orgId)` is deliberately uncached (it gates email ingestion).
- An org's plan is WorkOS org metadata `plan`: `demo` limits it (3 note sets, no email/SFTP), anything else or no key is full. Read by `getOrgPlan` (60 s cache). Demo orgs are made by `createDemoOrganization`; the owner opens one by editing its metadata in the WorkOS dashboard (editable there since March 2026). See `lib/org-plan.ts`.
- Per-org feature flags (`ai`, `costs`, `music`) are WorkOS's own *Feature Flags* (since 2026-12-10; org metadata before that, and a flag left in the metadata does nothing). `lib/org-features.ts` holds them (`ORG_FEATURES`, the key is the flag's slug) with `orgHasFeature(orgId, flag)` and `withOrgFeature(orgId, flag, fn)`; both take a key or a definition. The answer comes from `getOrgFeatureFlags` in `lib/auth.ts` (its own 60 s cache, beside the plan's). Never serve `ai` to *Everyone else*: it is each org's consent. See feature-flags.md and the spec, *Organization feature flags*.
- **"The flag is enabled" but the feature does nothing:** look before you debug. `org-flags.mts` beside this file (read-only, run line in its header) prints every org's flags and metadata as the app sees them. The usual causes: the rule was made in the Staging environment, the flag is not enabled for the environment, the rule targets users and not the org, the slug differs from the key, or it was put in the metadata.
- The demo and the marketing page's "Prøv gratis" CTA both send new visitors to `/login` (`getSignInUrl`, no sign-up route), so they rely on sign-up being enabled in the WorkOS dashboard (AuthKit hosted page). Not verified from code; check the dashboard (Authentication settings) before changing that flow.

To research WorkOS docs, start from https://workos.com/docs/llms.txt: it lists every doc page as a `.md` URL (the shorter https://workos.com/llms.txt only points to the indexes since 2026-12; the API's own description is https://workos.com/openapi.json). `curl -sL <url>.md` returns the full page. WebFetch on the HTML pages often returns only an overview without the API details.

| doc | covers |
|-----|--------|
| widgets.md | `@workos-inc/widgets`: how our members page embeds `UsersManagement`, token, dashboard setup, theming, the English-only i18n gap |
| invitations.md | invitations a person received: list by email, accept (check the email yourself), revoke as "decline", the same-domain gotcha |
| user-management API → https://workos.com/docs/reference/user-management (not captured yet) | update user (name), update/delete organization membership, role slugs |
| UserProfile / UserSecurity / UserSessions widgets → https://workos.com/docs/widgets/user-profile.md (and user-security.md, user-sessions.md; not captured yet) | name, email change, password/MFA, sessions. No permission needed for UserProfile. English only, like the members table |
| metadata → https://workos.com/docs/authkit/metadata (not captured yet) | org/user metadata: max 10 keys, keys ≤40 chars, values ≤600 chars, no secrets; editable in the dashboard since 2026-03 (https://workos.com/changelog/edit-metadata-from-the-dashboard). We use the org key `plan` |
| roles & permissions → https://workos.com/docs/authkit/roles-and-permissions (not captured yet) | defining roles/permissions in the dashboard, the `role` session claim |
| Vault → https://workos.com/docs/vault/quick-start.md, https://workos.com/docs/vault/key-context.md (not captured yet; read 2026-10-28) | encrypted key-value secrets: `workos.vault.createObject({ name, value, context: { organizationId } })`, read by id or name, update, delete, versions. One key per context value (500 per environment by default, so key by org, never per record). The API key sees every org's objects: our server must check the org itself. Price not public. We store the Styreportalen login here: `lib/external/saved-login.ts`. SDK `@workos-inc/node` 9.3.1 (via authkit-nextjs `getWorkOS().vault`); key context passes through as-is, so use `organization_id` (what BYOK matches on); a missing object throws an error with `status` 404 |
| feature-flags.md | WorkOS's own *Feature Flags* product, where our org flags live: which server call answers for one org, what it returns, the SDK version trap, how to look at it read-only |
| org-activity.md | which orgs exist and which are active, for following up demos: `demo-orgs.mts` (WorkOS) plus the production tables, and how to read them |
