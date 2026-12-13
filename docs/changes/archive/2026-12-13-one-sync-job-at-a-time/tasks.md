# Tasks: One Styreportalen job at a time

- [x] One drain for checks and uploads in `sync-queue.ts`: an open check first, else the next upload; a forced kick during a drain looks again after (test: `sync-queue.db.test.ts`, "runs one job at a time")
- [x] `runNextCheck` and `markChecksWaiting` in `check-queue.ts`; `waitSeenAt` read by `readChecking` and the SQL filters (tests: `sync-check-model.test.ts`, `sync-check.db.test.ts`)
- [x] Browser slots: `JOB_BROWSER` for checks and uploads, `LOGIN_BROWSER` for the login
- [x] "Venter på tur" for a check not taken yet: pill row, set's page, bulk card (test: `sync-queue-model.test.ts`; stories `CheckWaiting`, `CheckWaitsForUpload`)
- [x] Fold the delta into `use-cases.md` and `docs/spec/external-sync.md`
