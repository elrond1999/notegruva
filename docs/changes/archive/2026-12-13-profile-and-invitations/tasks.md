# Tasks: profile page and received invitations

In order. Tick each task when it is done and checked.

- [x] `lib/invitations.ts`: list pending (filter, cache, org and inviter names), with tests for the filter (proof: `invitations.test.ts`)
- [x] Accept and decline server actions with the email check (proof: tests for the refusals)
- [x] `/invitasjoner` page and an invitation list view, with stories (proof: `preview-ui` screenshots)
- [x] `/profil` page, its view and `updateProfile`, with stories (proof: `preview-ui` screenshots, a test for the name rules)
- [x] User menu: items enabled and linked, the pending count (proof: story)
- [x] Invitations above `OrgPicker` and `DemoOffer`
- [ ] The real app shows both pages (proof: `dev-env` smoke check). Not done: this worktree has no `.env.local`, and getting one pulls production secrets from Fly; typecheck, unit tests and Storybook shots pass

Always last:

- [x] Tests and typecheck pass
- [x] `delta.md` is applied to `docs/use-cases.md` and `docs/spec/`
- [x] Folder moved to `docs/changes/archive/<YYYY-MM-DD>-<name>/`, status `done`
