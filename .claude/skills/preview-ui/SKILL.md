---
name: preview-ui
description: See apps/web UI states for real: run Storybook and screenshot stories headlessly (with clicks, shift-clicks and keys driven first, so interactive behaviour is proven, not assumed), diff every story before and after a shared change, or screenshot a rendered HTML file (an outbound email, offline.html). Use to validate any visual change, especially transient states (upload/processing/error) that are hard to reach in the running app.
---

# Preview UI

The web app's visual states are validated in **Storybook** (`apps/web/.storybook/`,
the `@storybook/nextjs-vite` framework), not by reading JSX. A change to a component's
look isn't done until a story renders it and you have looked at the screenshot.
(Until 2026-11-11 this was Ladle; story ids and the tools below carried over.)

## Screenshots an agent may open

Sheet music is licensed: the staves and notes of a real page must never reach an
AI model (owner rule, 2026-11-20). A PreToolUse hook
(`.claude/hooks/sheet-image-gate.sh`) therefore refuses to Read an image that does
not carry a "safe to show" mark. The tools in this skill, the brand skill's
`shot-html.mjs` and the marketing `shot.mjs` write that mark on what they shoot,
because none of them shows a real page: Storybook draws fake sheets (see *Page
images in stories*). So:

- Shoot UI states in Storybook, not in the running app with real pages in view.
  A browser screenshot of a real note set, the staging area or the lightbox shows
  licensed pages, and no hook can stop that one: do not take it. Read that page as
  text instead (`read_page`, `get_page_text`).
- A new screenshot tool marks its output: `markNotSheet(file, "<what it shows>")`
  from `.claude/hooks/mark-image.mjs`. An image from elsewhere that shows no sheet
  music: `node .claude/hooks/mark-image.mjs --not-sheet "<what>" <file>`.
- Never put a real page in a story, an HTML mock-up or a design option. To look at
  a real page, use the diagnose skill's `mask-page.mts`.

## Not a story? Screenshot the HTML file

Outbound emails and other standalone HTML (`offline.html`, a mail preview) are
not stories. Render them to a file, then shoot the file with the brand
skill's tool, which resolves Playwright from `apps/web` and works from any cwd:

```
cd apps/web && npx tsx scripts/preview-batch-email.mts ../../tmp/mail-preview/batch.html && cd ../..
node .claude/skills/brand/shot-html.mjs tmp/mail-preview/batch.html tmp/mail-preview/batch.png
```

Then Read the PNG. Do not write an ad hoc Playwright script for this, and do
not try the in-app browser pane: it opens `file://` pages as static snapshots
that its screenshot and page tools refuse to act on (seen 2026-10-25).

The same tool checks **design options before any code**: write the options as one
static HTML file (phone frames with CSS `zoom`, Inter Tight from Google Fonts, Tabler
icons from `cdn.jsdelivr.net/npm/@tabler/icons-webfont@3.19.0/dist/tabler-icons.min.css`),
make one copy per state (swap a class on the root), shoot each, and Read the PNGs
before showing them to the user. That caught a state the mockup got wrong (2026-11-09,
the review buttons on a phone).

## Page images in stories

Storybook answers `/api/files/<id>/image` with a fake sheet (staff lines plus the
file id) through the Vite plugin in `apps/web/.storybook/main.ts`. So a story
can pass a real-looking `PageEntry` with `cleanStatus: "done"` to
`PageThumbnail` and see a page, not a broken image. No `localPreviewUrl`
needed (a cleaned page ignores it anyway). Pattern: `voice-table.stories.tsx`.
After editing `apps/web/.storybook/main.ts` (stories glob, the Vite plugin),
restart Storybook.

## The lightbox has no story in the app's Storybook

`lightbox.tsx` imports server actions, so the app's Storybook cannot load it. To
check something in it, use the lightbox harness (*The one hard constraint*, below),
which swaps the actions for a stub. The fake image route draws any variant,
so read `img` `src` to tell which one a page asked for. Storybook is a dev build:
`process.env.NODE_ENV !== "production"` branches show the dev side. (2026-11-05,
"Vis original".)

The fake sheets are SVGs, which have no fixed pixel size, so they hide any bug about
the size an image is drawn at (srcset, `sizes`, the preview before the full image).
For those, start the harness with `FAKE_SCAN=1 FAKE_SCAN_DELAY_MS=600`: real-size
raster scans, answered late like a new page on a slow network. Sample the `img`'s
box every animation frame across a page turn or a version switch; a sideways page
(`lightbox--set-with-landscape-page`) is the shape that showed the page shrinking when
its full image arrived (2026-12-17). `lightbox/image-size-check.mjs [story] [key] [width] [height]`
(from `apps/web`, harness up with `FAKE_SCAN=1`) prints ok/FAIL for that.

## Run it

In the Claude desktop app, `.claude/launch.json` starts both by name for the user to click through: `preview_start` with `storybook` (61123) or `lightbox-harness` (61178). Use that when the user wants to try a story themselves; for your own shots the commands below are fine.

`pnpm story` works from the repo root; `shot.mjs` must run from `apps/web` (that's
where `storybook` and `playwright` are installed).

```bash
pnpm story                       # from the repo root: http://localhost:61000
                                 # (6006, Storybook's default, is left to other
                                 #  projects; if 61000 is taken, read the URL it prints)

# or headless screenshots (starts + stops its own server), from apps/web:
cd apps/web
node ../../.claude/skills/preview-ui/shot.mjs --serve --stories <story-id> [<id>...]
```

