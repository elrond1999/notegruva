# Reaching the live portal

Checked 2026-10-20.

- Host: `https://drift.styreportalen.no`. The user's own Chrome is normally already logged in
  (org "Store Bergan Skolekorps"), so the claude-in-chrome tools reach it without a login.
  The page shows a splash logo for ~3 s after navigation; wait before reading.
- Backend: a Firebase client app. Data goes straight from the browser to Firestore
  (`projects/styreportalen-drift`) over the WebChannel `Listen`/`Write` endpoints, and files go to
  Firebase Storage (`styreportalen-drift.appspot.com`). There is no REST API to call, so Notegruva
  drives the UI with Playwright (`BrowserSink`).
- Login state (checked 2026-10-27, logged out): the page has IndexedDB `firebaseLocalStorageDb`
  (Firebase Auth's store) and `styreportalen`, and localStorage holds only `settings-store`.
  Playwright's `storageState()` leaves IndexedDB out unless called with `{ indexedDB: true }`
  (Playwright 1.51+). A real password login (2026-10-27) left **no cookies**: the whole login
  is IndexedDB, so sessions saved before then likely kept only what localStorage held. Always save
  with `captureStorageState` (`pages/login.ts`). The login form has no reCAPTCHA.
- The notearchive is a trial ("Prøveversjon", max 8 note sets). Avoid creating test entries
  without asking.
- It is the real band's production data. Reading is fine. Ask the user before clicking
  Opprett / Lagre / Slett anywhere.
- Reading the DOM with the Chrome `javascript_tool`: returning raw `innerHTML`/`outerHTML` of
  big chunks gets the result replaced by `[BLOCKED: Cookie/query string data]`. Return a
  small summary instead (tag, role, name, placeholder, class, label text per element).
- Running the real page objects (Playwright) from a script: put the script under
  `apps/web/scripts/` and run `npx tsx --env-file=.env.local scripts/<x>.mts` from `apps/web`
  (`pnpm env:pull --dev` first). From the scratchpad, `playwright` does not resolve.
- The app's stored session (`external_sessions`, org `sbsk`) was captured 2026-06-13 and had
  expired by 2026-10-20: headless loads land on the login page. For a test, launch headed
  (`chromium.launch({ headless: false })`), let the user sign in by hand, wait for the
  "Moduler" button, and keep the session in memory. Never type credentials yourself.
- Checking a page object's DOM logic without a Playwright login: paste the body of its
  `evaluate` callback (plus the same waits) into the Chrome `javascript_tool` on the real page
  and return a small summary. Read-only and needs no sign-in, since the user's Chrome is
  logged in. It checks selectors, `data-field` names and parsing, not the Playwright waits;
  run `portal.mts` for those. Used 2026-10-24 for `ArchivePage.list()` and
  `EntryPage.voiceLabels()`.
- Page objects: never define a named helper (`const f = (x) => …`, `function f`) inside a
  callback passed to `page.evaluate` / `locator.evaluate(All)`. tsx/esbuild wraps it in
  `__name(...)`, which does not exist in the browser: `ReferenceError: __name is not defined`.
  Inline the logic or use anonymous arrows only (hit live 2026-10-20 in `pages/voices.ts`).
- Useful URLs:
  - `/notearchive`: note set list. The "Administrer" dropdown holds Stemmer, Sjangere, Komponister.
  - `/notearchive/voices`: voice admin (see voices.md)
  - `/notearchive/upload_notefiles/<id>`, `/notearchive/noteset/<id>`: see the spec
