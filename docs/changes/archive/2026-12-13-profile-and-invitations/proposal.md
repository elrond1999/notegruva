# Profile page and received invitations

Status: done
Date: 2026-12-13

## Why

The user menu has **Min profil** and **Invitasjoner**, but both are greyed out
with *Kommer snart*. A person cannot fix how their name is shown, and someone
who already has an account and is invited to a second band has no place in the
app to see that invitation: they must find the WorkOS email and click its link.

## What changes

- **Min profil** opens `/profil`, a Norwegian page about the signed-in person:
  - first and last name, which they can edit and save (**Lagre**);
  - the email address, shown but not editable (changing it is out of scope);
  - the organizations they are in, with their role in each (*Administrator* or
    *Medlem*), the active one marked.
- **Invitasjoner** opens `/invitasjoner`: the pending invitations sent to the
  person's email address, one row each with the organization, who invited them
  (when WorkOS knows) and when it expires.
  - **Bli med** accepts it: the person joins the organization and the app
    switches to it.
  - **Avslå** declines it: the invitation is withdrawn and leaves the list.
  - With none: "Du har ingen ventende invitasjoner."
- The menu items are enabled. **Invitasjoner** shows how many are pending when
  there are any (*Invitasjoner 1*).
- Before an organization is chosen, pending invitations are listed at the top
  of the org picker and of the demo offer, with the same two buttons. Someone
  invited before they ever signed in, who signs in without the email's link,
  then sees the invitation instead of only the demo. The user menu there stays
  as it is: email and **Logg ut**.

## Out of scope

- Changing the email address, password, two-step login or signed-in devices.
  WorkOS has widgets for those, in English; they can be a later change.
- Invitations the organization has sent. Directors already see and manage
  those in the members table under *Innstillinger*.
- Inviting people from the user menu.

## Decisions

- Our own Norwegian pages, not WorkOS's `UserProfile` widget: the widget is
  English only, and name plus organizations is all we need now. (owner, 2026-12-13)
- *Invitasjoner* is the ones the person has received, not the ones the org
  sent. (owner, 2026-12-13)
- Invitations also show on the org picker and the demo offer. (owner, 2026-12-13)
- An invitation is shown and accepted only when its email is exactly the
  signed-in email (case ignored). WorkOS would let a work-domain invitation be
  taken by a colleague's address on the same domain; we do not offer that,
  since WorkOS asks the app to check the invitation is meant for the person
  accepting it. (2026-12-13)
- **Avslå** revokes the invitation in WorkOS (WorkOS has no "decline"). The
  director then sees it as withdrawn in the members table and can invite again.
  (2026-12-13)
- The pending count in the menu is read on every page, so it is cached for 60
  seconds per person, like memberships. Accepting or declining drops the cache.
  (2026-12-13)
- Role names are *Administrator* and *Medlem*, never *dirigent*: the person
  who runs Notegruva is not always the conductor. (2026-12-13)

## Open questions

None.