`GET /index.json` on the running server lists every story id (the keys of
`entries`): handy for picking arguments for `shot.mjs` without opening the browser.
`shot.mjs` reads it first and stops with the list of ids it does not know, so a typo
or a stale server is reported, not shot as an error page.
`--stories` takes every argument after it as an id, so put `--out <dir>` before
`--stories` (after it, the dir is read as an unknown story id). Without `--out`,
shots land in `apps/web/.storybook-shots/`.
A story id comes from the file's `export default { title }`, not its path: `title:
"External Ingest Status Row"` and `export const DoneNotApproved` give
`external-ingest-status-row--done-not-approved` (a path-based guess failed, 2026-12-02).

To shoot many times in a row, start Storybook once in the background and attach to it
(a cold start takes about 6 seconds):

```bash
lsof -ti :61123                  # must print nothing: the port is free
./node_modules/.bin/storybook dev --port 61123 --exact-port --ci --no-open &
until curl -sf localhost:61123/index.json >/dev/null; do sleep 1; done
node ../../.claude/skills/preview-ui/shot.mjs --port 61123 --stories <id> ...
lsof -ti :61123 | xargs -r kill
```

**Kill by port only a server you started.** Other worktrees and other projects run
dev servers too: on 2026-11-11 a cleanup `lsof -ti :6006 | xargs kill` stopped another
project's Storybook that was already on that port. Check the port is free before you
start, as above, and kill only that port afterwards.

Extra flags for `pnpm story` go straight after it: `pnpm story --no-open`. With a
`--` in between (`pnpm story -- --no-open`) pnpm passes the `--` on and Storybook
fails with `too many arguments for 'dev'`.

**Shots are Retina by default (2 pixels per CSS pixel).** For rings, thin borders and
small round shapes, also shoot with `--scale 1`: the owner uses an ordinary screen
too, and a ring with a gap around a small chip looked fine at 2 but jagged at 1
(2026-12-11). Draw such a ring with `outline` and `outline-offset: 3px`, not with two
stacked shadows: the outer shadow shows through as a faint line on the chip's edge
(`.filter-chip` in `globals.css`). To compare the pixels, put the shots in an HTML
file with `image-rendering: pixelated`, enlarged, and shoot it with `shot-html.mjs`.

`--serve` refuses to start when something already answers on the port (kill it, or
drop `--serve` and attach). A running Storybook picks up a **new** `*.stories.tsx`
file by itself, about 2 seconds after it is written (seen 2026-11-11), and edits
hot-reload.

**`504 (Outdated Optimize Dep)` and `Failed to fetch dynamically imported module`**
in the PROBLEMS list on the first shot after a story imports a package no story used
before (seen 2026-11-11 with `next/link`): Vite found a new dependency and rebuilt its
cache while the page loaded. Run the same command again before debugging.

**`<story> threw: ... packages/parser/dist/index.js does not provide an export named ...`**
(any `packages/*/dist`): the worktree's package builds are older than the source. Run
`pnpm -r --filter "./packages/*" build` from the repo root and shoot again. `tsc` in
`apps/web` shows the same cause as `has no exported member` (seen 2026-11-12).

**A menu or dialog opened by `--act` needs `--still`.** Without it the shot lands mid fade-in and the items look greyed out, like disabled ones (seen 2026-12-01, a Radix `DropdownMenu` on the upload button).

**Give `--act` once, with all the steps after it.** A second `--act` used to be dropped without a word, so a step had not run while the shot looked fine (seen 2026-11-24, the *Kostnad* tab); `shot.mjs` now refuses it.

**A failed `--act` step** (a selector that matches nothing, 5 s timeout) is listed under PROBLEMS and the story is still shot, so check PROBLEMS before trusting the PNG. Until 2026-11-20 it threw and left a `--serve` Storybook running on the port.

**Story ids come from the story's `title`, not the file name**: `staging-area-view.stories.tsx` is `staging-area--two-sections`. When unsure, `curl -s localhost:61123/index.json` lists them. To tick a page in a `useMultiSelect` grid, click `[role=option] >> nth=0 >> button[role=checkbox]` (Radix `.rt-Checkbox` does not match). For a short button label use `click:button:text-is("Vis")`: `click:text=Vis` timed out on 2026-11-20 with a visible **Vis** button in `staging-area--ignored-and-rescan`.

**Put every flag before `--stories`**: it swallows everything after it as story ids (`--stories x --width 1100` screenshots a story named `1100`).

`shot.mjs` flags: `--serve` (spawn Storybook itself), `--base <url>` / `--port <n>` (attach
to an already-running server, default `http://localhost:61123`), `--out <dir>` (default
`./.storybook-shots`), `--width` / `--height`, `--all` and `--still` (next section), `--dark` (the Theme toolbar's dark
appearance plus a dark `prefers-color-scheme`), `--device "<Playwright device>"`, `--browser webkit` (Safari's engine). It prints each PNG path, then any
page or console errors, and a story that throws as `<id> threw: <message>`: reported, not silently blank. Read the
PNGs to actually look at them.

The PNG is named after the story id only, so a `--dark` or `--device` run into the same
`--out` overwrites the light desktop shot of that story (seen 2026-11-09). Give each
variant its own folder: `--out <dir>/dark`, `--out <dir>/mobile`.

## Did my change alter other stories? (whole-library diff)

A change to shared CSS (`globals.css`), the decorator in `.storybook/preview.tsx`, a
shared component or a dependency can change stories you did not think of. Shoot every
story before and after, then let `shot-diff.mjs` list the ones that changed:

```bash
cd apps/web                                  # commit your change first
node ../../.claude/skills/preview-ui/shot.mjs --serve --still --all --out ../../tmp/shots/after
git show origin/main:apps/web/src/app/globals.css > src/app/globals.css   # base version, per changed file
node ../../.claude/skills/preview-ui/shot.mjs --serve --still --all --out ../../tmp/shots/before
git checkout -- src/app/globals.css          # your committed change back
node ../../.claude/skills/preview-ui/shot-diff.mjs ../../tmp/shots/before ../../tmp/shots/after
```

`--all` shoots every story in `index.json` (about 200, about 3 minutes). `--still`
finishes CSS animations and transitions before each shot (infinite ones go back to
their first frame). Without it the animated stories (`paper-stack-animation--*`,
`page-thumbnail--queued`, spinners) differ between any two runs by up to 3,000 px.
`shot-diff.mjs` lists every story with at least `--min-px` changed pixels (default 1),
biggest first, plus size changes and stories in only one folder, and exits 1 when it
lists anything. Then Read the listed PNG pairs. Pass the same `--width`/`--height`/
`--dark` to both runs.

Proven 2026-11-11: two `--still --all` runs with no change gave 199 of 199 the same;
`.rt-Heading` weight 500 → 800 in `globals.css` listed 47 stories, the smallest a
header tab at 269 px. So a one-word restyle shows up; don't raise `--min-px` to hide
noise, use `--still`. A JS-driven animation (`requestAnimationFrame`, a story with its
own timer) is not frozen by `--still`; if one keeps showing up, shoot it with
`--act 'wait:<ms>'` or leave it out.

## Interactive behaviour: drive the story, then shoot it

`--act <step> [<step>...]` runs interactions in each story before its screenshot:
`click:<selector>`, `shiftclick:<selector>`, `type:<text>`, `key:<Key>`, `wait:<ms>`,
`tap:<selector>` and `tapat:<x>,<y>` (need a touch `--device`), and
`watch:<ms>:<selector>` (prints every different text the element shows, so a rotation
or a timer is proven running or held), with Playwright selectors (css, `text=`, `>> nth=N`). Put it before `--stories`.
`key:Control+a` does not select a field's text on macOS (it moves the caret, so a
following `type:` appends; seen 2026-11-03). Use `key:Meta+a`, or give the field
select-on-focus as the voice-name field does.
A step that opens `window.confirm` (or alert, prompt) prints its text, then the tool
answers it: `--dialogs accept` or `--dialogs dismiss` (the default). `--console` prints
the story's `console.log` lines, so a story whose callback logs its argument shows what
the click sent. Before 2026-12-14 a confirm was dismissed without a word, so a shot
could not tell a click that asked from one that did nothing:

```bash
node ../../.claude/skills/preview-ui/shot.mjs --port 61123 --dialogs accept --console \
  --act 'click:button:text-is("Last opp til Styreportalen")' 'wait:300' \
  --stories upload-button--nothing-approved
# confirm (accept): Ingen sider er godkjent ennå. ...
# console.log: start all
```

This is how a click rule (range selection, a toggle, a keyboard shortcut) gets proven
from the user's side instead of by reading the handler. Shift-click range selection on
the home page's cards was validated this way (2026-10-26):

```bash
cd apps/web
node ../../.claude/skills/preview-ui/shot.mjs --port 61123 --out ../../tmp/shots --width 1100 --height 900 \
  --act 'click:[aria-label="Velg notesett"] >> nth=0' 'shiftclick:[aria-label="Velg notesett"] >> nth=3' \
  --stories note-set-card--selection-range
```

To act on one row of a list (the ✎ of a named voice in `voice-table--all-voices`),
go from the row's text to its sibling button: `click:text=Mallet Percussion >> xpath=.. >> button`.
The voice rename's "similar voice" panel was proven this way (2026-11-03): the story's
`onSave` calls the real `findSameSetVoices` / `suggestLibraryNames` against a fake
library, so typing "Percussion I" on the mallet row, or "Trumpet 1" on the trumpet
row, shows the real merge and library offers:

```bash
node ../../.claude/skills/preview-ui/shot.mjs --serve --out ../../tmp/shots --width 1100 --height 1300 \
  --act 'click:text=Mallet Percussion >> xpath=.. >> button' 'type:Percussion I' 'click:text=Lagre' 'wait:400' \
  --stories voice-table--all-voices
```

The story has to hold real state for this to mean anything. Pattern used by
`note-set-card--selection-range`: the rule lives in a pure module with no server
imports (`app/_components/multi-select-model.ts`, `toggleSelection`), the provider
(`set-selection.tsx`, which imports server actions and so cannot be storied) calls it,
and the story keeps its own `useState` + anchor ref and calls the same function. The
story then exercises the real rule, not a copy of it.

`useMultiSelect` grids (`page-thumbnail--selecting`, `staging-area--two-sections`)
call the real hook, and `page-thumbnail--selecting` prints the ticked and opened ids
under the grid, so one screenshot proves a whole key sequence (2026-10-30):

```bash
node ../../.claude/skills/preview-ui/shot.mjs --port 61123 --out ../../tmp/shots --width 900 --height 1400 \
  --act 'click:[role=option] >> nth=1 >> button[role=checkbox]' 'shiftclick:[role=option] >> nth=4' \
  'key:ArrowDown' 'key:Shift+ArrowRight' 'key:Control+a' 'key:Escape' \
  --stories page-thumbnail--selecting
```

To assert where the focus lands instead of reading it off a screenshot, run
`node ../../.claude/skills/preview-ui/grid-keys-check.mjs` (same Storybook, port 61123):
it walks `page-thumbnail--selecting` with the arrows and with W A S D and compares the
two, then checks Shift with a move key and Ctrl+A. Add a line there when a grid key
changes.

`key:` takes Playwright chords (`Shift+ArrowRight`, `Control+a`). An `--act` list that
fails on one story (no `[role=option]` in an empty state) aborts the whole run, so
shoot empty states in a separate call. Gotcha found this way: a `preventDefault` on
mouse-down (used to stop shift-click selecting text) also stops the click from moving
focus, so the arrow keys did nothing until the hook focused the item itself.

**Story ids** are kebab-cased `title--export`, e.g. `Status Line` + `export const
ProcessingVoices` → `status-line--processing-voices`. A `/` in a title makes a sidebar folder and folds
into the id: `Settings / Styreportalen login` → `settings-styreportalen-login--saved`.
`iframe.html?id=<id>&viewMode=story` (what `shot.mjs` opens) is the story without
Storybook's sidebar and toolbar, so the screenshot is only the component.

**Leaving a page during a long task** (`useLeaveGuard`, `useWakeLock`): `shot.mjs` cannot press the browser's back button or answer a confirm, so `leave-guard-check.mjs` drives the `leave-guard--guarded` story with Playwright instead (back, link, stay, leave, wake lock taken and released; the Wake Lock API is faked and counted in the Node process, since leaving loads another document). With Storybook running on 61123: `cd apps/web && node ../../.claude/skills/preview-ui/leave-guard-check.mjs`. Storybook only mocks Next's router, so this does not prove how Next's router reacts to the guard's extra history entry; that part rests on reading `next/dist/client/components/app-router.js` (`onPopState` restores the tree of a popped entry with the same URL).

## Blind spot: the top bar

`app/layout.tsx` is a server component calling `withAuth()` /
`resolveOrgContext()`, so the header **cannot be storied as-is** — and so it has
no visual coverage at all. Not theoretical: a settings link shipped as plain
grey `Text` in a row of buttons, read as decoration, and the page was reported
unreachable ("I don't find a way to enter settings") though the link was right
there.

Partial cover: `header-stats-view.stories.tsx` and `activity-pill-view.stories.tsx`
render hand-made copies of the bar (`header-stats--full-bar`, and
`activity-pill--busy-open` for the pill with its popover) with the real `.top-bar` CSS. A
Radix `Tooltip` opens on keyboard focus, so `--act 'key:Tab' 'wait:800'` shoots
it open when its trigger is the first focusable element (`shot.mjs` has no hover). For a
trigger further in, repeat `'key:Tab'` once per focusable element before it; a `Text`
trigger needs `tabIndex={0}` to be reachable at all (voice-filter-bar.tsx, 2026-11-12). To judge
how a new header item sits among the others, add it to that `TopBar` copy
rather than writing a second one. It is a copy, so it drifts from `layout.tsx`.
The brand in every copy is the real `TopBarBrand`. Storybook pads the story 32 px on each
side, so a full-width bar is 64 px narrower than on the phone: shoot at 454 for a true
390 px bar (2026-11-25, a bar looked too wide at 320 that fits). Below 640 px of
viewport the phone CSS still applies.

The app loads its fonts with `next/font` in `app/layout.tsx`, which no story
renders, so `.storybook/preview-head.html` loads Inter Tight and Fraunces from
Google Fonts and sets `--font-sans` / `--font-serif` on `:root`. Before that
(until 2026-11-02) every story showed a serif fallback and a design was judged
"not pretty" on the wrong type. The shots need network for the fonts; offline
they fall back again.

`/innstillinger` is the same shape, and its delivery-log result cell shipped
twice without anyone looking at it. It is now extracted as
`innstillinger/_components/delivery-result.tsx` with a story per state,
including the ones effectively unreachable live — a rejection whose attachments
are still held, and one whose sender was since approved.
`delivery-result--in-context` renders them together in the real table, because
the question that mattered (does a settled row still read as a to-do beside a
live one?) only shows up side by side. Follow that pattern for the rest of the
page: presentational leaf, interactive controls passed in as a slot.

Reading JSX does not catch that class of bug. *Is this identifiable as
clickable, next to its neighbours?* is a question only a picture answers. For
any change to header/nav chrome: extract the presentational half into a leaf
component and story it (the pattern used elsewhere here), or look at the real
running app before calling it done — and prefer reusing an existing control
(`OrgSwitcher`'s soft `Button`) over inventing a quieter one.

## Writing stories

- One `<component>.stories.tsx` beside the component. `export default { title } satisfies Meta`, one named export per state, typed `StoryFn` (both types from `@storybook/nextjs-vite`). Every named export is a story, so keep helpers unexported.
- Use `.args` + `argTypes` range controls for the numeric states (progress counts, step index) so a reviewer can scrub the whole range in the browser.
- Cover the awkward states, not just the happy one: zero/empty denominators, the just-started tick, the last step.
- A menu's open state can be a story of its own: give the view a `defaultOpen` prop passed to `DropdownMenu.Root`, and wrap the story in a `minHeight` box so the portal'd menu is inside the shot (`user-menu-view.stories.tsx`, 2026-12-13). A submenu still needs `--act 'click:text=<trigger>'`.
- A component that takes server actions as props (`onSignOut={signOutAction}` from a server wrapper) stays storyable: the story passes `async () => {}`. Keep the `"use server"` import in the server wrapper, not in the view.
- `.storybook/preview.tsx` wraps every story in the app's `<Theme accentColor="bronze" grayColor="sand" …>` inside `.page-shell`, so colors and the page background match production. Its Theme toolbar button switches light and dark. Note the app `Theme` uses **bronze** as accent while some progress UI is explicitly `orange`; check both read well together.

## The one hard constraint

Storybook is a **browser** (Vite) bundle. A story may only import components whose import
graph is client-safe. `MetadataHeader` → `../actions` (`"use server"`) → `@/db` pulls
drizzle/postgres into the browser, so `NoteSetPanel` itself is not story-able.
(`next/navigation`, `next/link` and `@/` path aliases are fine: the Next.js framework
mocks the app router, see the end of this file.)
The page viewer (`app/_components/lightbox.tsx`) is in the same state: it imports
`@/app/notesett/[id]/actions`, so it has no story in the app's Storybook. Its
title is the leaf `LightboxTitle` (`voice-name-editor.tsx`, story
`voice-name-editor--lightbox-title-on-frame`, with the ✎ and the real name check; where
it stands above the page is only in the harness below); the voice carousel still has none. To preview another part, split it into a leaf first.

**The top of a note set's page** (action bar, status line, cover and title) has
stories in the same harness, `set-page--ready-with-warning` and `set-page--approved`
(`lightbox/set-page.stories.tsx`): its parts import `../actions`, which the harness
also stubs. Shoot with `--device "iPhone 13"` for the phone layout (title first,
pinned action bar) and `--width 1100` for desktop. The story copies the action bar
markup from `note-set-detail.tsx`; change both together (2026-11-19).

**To drive the whole real `Lightbox`** (keys, buttons, the strip) without a database, use
the harness in `.claude/skills/preview-ui/lightbox/`: its Storybook config
(`lightbox/storybook/main.ts`) is the app's with the server actions swapped for
`actions-stub.ts`, and its stories give the lightbox a list shaped like the all-files
gallery and print the focused page id top left. It runs as its own Storybook, kept out
of the app's story glob because nothing else can load the lightbox. From `apps/web`:

```bash
./node_modules/.bin/storybook dev -c ../../.claude/skills/preview-ui/lightbox/storybook --port 61178 --exact-port --ci --no-open &
until curl -sf localhost:61178/index.json >/dev/null; do sleep 1; done
node ../../.claude/skills/preview-ui/shot.mjs --port 61178 --out ../../tmp/shots --width 1400 --height 800 --act 'wait:1500' 'key:ArrowLeft' 'wait:500' --stories lightbox--gallery-on-second-scan
lsof -ti :61178 | xargs -r kill
```

**The lightbox's "Flere handlinger" menu** is checked here too, so never say a change to
it "needs a real note set". Start the harness (`preview_start` with `lightbox-harness`
in the desktop app), open `iframe.html?id=lightbox--set-on-page-with-versions&viewMode=story`,
click "Flere handlinger", then "Kjør på nytt" for its submenu, and read the `menuitem`
names (2026-12-15: "Analyse" and "OCR + Analyse", after "Kjør AI OCR" was removed). The
`Set…` stories pass a `noteSetId`, which the "Kjør på nytt" entry needs. A server action
removed from `app/notesett/[id]/actions.ts` must leave `lightbox/actions-stub.ts` too:
nothing type-checks the stub, so a stale export stays unseen.

**Check scripts** for the harness, run from `apps/web` while it is up; each prints
`ok` / `FAIL` lines and exits 1 on a failure: `lightbox/keys-check.mjs` (the keys:
W A S D like the arrows, N for a new scan, no move after a verdict, the "Alle sider er
vurdert" pill), `lightbox/version-pick-check.mjs` (choosing a page's version: saved at
once, taken back, a failed save; the stub fails when `window.__failSwaps` is set and
answers after `window.__swapAnswerMs`), `lightbox/voice-list-check.mjs` (the voice list beside the page),
`lightbox/save-queue-check.mjs` (the save queue with a slow, silent or refusing
"server", `window.__stubServer`: story `save-queue--two-sets`; a new `.stories.tsx` file
needs a restart of the harness), `lightbox/whole-set-check.mjs` (the real set page while the set
is analyzed again and for the first time, stories `whole-set--analyzed` and
`whole-set--first-time`; `window.__set` plays the server: change it, then fire a poll),
`lightbox/move-check.mjs` (a page moved to another set or to the unsorted pages from the
lightbox, which stays open on the next page), `lightbox/text-gather-check.mjs` (tapping a line of text to gather pages, stories
`text-gather--on-set` and `text-gather--in-staging`; a fake scan whose id is
"Title--Part--Edge" prints those three texts) and
`lightbox/gesture-check.mjs` (touch). Two things to know before writing a check against
the set stories (both cost a failed run on 2026-11-13): the strip is in `orderSetPages`
order, not the order `setScans` lists the scans in, so it goes cover, overview, horn,
trombone, loose and then trumpet (`trumpet-new`, with `trumpet-old` as its older
version) as the last page; and `#focused` names the host's page, which does not change
when ↑ ↓ or W S step to another version of it, so read "Duplikat av" in the title to see
which version is on screen.

Stories: `lightbox--gallery`, `lightbox--gallery-on-second-scan`, and `lightbox--set-from-loose-page`, `lightbox--set-on-page-with-versions`, which walk a whole set and play a saved verdict back the way the server answers it (the stub `setPageVerdict` fires `stub-verdict`). `lightbox--set-on-older-version-of-approved-page` and `lightbox--set-on-older-version-both-approved` open an older version of a page whose version in use is approved (the second one is old data with two approvals), for the one-approved-version rule: `--act 'wait:1500' 'key:Enter' 'wait:1500'` and read "approved:" in the top left line, which lists what the stubbed server holds (2026-11-10). The story's `answer` copies the server's rule by hand, so change it when `lib/page-review.ts` changes. `lightbox--set-on-named-voice` and `lightbox--set-on-named-voice-with-detail` give the voices real headings (the second has an instrument list as a second title line) and the ✎; `--act 'wait:1500' 'click:[aria-label="Endre stemmenavn"]' 'wait:300'` opens the name field. `lightbox--set-with-landscape-page` adds a page on its side after an upright one (the fake image route draws any file id with "landscape" in it on its side, so a story gets another page shape by naming a scan that way). `cd apps/web && node ../../.claude/skills/preview-ui/lightbox/title-edge-check.mjs` (harness on 61178) prints ok/FAIL for where the voice's name stands: at the drawn page's left edge (within 1 px) and right above it, the verdict pill at the frame's top right corner on the name's first line and at the same spot on every page, at 1024, 1400 and 1700 wide, on an upright page and one on its side, across a page turn, with the voice list open, after a verdict (which must not move the page), with the name field open and with a name longer than its row (`lightbox--set-on-long-named-voice`: cut, on one line, the page as large as under a short name); on a phone the name is top left in the header. It also checks the arrowhead that points at the name a page prints (`data-printed-name-mark`): level with the name, in the margin on the name's side, just inside the page's edge on a phone with no margin, and absent on a page that prints no part name. For that the harness's scans carry a stored OCR result (`printed()` in the stories: one line where the fake sheet prints its id), and a scan id with "nameright" prints its name top right. It finds the title by `data-lightbox-title` and the pill as the `role="status"` without `aria-live` (the toast has it). Run it after changing the title row, the frame around the page, `PageImage`, `page-edge-model.ts` or `lib/printed-name.ts` (2026-11-13: a screenshot with one page shape looked right; only this check covered a page on its side and the turn between two shapes, and it caught the page shrinking to nothing at 1024 wide when the title row was as wide as the page). The fake sheets prove where a mark lands, not that the right line is found on a real scan: that needs real OCR results, exported with the diagnose skill's `prod-sql.sh` once the user has said production may be read (the call was refused on 2026-11-13, when they had not). `lightbox--set-pick-voice-for-loose-page`, `lightbox--set-pick-voice-list-open` and `lightbox--set-move-page-to-another-voice` pass `voicePicker` with the real voice list (`voice-picker-panel.tsx`) and keep a pick in the story. Shoot the open list with `--act 'wait:1500' 'click:text=Velg stemme' 'wait:700'` at 1400 wide, `--device "iPhone 13"` (the sheet) and `--device "iPhone 13 landscape"`. `cd apps/web && node ../../.claude/skills/preview-ui/lightbox/voice-list-check.mjs` (harness on 61178) prints ok/FAIL for its 25 rules: the page stays in full view beside the list, Escape and back close the list and not the lightbox, Enter on a voice picks it without approving the page, the menu hands the focus to the search, no verdict key works while the list is open (it counts the stub's `stub-verdict` events) and W A S D do not turn the page then, the list follows to the next page, and on a phone the list is a sheet with the top of the page above it, rows a finger high and no focus on the search. Run it, and `gesture-check.mjs`, with nothing else heavy running: on 2026-11-12 `gesture-check.mjs` failed two timing rules ("a short flick turns the page") while a subagent and a second Storybook were busy, and passed three times in a row right after. "+ Ny stemme" in those stories opens the real `NewVoiceDialog` over the lightbox: on 2026-11-12 a dialog opened from the lightbox showed nothing at all, because the lightbox had a z-index and the dialog landed behind it. `lightbox--set-move-hidden-version-to-voice` opens a hidden version with the voice list wired: the menu says "Flytt denne versjonen til en stemme…" and a pick moves only that version (`--device "iPhone 13" --act 'wait:1500' 'click:[aria-label="Flere handlinger"]' 'wait:500' 'click:text=Flytt denne versjonen' 'wait:800' 'click:text=Piccolo' 'wait:1500'`, then "used:" top left lists `trumpet-old` as a page). `lightbox--set-move-cover-to-another-set` opens the cover ("Forside") with `onMovePage` wired as the set's page does it: `--act 'wait:1500' 'click:text=Flere handlinger' 'wait:400' 'click:text=Flytt til annet notesett' 'wait:700'` shows the real `NoteSetPicker`, and `'click:text=Goddess of Fire' 'wait:700'` after that takes the cover out of the set (the line top left says "moved cover to goddess"); `'click:text=Flytt til usorterte'` instead of the picker steps says "moved cover to usorterte". `lightbox--staging-with-ticks` is the real staging area with the real lightbox: `--act 'wait:1500' 'click:[role=option] >> nth=1' 'wait:1500' 'key: ' 'key:ArrowRight' 'key: '` ticks two pages in the lightbox, then `'click:button:has-text("Legg i notesett") >> nth=-1' 'type:home' 'key:Enter'` places them from the picker over the lightbox (top left says "placed: … -> ha", and the lightbox goes on to the next page). Use `>> nth=-1` for a lightbox button whose text the page behind also has: the first match is the covered one. The harness's stories are outside the app's type check, so a field added to a type they fill (`PickerVoice.other`, found 2026-12-11) breaks them without a word: run the check scripts after changing such a type. Add a story for a new case
(a host's list, a verdict state). A blank page after the lightbox or `image-editor.tsx` starts
importing a new action means `actions-stub.ts` needs that name too (a missing export shows as `SyntaxError: ... does not provide an export named ...` in the shot's output). `next/navigation` needs no stub: Storybook's mock re-exports all of it (`unstable_isUnrecognizedActionError` included) and swaps only the router hooks. To prove a regression, save `git show HEAD:…/lightbox.tsx`
as a temp file and render that in a temp story beside the new one. Actions save nothing and
the pages are the story's own, so this proves navigation and layout, not what happens after
a save or how real data looks. Those still need the real app (below).

The fix is the same every time: **keep presentational state UI in a leaf component with
no server imports** and have the container render it. `status-line.tsx` is such a leaf:
`note-set-detail.tsx` works out the processing progress and passes it in, and
`status-line.stories.tsx` renders every state. Do the same before trying to story a component
that touches server actions. The lightbox (`lightbox.tsx`) is the same case: its page-review look (verdict banner,
buttons with their keys, strip marks) lives in `page-review-controls.tsx`, and
`page-review-controls--keys` drives Enter / N / I through the real `nextVerdict` rule
with `--act 'key:Enter' 'key:n' …`; `page-review-controls--toast` shows the "Alle sider er
vurdert" pill (add `'wait:400'` to `--act`, it animates in). Keep the review rules pure in
`lib/page-verdict.ts` (`nextVerdict`, `versionVerdict`, `reviewDone`) so vitest proves
them. The one-page layout and a verdict landing on the page (the lightbox stays on it: a
verdict never moves it) can be shot with the lightbox harness below: `--act 'wait:1500' 'key:Enter' 'wait:900'`
on `lightbox--gallery` (seen 2026-11-05; run it at 1400, 1024 and 390 wide, and note the
harness labels are short, so a long voice name is not covered; the small text top left is the harness's
page id, not the app). The keys in the real lightbox (W A S D like the arrows, N for a new scan,
no move after a verdict, the pill after the last one) have a script: `lightbox/keys-check.mjs`.
Render the pill from `Lightbox`, not `PageCard`: `PageCard` is keyed per page,
so inside it the pill would restart when the reviewer turns the page. The touch bar has
`page-review-controls--touch` (every verdict plus the staging area, in a 390 px `Frame phone`)
and `--touch-sideways` (the stacked column); shoot them at `--width 450 --height 1700`. For the
bar in the real lightbox use the harness with `--device "iPhone 13"` and `"iPhone 13 landscape"`
(Touch gestures, below). How this looks with real scans and S on
an older version (duplicate) still need the real app,
and there is **no tool for that yet** (gap found 2026-11-02, hit again the same day): it needs a set with real
page images. The way to build it: `pnpm dev:db` + `DEFAULT_STORAGE_MODE=local`, a seed
script that writes a `note_sets` row in the user's real WorkOS org (the org id is the
missing piece: ask the user, or read it from the running app's session) and `files`
rows with `status = 'done'`, `page_category`, `assigned_instrument`, and `raw` /
`cleaned` / `preview` blobs in `LocalBlobStorage` (`data/blobs/development/<category>/<id>.<ext>`),
then drive `localhost:3000/notesett/<id>` from Claude in Chrome.

## Canvas code in real browsers (image edits)

`apps/web/scripts/image-edit-browser-check.mts` runs `renderImageEdit` (the browser half of "Rediger bilde") in Playwright's Chromium, Firefox and WebKit on a full A4 page and compares each image with sharp's, then runs the server's upload check on it. No app or login needed:

```bash
cd apps/web && npx tsx scripts/image-edit-browser-check.mts
```

It prints size, mean pixel difference, how far the page moved, the preview format (WebKit writes PNG, the others WebP) and the render time, and writes the images to `apps/web/tmp/image-edit-check/`. A browser that is not installed is skipped; `npx playwright install webkit firefox` adds them (WebKit is the one that stands for iOS Safari). Change `lib/image-edit-render.ts` or `lib/image-edit-geometry.ts`, run this. The editor itself, wired into the real lightbox, has its own check on the lightbox harness (below, port 61178): `cd apps/web && node ../../.claude/skills/preview-ui/lightbox/image-edit-check.mjs` opens "Rediger bilde" on `lightbox--gallery`, turns the page, saves, and checks in Chromium and WebKit that the stubbed `storeImageEdit` got a PNG of the turned size and that the page shows the drawing at once. The stub's `storeImageEdit` and `applyImageEdit` fire `stub-image-edit` with what they got. Copy the pattern (serve the transpiled module with an import map, `transformWithEsbuild` from vite) to try other canvas code.

## Touch gestures in the lightbox

Plain `shot.mjs --width` is a desktop browser in a small window: `hover: none` is false, so a short window shows the desktop layout. For touch layouts pass `--device "iPhone 13"` (also `"iPhone 13 landscape"`, `"iPad Pro 11"`, `"iPhone SE"`), which overrides width and height. Two tools prove the gestures, both against the lightbox harness's Storybook on 61178 above:

- **Chrome phone emulation**, about 40 seconds: `cd apps/web && node ../../.claude/skills/preview-ui/lightbox/gesture-check.mjs`. It sends real touch events through CDP (swipes, versions, double tap, pan, pinch, the strip, Godkjenn, back, Lukk), prints ok/FAIL per rule, and leaves `gesture-phone*.png` in `tmp/shots`. Run it after changing `page-gesture-stage.tsx`, `lightbox.tsx` or `use-back-closes.ts`.
- **Real iOS Safari**, which Chrome cannot stand in for (Safari's own pinch handling, the edge swipe back): boot a simulator, `control` `attach` and `open_url` to `http://localhost:61178/iframe.html?id=lightbox--gallery&viewMode=story`, then `touch_path` and `touch2_path`. Use an **iOS 26.2** device with Xcode 27: on the iOS 18.0 ones injected input did nothing, not even on Safari's own address bar, while screenshots worked, which looks like an app bug (seen 2026-11-06). A new device shows a Safari tip and a system banner first; close the tip. Sleep a second before a screenshot, and allow about 3 seconds after an edge swipe, since Safari shows a blank page during its back transition. The harness prints `closed` when the lightbox has closed.

**How smooth is a page turn on a tablet** (added 2026-12-13, after the owner found the iPad slow). Start the harness with `FAKE_SCAN=1 FAKE_SCAN_DELAY_MS=150` in front of the `storybook dev` command: the `cleaned` variant then is a PNG the size of a real scan (3474 × 4660, about 5 MB, fake sheet with grain), `display` is that page at 1600 px WebP, and previews stay small SVGs. Then, from `apps/web`:

- `node ../../.claude/skills/preview-ui/lightbox/swipe-perf.mjs [--cpu 4] [--swipes 6] [--film <dir>]`: Chrome on an emulated iPad Pro 11 with a slowed CPU. Per swipe: dropped frames while the finger moves and while the page slides, long tasks, and how long the new page's big image takes to be drawn after the swap. `--film` saves a screencast per turn (fake sheets, marked).
- `node ../../.claude/skills/preview-ui/lightbox/swipe-film-webkit.mjs --out <dir>`: the same swipe in WebKit (Safari's engine), with screenshots as fast as Playwright takes them after the lift. Playwright's video can not be cut into frames on this Mac (its ffmpeg only encodes, and there is no system ffmpeg).

What these can not show: Safari on a real iPad drops decoded images under memory pressure and draws a blank page while it decodes again. Neither Chrome nor WebKit on a Mac has that pressure, so "blank 0 ms" here proves only that nothing else is in the way. WebKit runs a CSS transform transition on its own clock, so a busy main thread makes the slide skip frames but never end later than a timer of the same length (checked 2026-12-13 with a 150 ms busy loop during the turn).

Two false alarms: the fake sheet's lines repeat, so a zoomed pan can look too short when one line has simply moved to where the next one was. Compare against the distance in screen pixels (points times the screenshot's scale). And the harness's page is SVG, so judge zoom sharpness on real scans.

## Fresh worktree

A new Superset worktree has **no `node_modules`** — `pnpm install` at the repo root
(seconds from the local store) before any of the above, or `tsc`/`storybook`/`playwright`
are all missing. `apps/web`'s own typecheck is
`cd apps/web && ./node_modules/.bin/tsc --noEmit -p tsconfig.json`; it reports
pre-existing `Cannot find module '@notegruva/*'` errors until `pnpm -r build` has
generated the workspace packages' `.d.ts`, so grep the output for the files you touched.

### `next/link` and `useRouter` work in stories

Storybook's Next.js framework renders `next/link` and mocks the app router
(`nextjs: { appDirectory: true }` in `.storybook/preview.tsx`): a story whose
component calls `useRouter().push` or renders a `Link` loads, and a click does not
navigate the story away (checked 2026-11-11). So a new leaf may import `next/link`
itself. Older leaves still take a `LinkComponent` prop from the Ladle days, when
`next/link` threw: `notesett/_components/review-card.tsx` defaults it to a plain
`<a>` and a small `"use client"` wrapper (`review-item.tsx`) passes Next's `Link`.
If you keep that pattern, do not pass `Link` as a prop from a **server** page: a
component is not serializable across the server/client boundary. The wrapper has
to be a client file.
