# User menu in the top bar

Status: done
Date: 2026-12-13

## Why

Everything about the person (who is signed in, which organization they act in,
signing out) sits at the top of *Innstillinger*, mixed in with the
organization's settings. More is coming that belongs to the person, not the
organization: their own profile and the invitations they have received. Those
need a home of their own that is one click away on every page.

## What changes

- The top bar gets a user icon (a person in a circle) to the right of the cog.
- A click opens a menu:
  - At the top, not clickable: the signed-in email and the active organization.
  - **Min profil**: a placeholder, shown greyed out with *Kommer snart*.
  - **Invitasjoner**: a placeholder, shown greyed out with *Kommer snart*.
  - **Bytt organisasjon**: a submenu with the person's organizations, the
    active one ticked. Picking another switches to it, as the switch in
    *Innstillinger* does today. Shown only for someone in more than one
    organization.
  - **Logg ut**.
- Before an organization is chosen (the org picker, the demo offer), the same
  icon replaces the **Logg ut** button. Its menu has the email and **Logg ut**
  only, since the org picker on the page already does the switching.

## Out of scope

- A profile page and an invitations page. The two items stay disabled until
  those are their own changes.
- Any change to *Innstillinger* tabs other than the account line at the top.

## Decisions

- The icon is a hand-drawn SVG like the cog (`gear-icon.tsx`): the app has no
  icon library, and one icon does not justify adding one. (2026-12-13)
- Placeholders are shown disabled, not hidden, so the menu shows what it is
  for. (2026-12-13)
- The account line at the top of *Innstillinger* goes away, so the person's
  things live in one place: the user menu. (owner, 2026-12-13)
- The icon sits to the right of the cog, where account menus usually are.
  (owner, 2026-12-13)

## Open questions

None.
