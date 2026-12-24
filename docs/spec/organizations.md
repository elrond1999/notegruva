# Organizations and members

Part of the technical specification. The index is `docs/spec.md`.

## Organizations and members

Users, organizations, memberships and roles all live in WorkOS; the database stores none of them, only an `org_id` on org-scoped rows. The session's active org comes from the WorkOS `organizationId` claim (`lib/auth.ts` → `resolveOrgContext`). "Director" is the WorkOS role slug `admin`; `assertDirector` guards every director-only action and route. Work any member may do goes through `memberGuard` (signed in, acting as an org): the Styreportalen upload routes (`/api/ingest/external` and the routes under it, `/api/external/login/password`).

- **Member management** (UC-7) is WorkOS's `UsersManagement` widget (`@workos-inc/widgets`), embedded on `/innstillinger` for directors only (`innstillinger/_components/members-widget.tsx`). It runs in the browser and calls WorkOS directly. Its token comes from the `getMembersWidgetToken` server action, which asserts the director role and calls `workos.widgets.createToken` with scope `widgets:users-table:manage` for the active org. Tokens last one hour; the widget gets a new one through the same action when needed.
- **Theme**: the widget is built on Radix Themes, so `WorkOsWidgets` gets the same theme props as the app's root `<Theme>`.
- **Language**: English only for now (WorkOS has not published its widget translation package). Switch to Norwegian once the SDK supports it.
- **WorkOS dashboard setup** (per environment): the `admin` role must hold the `widgets:users-table:manage` permission, and each app origin (`https://app.notegruva.no`, `http://localhost:3000`) must be an allowed web origin (Sessions tab), or the widget's browser calls fail CORS.
- **Membership cache**: `listMemberships` caches a user's memberships for 60 seconds. Changes made in the widget never pass through our server, so the short TTL is what bounds how long a removed member keeps resolving into the org.
- **Profile** (UC-7b) is `/profil`, our own page (not WorkOS's `UserProfile` widget, which is English only). It reads the user from `withAuth()` and the memberships from `listMemberships`. **Lagre** is the `updateProfile` server action (`profil/actions.ts`): it trims both names, caps them at 100 characters, and calls `userManagement.updateUser` for the session's own user id, never one from the form. AuthKit's session keeps the old name until it refreshes, so the page reads the user from WorkOS (`getUser`) after a save.
- **Received invitations** (UC-7b) live in WorkOS. `listPendingInvitations(user)` in `lib/invitations.ts` calls `userManagement.listInvitations({ email })` and keeps those that are `pending`, belong to an organization the user is not already in, and match the signed-in email exactly (case ignored). It adds the org's name (`getOrganizationName`) and the inviter's name when `inviterUserId` is set. The result is cached 60 seconds per user, because the menu's count reads it on every page; accepting or declining drops it, and `forgetMemberships` too.
- **Bli med** is `acceptInvitation(id)` and **Avslå** is `declineInvitation(id)` (`_components/invitation-actions.ts`). Both fetch the invitation by id first and refuse unless it is pending and its email is the signed-in email. Accept calls `userManagement.acceptInvitation`, then `switchToOrganization` into its org. Decline calls `userManagement.revokeInvitation` (WorkOS has no decline).
- `/invitasjoner` lists them for a user with an active org; `OrgPicker` and `DemoOffer` list them above themselves for a user with none.

### Demo orgs

A signed-in user with no organization (`resolveOrgContext` → `none`) sees `DemoOffer` instead of the app (UC-8). **Start demo** calls the `startDemo` server action (`_components/org-actions.ts`), which:

1. re-reads the user's memberships uncached and refuses if they have any;
2. creates a WorkOS organization with metadata `plan: demo` and the user as `admin` (`createDemoOrganization` in `lib/auth.ts`; if the membership fails, the org is deleted again);
3. mails the team (`lib/demo-signup-notify.ts`, to `DEMO_SIGNUP_NOTIFY_TO`, default `hei@notegruva.no`; a failed send is logged, never shown to the user);
4. `switchToOrganization` into the new org.

**The plan lives in WorkOS, not our DB.** `getOrgPlan(orgId)` reads the org's metadata: `plan: demo` is a demo, anything else (or no key) is full. Cached 60 seconds per org, like memberships, so an org opened in the WorkOS dashboard (edit metadata, set `plan` to `full`) is open within a minute. Orgs created before demos have no key, so they stay full.

**The limit** (`lib/org-plan.ts`, `DEMO_NOTE_SET_LIMIT = 3`) is checked with `assertCanCreateNoteSet` before anything that makes a set or starts a batch: `createNoteSet`, `createNoteSetForDrop`, `openUploadBatch`. Usage (`countNoteSetsUsed`, `lib/org-usage.ts`) is `org_usage.note_sets_created` plus one per batch not yet `grouped`. The counter is raised by the manual create actions and by batch grouping (every outcome entry that is not `added`, the reused staging set included), and a deleted set stays counted. It is lowered in one case only (`refundNoteSetCreated`): a batch set waiting in "Trenger tilsyn" that the director moves into another set ("Hører til…", "Slå sammen"). Grouping made that set only to ask, since it never adds to an existing set by itself, so a re-scan of a song does not use up a note set. It is kept for every org, not only demos. The check runs at the start only, so one drop can end above the limit; that is on purpose (nothing uploaded is thrown away). The in-flight term stops parallel drops from slipping past.

**Email and SFTP** need full access. In a demo org the *SFTP* and *E-post* tabs render `PlanGate` instead of the channel, so no inbox token or SFTP login is ever made. As a backstop, `rotateInboxAddress`, `approveSender` and `issueSftpLogin` call `assertFullPlan`, the email route rejects a demo org's mail as `rejected_unknown_address`, `/api/ingest/sftp/auth` answers `ok: false`, and `/api/ingest/sftp/upload` refuses the file.

Not limited: pages added to an existing set (upload on a set's page), re-analysis and sync.

### Organization feature flags

A feature that only some orgs get is a flag on WorkOS's own *Feature Flags* page, which the owner sets in the WorkOS dashboard. The flag's slug is its key here. Every flag is opt-in. The org's WorkOS metadata holds the plan, never a flag.

Only the org's own answer counts. The app asks WorkOS for the flags enabled for an org id (`featureFlags.listOrganizationFeatureFlags`), so a page, a worker and an ops command get the same answer, with no user session. A rule that serves the org enables the flag. A rule for a user does nothing here. *Everyone else* set to True enables the flag for every org, demo orgs too. A flag that is disabled for the environment is disabled for all, and one that does not exist in WorkOS is disabled. Staging and Production have their own rules.

`lib/org-features.ts` holds the flags and the two ways to use one. Each takes a flag's key (`"ai"`) or its definition (`ORG_FEATURES.ai`):

- **`orgHasFeature(orgId, feature)`** answers yes or no.
- **`withOrgFeature(orgId, feature, fn)`** runs `fn` with the answer applied to it, for a flag that code below the web app asks about. Such a flag's definition has a `scope` function that carries the answer into the work. `withNoteSetFeature` is the same for work that only knows its note set.

A flag is one entry in `ORG_FEATURES`: `{ key, scope? }`. The org's enabled flags come from `getOrgFeatureFlags(orgId)` in `lib/auth.ts`, one cached WorkOS lookup for all of them (60 seconds, per machine; the plan has its own), so a change in the dashboard reaches every machine within a minute. If WorkOS cannot be reached, the machine's last answer for the org is used for another minute, so a short outage changes nothing. With no earlier answer the flag counts as disabled and a warning is logged.

`gather` enables gathering pages by a line of text (*Batch ingestion* → *Gathering pages by a line of text*). It has no `scope` and no setting for directors: nothing happens until a person presses a button. A flag that is removed hides it within a minute, and pages already gathered stay where they are.

### Model vendors get text, never a page

Sheet music is licensed. No page image goes to an AI model vendor: not a full
page, a band, a crop or a masked copy. This holds for every org, with or without
the `ai` feature flag, and it has no setting.

What may go to a vendor is **text outside the music**: the words OCR read
outside the music regions (title, credits, part names, headings). Words inside
the music regions, where lyrics stand, stay on our machines. Whether an org's
text goes at all is the org's choice (*AI is opt-in per organization*).

A task that must see the page runs on a model on our own machines, like the
music reader (*Music reading is opt-in per organization*), or not at all. No
such model is installed, so nothing reads a page with a vision model today: OCR
is Paddle and Tesseract, clefs and key signatures come from template matching,
and rehearsal marks come from the local detector.

**How it is enforced.** `packages/vlm` holds no provider that calls a vendor. A
`VlmProvider` is a model on our own machines, and the vision tasks in
`packages/core/src/vlm-tasks/` call nothing else. One file may import a vendor
SDK, the analyze stage, for its text call.
`packages/vlm/src/vendor-sdk-imports.test.ts` lists it and fails when any other
file under `packages/`, `apps/` or `scripts/` imports a vendor SDK or names a
vendor's API host, when another package depends on one, or when the analyze
stage holds an image payload. CI runs it on every run of `ci.yml`, whatever
packages the change touches.

### AI is opt-in per organization

An org's text (see *Model vendors get text, never a page*) goes to an AI model vendor only when the org has opted in. The owner agrees with the org first, then serves the org the `ai` feature flag (see *Organization feature flags*) with a rule for that org. *Everyone else* must stay False for this flag: True would send every org's text to the vendor without their consent, and nothing in the code stops it. A demo org starts without it.

**What the flag gates.** The one vendor call: `analyze-metadata` (the header lines of the cover and overview pages, in the analyze stage). Without the flag the title and credits come from the heuristic. Analysis records no `llmError` for this, since nothing failed.

**How it is enforced.** The packages know nothing about orgs. They have an ambient AI policy (`packages/vlm/src/ai-policy.ts`, re-exported as `@notegruva/core/ai-policy`): `runWithAi(allowed, fn)` scopes a piece of work with `AsyncLocalStorage`, and each model call asks `aiAllowed()` right before it calls. `runWithAi` is the `ai` flag's `scope`, so `withOrgFeature(orgId, "ai", fn)` runs `fn` with the org's answer. Outside any scope the answer is the process default, and that is **not allowed, everywhere**: in the web app (`instrumentation.ts` also says `setAiDefault(false)`), in the CLI, in a script and in a test. So a code path nobody wrapped sends nothing, instead of leaking, and running the pipeline on real pages on a developer's machine with an API key in the environment sends nothing either. A test of a model task registers a fake provider and allows calls for its own file (`setAiDefault(true)`).

**Where the web app opens a scope:** `runAnalyze`, and each claimed page in `drainQueue`. No model call runs on a claimed page today; the scope stays so that a vision task on a local model is covered the day one exists. A new feature that sends org data to a model must run inside one of these scopes, or open its own.

### Music reading is opt-in per organization

Reading the notes on a page costs machine time and is new, so it runs only for an org with the `music` feature flag (on WorkOS's *Feature Flags* page, see *Organization feature flags*). The owner sets it. The reader is homr, on our own machine (`docs/spec/architecture.md`, *OMR service*). It is no AI vendor: no page leaves our machines, and the `ai` flag has nothing to do with it.

**What the flag gates.** The music pass after a batch is grouped, the reading of two voices of each analyzed set, the pages music places or moves and the suggestions it makes (*Batch ingestion* → *Matching by music*). Without the flag no page is read, no bar facts are stored, no page is placed by music and no music suggestion is made or shown. The staff width of a page is measured for every org: it is our own pixel code, costs 0.14 s a page and shows nothing.

**How it is enforced.** The pass asks `orgHasFeature(orgId, "music")` before it queues anything, and `loadStaged` asks again before it shows a stored match, so a flag that is removed hides the suggestions within a minute. Pages already placed stay where they are. The flag has no `scope`: nothing below the web app asks about it.

There is no setting for directors yet. The flag alone enables it while it is tried in one org. Before a paying org gets it, it needs a setting that shows what it costs.

### Pages shown to a development agent

The same licence reason reaches development. A coding agent that opens an image sends it to its model vendor, so an agent never sees a real page as scanned. It looks at a **masked copy**: the scan with every staff under a grey block, and the title, part name, credits, footer, the labels beside the staves and the margin text as they are. Development tooling only; nothing in the product calls it.

**The mask** (`packages/core/src/mask/`, `maskSheetImage`, exported as `@notegruva/core/mask`). It is not `detectMusicRegions`: that one tells OCR where the music is and must not swallow header text, so it reads an upright page and returns full-width bands. The mask leans the other way, to covering too much, and has to find every staff on a page that lies on its side, is tilted or is faint.

- **Ink** is a pixel clearly darker than the paper around it, per tile, so a grey scan does not hide faint lines.
- **A line** is a long, thin, nearly unbroken run of ink, read along rows tilted up to 45° either way, and again on the transposed raster, so a line in any direction is found.
- **A staff** is three or more lines stacked about one staff space apart, at least eight spaces long, with lines that are thin next to the space between them (small print stacked close is not). Whatever lies between two pieces of staff on the same row is staff too. A stack of eight or more lines that are all the same distance apart is a ruled table: its rules are covered as lines and its text stays.
- **The cover** of a staff runs from its first to its last line plus three staff spaces, and further where ink connected to the staff reaches (a stem and its note high above), in coarse steps so the edge does not trace the notes. A long lone line with many stem-sized strokes through it is a one-line percussion staff and is covered the same way.
- The search runs three times: with settings that only real lines pass, with eager settings for faint and broken lines (staves only, since small print can pass as a line there), and with the rows smoothed first, for the hairlines of a full score printed small.

**It fails closed**, with two checks on its own result. First the eager search again on the covered page: what it finds is covered too, and a page that still shows a staff after three rounds is given up. Then `detectMusicRegions`, which works in another way (ink per row) and so does not share the mask's blind spots: a band it still calls music is covered edge to edge, plus 3% of the page on each side. Colour photos are left out of that check, as the extract stage leaves them out, or every cover would lose its picture. Lines covered on their own (a box frame, an underline) are blanked for the checks only when they are surely no staff line; the rest stay in, since a missed staff whose lines were blanked would pass every check with its notes in view. If music is still found, or the image cannot be read, the result holds **no pixel of the scan**: it is a drawing of the page's OCR lines where they sit (`kind: "text-only"`).

**Known limits.** A stub of staff shorter than 5% of the page's short side at the very edge is not read as a line. A ruled table can be covered, and on a cover the photo band often is. The second check does not see every staff (a staff whose rows are full of notes reads as one slab to it, and it misses hairlines), so it is a second net, not a proof. Measured on 2026-11-20 on the 52 fixture pages as the pipeline cleans them, and on 30 of them as scanned (sideways, upside down, tilted): all covered, none needing the text-only drawing. `.claude/skills/diagnose/mask-check.mts` repeats the measurement.

**The mark and the gate.** A masked copy carries the text `notegruva:image-ok:` (a PNG text chunk, `stampPng`). `.claude/hooks/sheet-image-gate.sh`, a Claude Code PreToolUse hook, lets an agent Read an image or PDF only when the file holds that mark or sits in a folder of app assets, and refuses a browser tool that opens a stored page image directly. The screenshot tools write the mark on what they shoot (`.claude/hooks/mark-image.mjs`): Storybook draws fake sheets. The gate stops mistakes, not intent: a mark can be written by hand, and a browser screenshot of the running app with pages in view passes no gate. Those two stay rules for the agent (the diagnose, preview-ui and dev-env skills).

**The tools.** `.claude/skills/diagnose/mask-page.mts` writes the masked copy of a local image or a blob URL (fetched into memory, never written unmasked). `contact-sheet.mts` masks every page before it puts them on a sheet.

### The data processing agreement

Each org is the controller of its members' personal data, and Notegruva is the processor. The agreement between them (databehandleravtale, GDPR article 28) lives in code: `lib/agreement.ts`. It holds the Norwegian text, based on the Datatilsynet template, its `AGREEMENT_VERSION`, and `SUB_PROCESSORS`, the vendors that can see org data, with location and transfer basis. The text lists the sub-processors from that array, so the agreement and the public list cannot drift apart. `agreementHash()` is the SHA-256 of the text, stored with an acceptance as proof of what was agreed.

Any change to the text is a new version, and admins accept it again. The AI vendors are not sub-processors here: AI is agreed with each org outside the agreement (see *AI is opt-in per organization*).

Version 0 still has placeholders (the processor's name and address, Sentry's region). Section 13 says the org's data is deleted within 3 months after the agreement ends; *Deleting an organization* is how. `agreementHasPlaceholders()` reports them, and the accept page must not go live while it is true. Acceptance in the app and the 30-day read-only limit are not built yet.

### Deleting an organization

`pnpm ops delete-org --org <id>` lists everything the org has and deletes nothing; with `--execute` it deletes it (UC-11). It is an operator command (*Operator commands*), run from a laptop with the production `.env.local`.

What belongs to the org is worked out in one place, `lib/org-data.ts`, so a new org-scoped table has one list to join (`ORG_ROW_SETS`; a test fails when a table in the schema is missing from it): rows by `org_id`, rows through the org's note sets and pages (`files`, `stage_runs`, `stage_timings`, `omr_jobs`) and through its batches (`ingest_batch_documents`). Blobs are the per-page categories of the org's file ids, `source` of its source ids, and `email-hold` of the held files on its delivery rows. The script lists the bucket and keeps the keys whose id is one of those, so the bytes it prints are what S3 holds.

The order is S3, then the database in one transaction, then WorkOS (the Vault object `<portal>-login-<orgId>` of each portal, each member's user when that user has no other membership, then the organization, which takes its memberships with it). Rows go only after every blob is gone, so a run that stops halfway is started again with the same flags and finds the rest. `--execute` is refused while a batch of the org is not `grouped` or a sync is `queued` or `running`.

Not covered: blobs no row points to (counted as "unknown org" by the storage count), `external-debug` bundles (no org, swept after 30 days), and copies at vendors (backups, logs), which expire on their own schedule.

### Fork exception for Notestudio on staging

Only the fork's Fly app `notegruva-elrond1999` with `NOTESTUDIO_ENABLED=true`
can submit page images to OpenAI. This requires the organization's AI flag,
an explicit order and confirmation of the estimate. The worker rechecks
access before sending and uses `store: false`. This disables response storage,
without promising zero vendor retention. Homr stays local. The automatic OCR
registry has no vendor provider. This exception is specific to the staging fork.
