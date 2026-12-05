# Login: the password form

How the director signs in to Styreportalen from the app.

## One way in (since 2026-10-28)

- **Email + password, only.** `PortalLogin` (`app/_components/portal-login.tsx`) shows a
  form; `POST /api/external/login/password` fills the portal's form in headless Chromium
  (`signInWithPassword`) and saves the session. Works the same locally and on Fly.
  The password is never stored or logged; `lib/log.ts` strips login bodies from Sentry.
- The portal's other logins (**Logg inn med mobil**, **Logg inn med tutti**) are not
  supported. Until 2026-10-28 they went through a noVNC bridge (Xvfb + x11vnc in the image,
  a headed Chromium shown in an iframe); it was removed with the server-side sync queue,
  since a sync that runs with nobody at the browser can't wait for a hand login anyway.
  The git history before that date has the bridge (`lib/external/novnc-bridge.ts`) if it is
  ever needed again; its gotchas were: two web machines (fix: `fly-replay` to the bridge's
  machine) and two module copies (fix: state on `globalThis`).
- The sync hooks (`use-external-ingest.ts`, `use-bulk-sync.ts`) wait on the form with
  `waitForLogin`; the form's `onDone` resolves it. The sync itself never logs in: an
  expired session fails it with `SESSION_EXPIRED`, and the next click shows the form.
- Testing the password login without the app or a DB: the user runs
  `cd apps/web && npx tsx scripts/portal-login-check.mts` and types email + password (hidden).
  It signs in headless, prints the session's size, cookies and IndexedDB databases, then opens
  the saved session in a fresh browser and reports `restored session: logged in`. Never type
  credentials yourself.
