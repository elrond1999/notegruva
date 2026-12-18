# Tasks: Model vendors get text only

In order. Tick each task when it is done and checked. Name the test or the
validate skill that proves a task where there is one.

- [x] `packages/vlm`: remove the Anthropic, Gemini and OpenAI providers and
      their SDK dependencies. The registry holds no provider, and
      `getVlmProvider()` answers one that is never available (proof:
      `packages/vlm/src/registry.test.ts`)
- [x] `packages/vlm/src/vendor-sdk-imports.test.ts`: only the analyze stage may
      import a vendor SDK, no package but core may depend on one, and the
      analyze stage sends no image (proof: the test passes, and fails when a
      vendor import is added to another file)
- [x] core: the extract stage loses `forceVision`; the rehearsal-mark vision
      fallback loses its vendor rate limit, `REHEARSAL_VLM_MIN_GAP_MS` (proof:
      `packages/core/src/vlm-tasks/vlm-tasks.test.ts` and core's fast tests)
- [x] web: remove "Kjør AI OCR": the menu item in the page viewer,
      `rerunVisionOcr` and the `vision` re-run mode. A row still marked
      `vision` is read on the usual path and its mode cleared (proof:
      `rerun-pages.db.test.ts`, `claim-row.test.ts`)
- [x] scripts: `scripts/env-pull.sh` stops pulling `GEMINI_API_KEY`;
      `scripts/eval-rehearsal-marks.mts` says the vendor modes have no
      provider left
- [x] `CLAUDE.md` (the `packages/vlm` line) and the `privacy-docs` skill (the
      vendor table and the AI section)
Always last:

- [x] Tests and typecheck pass (the repo has no linter, see the `common` skill):
      vlm 10, core 631 fast, web 1573 fast, `tsc --noEmit` in the web app
- [x] `delta.md` is applied to `docs/use-cases.md` and `docs/spec/`
- [x] Folder moved to `docs/changes/archive/<YYYY-MM-DD>-<name>/`, status `done`

Left for the owner, after the deploy: the Fly app `notegruva` still has the
secret `GEMINI_API_KEY` (seen 2026-12-15). Nothing reads it any more. Remove it
with `fly secrets unset GEMINI_API_KEY -a notegruva`, which restarts the
machines. `ANTHROPIC_API_KEY` stays: the text call in the analyze stage uses it.
