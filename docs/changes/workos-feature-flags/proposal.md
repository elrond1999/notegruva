# `music` and `costs` follow WorkOS Feature Flags

Status: proposed
Date: 2026-12-10

## Why

The owner enabled `music` for one organization on WorkOS's own *Feature Flags*
page, and the app saw nothing: it reads only the organization's WorkOS metadata.
That page is the natural place to look for a flag, so the app should follow it.

## What changes

- The owner gives an organization `music` or `costs` on the *Feature Flags* page
  in WorkOS. The same two keys in the metadata no longer do anything.
- The rest works as before: a change reaches the app within a minute, and a short
  WorkOS outage changes nothing.
- `ai` and `plan` stay in the metadata (see *Open questions* for `ai`).

### What WorkOS answers

The app asks WorkOS for "all enabled feature flags for an organization"
(`GET /organizations/{id}/feature-flags`). It needs only the API key and the
organization's id, so web pages, workers and ops commands get the same answer.

| the flag is served to | the app sees | how we know |
|---|---|---|
| the organization | enabled | checked in Production |
| no rule for the organization, *Everyone else* is False | disabled | checked in Production, 6 organizations |
| a user only | disabled: the call takes no user | WorkOS documentation, not tried |
| everyone (*Everyone else* is True) | enabled for every organization, demos too | WorkOS documentation, not tried |
| anyone, but the flag is disabled for the environment | disabled for all | WorkOS documentation, not tried |

The check was read-only, on 2026-12-10. `music` came back for exactly the one
organization it serves. The "2 users" on the page are not rules: WorkOS lists one
organization and no user as a target, so they are most likely the members of that
organization.

## The switch-over

`costs` is in the metadata today for one organization, and WorkOS has no Feature
Flag called `costs` yet. In this order, or the *Kostnad* tab disappears:

1. **Owner, before the deploy.** In the WorkOS dashboard, environment
   *Production*, *Feature Flags*: create a flag with the slug `costs` (exactly
   that). Add a rule, *Target organizations*, with the organization that has the
   tab today, serving True. Leave *Everyone else* on False. Enable the flag for
   the environment and save. Leave the metadata as it is.
2. **Agent.** Run `org-flags.mts` (read-only). It must show `music` and `costs`
   for that organization, and neither for the others.
3. **Merge and deploy**, when the owner says yes. Check that the *Kostnad* tab is
   still there.
4. **Owner, when that works.** Remove the key `costs` from the organization's
   metadata. Keep `plan`. No organization has `music` there, so there is nothing
   else to remove. Until this step the old version can be deployed again and the
   tab stays.

`music` starts working for its organization with the deploy. From then on, new
batches there are read by the music pass.

## Out of scope

- Flags for single users, and flags in the browser or the session token.
- A settings page for directors.
- The parked cleanup idea (`docs/ideas/note-set-cleanup/`) says its flag is
  metadata. That is corrected if the idea is picked up.

## Decisions

- **Ask per organization, not from the session token** (2026-12-10). The token's
  `feature_flags` claim exists only for a signed-in user and mixes in rules for
  that user. Workers and ops commands have no session.
- **The list call, not WorkOS's polling client** (2026-12-10). The SDK also has a
  client that fetches every flag every 30 seconds and works out the answer itself.
  In the SDK version we have (9.3.1) it ignores rules that serve False, which
  WorkOS says is fixed in 12.0.0. With the list call WorkOS works out the answer,
  and it fits the cache we have.
- **In the SDK the call is `getWorkOS().featureFlags.listOrganizationFeatureFlags({ organizationId })`**
  (2026-12-10), not under `organizations`. No upgrade is needed.
- **Same cache rules, a separate cache** (2026-12-10). 60 seconds per organization
  and machine, the last answer reused when WorkOS fails, otherwise disabled with a
  warning. One failing call does not take the other with it. It is one extra call
  (about 0.15 s) when the answer is not cached.
- **Each flag has one source, named in `ORG_FEATURES`** (2026-12-10). Reading both
  places would make the switch-over easier, but then a flag removed in one place
  could still be enabled by the other. A new flag uses Feature Flags unless it is a
  consent.

## Open questions

1. **Should `ai` stay in the metadata?** Recommended: yes. `ai` is the consent to
   send an organization's licensed pages and text to an AI vendor. On the *Feature
   Flags* page one change (*Everyone else* to True) would enable it for every
   organization at once, demos too. In the metadata it can only be given to one
   organization at a time, on that organization's own page. No organization has it
   today, so waiting costs nothing.
