# Tasks: analysis-keeps-result

- [x] `note_sets.analyzed_at` and `files.version_picked_at`, filled for old rows
      (`0044_set_draft.sql`, `instrumentation.ts`)
- [x] The copy a run works on, and the rules for what a person did meanwhile
      (proof: `set-draft.test.ts`, `set-draft-merge.test.ts`)
- [x] One write at the end, with locks it never waits for (proof:
      `commit-draft.db.test.ts`)
- [x] Dedupe, analyze and voice dedupe on the copy; "Bruk denne" kept (proof:
      `run-dedupe.db.test.ts`, `run-analyze.db.test.ts`)
- [x] Pages can move during a new analysis, and a row of moves gives one
      analysis (proof: `note-set-split.db.test.ts`, `ingest-recovery.db.test.ts`)
- [x] The set's page and an open page view during a new analysis (proof:
      `set-pages-model.test.ts`, `whole-set-check.mjs`)
- [x] The page view stays open after a move (proof: `move-check.mjs`)
- [x] The older lightbox checks again
- [x] Old and new code give the same result on made-up sets (proof:
      `compare-phase2.sh`)
- [x] Skills and the rehearsal script follow the new names
- [x] Tests and typecheck pass
- [x] `delta.md` is applied to `docs/use-cases.md` and `docs/spec/`
- [x] Folder moved to `docs/changes/archive/2026-12-22-analysis-keeps-result/`
