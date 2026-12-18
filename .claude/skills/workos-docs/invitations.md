# WorkOS invitations

Read 2026-12-13. Sources: https://workos.com/docs/authkit/invitations.md (the flow),
https://workos.com/docs/reference/authkit/invitation.md (API: list, get, find-by-token,
send, accept, resend, revoke; each also at `.../invitation/<verb>.md`).

## How the flow works
- Each invitation is for one email and (usually) one organization. States: `pending`, `accepted`, `expired`, `revoked`.
- New user: the WorkOS email links to sign-up; signing up through that link joins the org.
- Existing user: clicking the link and signing in joins the org. Signing in *without* the link joins nothing: the invitation stays pending. So an app that wants "accept after sign-in" must list and accept itself.
- Accepting soon after sending counts as email verification.

## Calls (Node SDK, `getWorkOS().userManagement`)
SDK 9.3.1 types (to check a signature): `node_modules/.pnpm/@workos-inc+node@9.3.1/node_modules/@workos-inc/node/lib/workos-*.d.mts` from the repo root; grep `interface Invitation {` or the method name. `apps/web/node_modules` has no `@workos-inc/node` of its own (it comes through authkit-nextjs).

- `listInvitations({ email })` or `({ organizationId })`: the invitations, all states. Filter `state === "pending"` yourself.
- `getInvitation(id)`, `findInvitationByToken(token)`.
- `acceptInvitation(id)`: activates the membership, no sign-in. WorkOS says **the app must check the invitation is meant for the accepting user** (compare emails). After it, call `forgetMemberships(userId)`, or `listMemberships` serves the old list for up to 60 s.
- `revokeInvitation(id)`: only for pending ones; otherwise 400 `invite_not_pending`. There is **no decline** call: revoking is how a "decline" button works.
- `sendInvitation`, `resendInvitation`: subject to WorkOS email quotas (separate from API limits; staging shares one daily quota for sends and resends).

## Gotcha: which email may accept
For an org invitation to a consumer domain (gmail), only the exact address can accept. For a corporate domain, **any address on the same domain** can, through WorkOS's own flow. Our own accept button should match the exact email.

## Neighbours (not captured)
- Custom invitation emails: https://workos.com/docs/authkit/custom-emails.md
- Email quotas: https://workos.com/docs/reference/rate-limits (section *invitation email quotas*)
