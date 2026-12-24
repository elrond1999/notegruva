# Tasks: Two editions of one song in one note set

In order. Tick each task when it is done and checked. Name the test or the
validate skill that proves a task where there is one.

- [x] "Aspirant Solo 2 in Eb" is read as Soloist 2, with a voice of its own when
      the sheet names no instrument (proof: `flex.test.ts`,
      `instruments.test.ts`, `parse-diff.mts --labels` over all stored pages)
- [x] `detectEditions` in core (proof: `editions.test.ts`, `edition-census.mts`
      over all stored sets, now running the same function)
- [x] `note_sets.edition_of_note_set_id`: schema, migration, boot-time sync
- [x] The analysis stores the editions as a suggestion, and the flex edition moves
      by itself when nobody has worked on the set (proof:
      `edition-split.db.test.ts`)
- [x] "Del opp" on editions keeps the ordinary one (proof:
      `split-suggestion.test.ts`, `edition-split.db.test.ts`)
- [x] A merge of two editions is remembered, and "(flex)" stays on the title
      through a new analysis (proof: `edition-split.db.test.ts`)
- [x] The duplicate check and sorting keep the two apart (proof:
      `editions.test.ts` in core, `edition-split.db.test.ts`)
- [x] The line on both sets' pages, the banner's text for editions (proof:
      stories, `preview-ui` skill)

Always last:

- [x] Tests and typecheck pass (the repo has no linter, see the `common` skill)
- [x] `delta.md` is applied to `docs/use-cases.md` and `docs/spec/`
- [x] Folder moved to `docs/changes/archive/<YYYY-MM-DD>-<name>/`, status `done`
