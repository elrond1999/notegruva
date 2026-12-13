# Delta: One Styreportalen job at a time

## docs/use-cases.md

### Changed: Workflow → 5. Synchronize to the archive (*The upload runs on the server.*)

Was:

> The sets wait their turn in a queue and are uploaded one at a time per ensemble.

Becomes:

> The sets wait their turn in a queue. Notegruva does one thing in Styreportalen at a time: one check or one upload. A check comes before the uploads that wait, since someone waits for its answer, but it waits for an upload that has started. A set that waits shows *Venter på tur*, whether it waits for its check or for its upload.

## docs/spec/external-sync.md

### Changed: Routes & sessions → the stored check (`startSyncCheck`)

Was:

> The sync machine takes open checks apart from the uploads (`lib/external/check-queue.ts`), since a person waits for the answer: it marks the check taken (`takenAt`, conditional on the check id and on `takenAt` being empty, so two drains never run the same check) and runs it.

Becomes:

> The sync machine runs checks in the same line as the uploads, one job at a time (*Sync queue* → *One job at a time*). Between jobs it takes an open check before a queued upload, since a person waits for the answer: it marks the check taken (`takenAt`, conditional on the check id and on `takenAt` being empty, so two drains never run the same check) and runs it.

### Changed: Routes & sessions → the stored check (no heartbeat)

Was:

> A check not taken yet is not failed by this: it waits for the sync machine to boot. A check that nobody took for 10 minutes fails with the same text and is not taken after that, so a lost kick does not leave it waiting for good.

Becomes:

> A check not taken yet is not failed by this: it waits for the sync machine to boot, or for the job ahead of it. A check that nobody took for 10 minutes fails with the same text and is not taken after that, so a lost kick does not leave it waiting for good. Waiting behind a job does not count: while the drain runs a job it stamps `waitSeenAt` on the checks that wait, every minute (`markChecksWaiting`), and the 10 minutes count from the last stamp.

### Changed: The activity pill

Was:

> A set whose stored check runs shows as a row ("Sjekker stemmer og oppføringer i Styreportalen") and counts as work under way.

Becomes:

> A set whose stored check runs (`takenAt` set) shows as a row ("Sjekker stemmer og oppføringer i Styreportalen") and counts as work under way. A check not taken yet shows "Venter på tur" (`waiting` on the row), as a queued upload does; the set's page and the bulk card say the same.

### Changed: Sync queue → Where it runs

Was:

> On Fly only the **`sync`** machine drains the queue, and the queue holds the open checks (a set's stored check, an org's stored bulk run) as well as the uploads; checks drain apart from uploads, so one never waits for the other.

Becomes:

> On Fly only the **`sync`** machine drains the queue, and the queue holds the open checks (a set's stored check, an org's stored bulk run) as well as the uploads.

### Added: Sync queue → One job at a time (after *Where it runs*)

> - **One job at a time.** The sync machine runs one Styreportalen job at a time, over all orgs: a set's check, an org's bulk check, or an upload. One drain per process takes the next job when the last one ends: the oldest open single-set check, else the oldest open bulk run, else `claimNextSync`. So a check never runs beside an upload, and a waiting check goes ahead of queued uploads but never stops a running one (owner, 2026-12-13, after two sets showed "Sjekker…" at once; until then checks drained apart from uploads so a check never waited).

### Changed: Sync queue → Browsers on the sync machine

Was:

> The sync machine has two browser slots (`lib/external/mutex.ts`): one for an upload (`browser`), one for a check or a login (`browser-check`). So a check or a login never waits for an upload, which can take an hour; a login waits only for a check, and the other way round.

Becomes:

> The sync machine has two browser slots (`lib/external/mutex.ts`): one for the job that runs (`browser`: a check or an upload, one at a time since the drain runs one at a time), one for a portal login (`browser-login`). So a login, where a person waits at the form, never waits for an upload, which can take an hour.
