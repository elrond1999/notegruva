# Delta: profile page and received invitations

## docs/use-cases.md

### Changed: *Workflow* → the paragraph on the top bar (after the one on **Filer**)

Was:

> Its menu shows who is signed in and in which organization, **Min profil** and **Invitasjoner** (both marked *Kommer snart* for now), **Bytt organisasjon** for someone in more than one, and **Logg ut**. Before an organization is chosen (the picker, the demo offer) there is no *Innstillinger*, and the user icon's menu holds only the email and **Logg ut**: the picker on the page does the switching.

Becomes:

> Its menu shows who is signed in and in which organization, **Min profil**, **Invitasjoner** (with how many are waiting, when any are), **Bytt organisasjon** for someone in more than one, and **Logg ut**. See *UC-7b*. Before an organization is chosen (the picker, the demo offer) there is no *Innstillinger*, and the user icon's menu holds only the email and **Logg ut**: the picker on the page does the switching, and pending invitations are listed on the page itself.

### Added: *UC-7b: My profile and my invitations*, after *UC-7: Manage who is in the organization*

> ### UC-7b: My profile and my invitations
>
> A member opens the user menu and picks **Min profil**. The page shows their first and last name, which they can change and save, their email address, and the organizations they are in with their role in each (*Administrator* or *Medlem*). The email address can't be changed here yet.
>
> The director of a second band invites someone who already uses Notegruva. The invitation email still works, but the member doesn't need it: **Invitasjoner** in the user menu shows a count, and the page lists each pending invitation sent to their email address, with the organization, who sent it and when it runs out. **Bli med** makes them a member and switches the app to that organization; **Avslå** withdraws the invitation, and the director sees it as withdrawn in the members table. Only invitations to the exact address they are signed in with are shown.
>
> Someone with no organization yet, or several and none chosen, sees their pending invitations at the top of the page, above the demo offer or the organization picker, with the same two buttons. So a person who was invited, but signed in without the email's link, is not offered a demo when a band is waiting for them.

### Changed: *UC-8: Try Notegruva without an organization*, the last paragraph

Was:

> The screen also says that someone whose band already uses Notegruva should ask the director for an invite instead.

Becomes:

> The screen also says that someone whose band already uses Notegruva should ask the director for an invite instead. An invitation that is already waiting is shown above the demo (*UC-7b*).

## docs/spec/organizations.md

### Added: *Organizations and members*, after the **Membership cache** bullet

> - **Profile** (UC-7b) is `/profil`, our own page (not WorkOS's `UserProfile` widget, which is English only). It reads the user from `withAuth()` and the memberships from `listMemberships`. **Lagre** is the `updateProfile` server action (`profil/actions.ts`): it trims both names, caps them at 100 characters, and calls `userManagement.updateUser` for the session's own user id, never one from the form. AuthKit's session keeps the old name until it refreshes, so the page reads the user from WorkOS (`getUser`) after a save.
> - **Received invitations** (UC-7b) live in WorkOS. `listPendingInvitations(user)` in `lib/invitations.ts` calls `userManagement.listInvitations({ email })` and keeps those that are `pending`, belong to an organization the user is not already in, and match the signed-in email exactly (case ignored). It adds the org's name (`getOrganizationName`) and the inviter's name when `inviterUserId` is set. The result is cached 60 seconds per user, because the menu's count reads it on every page; accepting or declining drops it, and `forgetMemberships` too.
> - **Bli med** is `acceptInvitation(id)` and **Avslå** is `declineInvitation(id)` (`_components/invitation-actions.ts`). Both fetch the invitation by id first and refuse unless it is pending and its email is the signed-in email. Accept calls `userManagement.acceptInvitation`, then `switchToOrganization` into its org. Decline calls `userManagement.revokeInvitation` (WorkOS has no decline).
> - `/invitasjoner` lists them for a user with an active org; `OrgPicker` and `DemoOffer` list them above themselves for a user with none.
