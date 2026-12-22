# Tasks: A deploy never leaves the app without a web machine

In order. Tick each task when it is done and checked.

- [x] Trial on a throwaway Fly app: today's rolling deploy, blue-green with one web machine stopped, with both stopped, and with a release that never gets ready (numbers in `proposal.md`)
- [x] `/api/health/ready`, answered by `server.ts` when Next has its pages in memory (proof: `page-warmup.test.ts`, and a production build that answered 503 and then 200)
- [x] A page gets its files from the machine that made it (proof: `page-machine.test.ts`, the trial, and a production build that sets the cookie next to the login cookies)
- [x] `fly.toml`: the web check asks `/api/health/ready`
- [x] `fly-deploy.yml`: one build, `web` blue-green, then `worker` and `sync` one at a time
- [x] Skills that describe the deploy: `dev-env`, `diagnose`

Always last:

- [x] Tests and typecheck pass (the repo has no linter, see the `common` skill)
- [x] `delta.md` is applied to `docs/use-cases.md` and `docs/spec/`
- [x] Folder moved to `docs/changes/archive/<YYYY-MM-DD>-<name>/`, status `done`
