# Tasks

Tick a task only after its proof ran.

- [x] Parser: junior parts, "C Bass", "à déf.". Proof: `npx vitest run` in `packages/parser`
- [x] Core: `sheetBackParts`, called after the page labels are read. Proof: `sheet-backs.test.ts` and `analyze-stage.test.ts`
- [x] Web: where a page sits in its file reaches analysis; a page a person placed or took off its voice stays. Proof: `run-analyze.db.test.ts`
- [x] Web and CLI: "junior" in headings, file names, library paths and the Styreportalen match. Proof: their unit tests
- [x] Replay on every stored set, old code against new: only the pages the proposal names change (one more did, see the proposal). Proof: `rehearse-reanalyze.mts` diff
- [x] Delta folded into `docs/use-cases.md` and `docs/spec/`, folder archived
