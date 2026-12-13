# Tasks: No Chromium on the web machine

- [x] A check stores `takenAt` when a machine takes it; the pages read it as stopped 3 min after that, or 10 min untaken (`sync-check-model.ts`, `bulk-sync-model.ts`; model tests).
- [x] `check-queue.ts`: take the oldest open check (single set, then bulk run) once, and run it (db tests: taken once, a lost one is not taken).
- [x] The sync queue drains checks apart from uploads, counts open checks as work (wakes the sync machine, keeps it up), and `startSyncCheck` / `startBulkCheck` only kick (db tests: web forwards for a check and does not run it; no wake for a lost one).
- [x] Two browser slots: uploads hold `browser`, checks and logins `browser-check`.
- [x] The login runs on the sync machine: `/api/external/login/password` passes it on to `/api/external/login/run` (sync machine only, which is flycast only; token when set); `proxy.ts` lets the machine call through (unit tests).
- [x] `launchChromium` throws outside `sync` on Fly (unit test).
- [x] `fly.toml`: sync machine 4 GB.
- [x] Fold the delta into `docs/spec/architecture.md` and `docs/spec/external-sync.md`; skill notes (`styreportalen-docs`).
- [x] Proof: web tests (1503 passed), type check.
