# Tasks: Upload a set where no page is approved

In order. Tick each task when it is done and checked. Name the test or the
validate skill that proves a task where there is one.

- [x] The main button's choice and both questions live in a `.ts` file: with no approved page a click asks and sends every page, otherwise it sends the approved pages (proof: `upload-choice.test.ts`)
- [x] Both questions say each page goes up once, in the version the set uses (proof: `upload-choice.test.ts`)
- [x] `UploadButton` takes `noneApproved` instead of a disabled reason; the set's page passes it (proof: Ladle story `NothingApproved`, button active)
- [x] The selection bar and the server are unchanged (proof: diff)

Always last:

- [x] Tests, typecheck and lint pass
- [x] `delta.md` is applied to `docs/use-cases.md` and `docs/spec/`
- [x] Folder moved to `docs/changes/archive/2026-12-14-upload-with-no-approved-pages/`, status `done`
