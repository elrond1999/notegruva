# Tasks: The question before a re-sync says which voices are replaced, and why

In order. Tick each task when it is done and checked. Name the test or the
validate skill that proves a task where there is one.

- [x] An upload records each sent page (`ExternalPart.sent`: the page's id and hash, in order), in the real sink and the fake one, and `readExternalParts` keeps it (proof: `fake-portal.test.ts`, `notefil-plan.test.ts`)
- [x] `whyChanged` says what is different in a changed part: page by page with the page list, the order alone or the count without it (proof: `notefil-plan.test.ts`, "whyChanged")
- [x] `summarizeChanges` stores the reason of each replaced part with the check's result (`SyncChanges.why`) (proof: `notefil-plan.test.ts`)
- [x] The texts are logic with tests (`sync-changes-text.ts`): one line per reason, the voices that share it together, the new voices named, the rest counted (proof: `sync-changes-text.test.ts`)
- [x] The confirm prints them after "Dette lastes ikke opp"; a first upload and a check stored without reasons show the count as before (proof: stories `ConfirmResync`, `ConfirmResyncReordered`, `ConfirmResyncCountOnly`, `ConfirmApprovedOnlyResync`, shot with the `preview-ui` skill)
- [x] Checked on production records, read-only (`.claude/skills/diagnose/resync-preview.mts`): "Celtic ritual", "Holiday cheer" and "That's Entertainment" each name the voices `archive-order.mts --voices` lists, as "samme sider i ny rekkefølge", with the two pages that changed place where it is two
- [x] Web fast tests and typecheck pass
- [x] `delta.md` applied to `docs/use-cases.md`, `docs/spec/external-sync.md` and the older `docs/specs/third-party-ingest-styreportalen.md` (proof: `check-delta.py --applied`)
- [x] Folder moved to `docs/changes/archive/2026-12-15-sync-confirm-what-changes/`, status `done`
