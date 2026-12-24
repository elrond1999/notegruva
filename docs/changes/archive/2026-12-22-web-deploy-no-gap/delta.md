# Delta: web-deploy-no-gap

## docs/spec/processing-pipeline.md

### Added: *Deploys and shutdown*, two bullets after the one on the stop signal

- **The web machines** are replaced blue-green. The workflow builds the image once and deploys it twice: first `--process-groups web --strategy bluegreen`, then `worker,sync` with `--max-concurrent 1`. New web machines start next to the old ones and take over when they pass their check, so one always answers. A release that never passes is taken away again after about 5 minutes: the run fails, and the old machines stay. The check is `/api/health/ready`, answered by `server.ts` itself: 503 until Next has every page in memory, 200 from then on, and 200 in any case after 30 s with a warning in alerting (`lib/page-warmup.ts`), so a page that cannot load does not stop every deploy. The splash keeps polling `/api/health`. When every web machine sleeps, Fly also holds the first requests until this check passes, so the splash goes away when the pages are loaded, not before. A rolling deploy updated the stopped web machine at the same time as the running one, and on 2026-12-16 nothing answered for up to 24 s.
- **Files of the other build.** For about 10 s the old and the new web machines answer side by side, and Fly spreads the requests over them, so a page from one asks the other for scripts and styles it does not have (28 of 33 pages in a trial, 2026-12-22). So every answer that passes `proxy.ts` names its machine in the cookie `notegruva-web` (a machine id, 60 s), and a machine asked for a file under `/_next/static/` that is not in its build answers with `fly-replay`, which makes Fly ask the machine named there (`lib/page-machine.ts`, called by `server.ts`). A request is passed on once, and after 2 s without an answer it is a 404 as before.

### Changed: *Deploys and shutdown*, first paragraph

Was:

> so a deploy now updates one machine at a time (`--max-concurrent 1`).

Becomes:

> so a deploy now updates the workers and the sync machine one at a time (`--max-concurrent 1`).

### Changed: *Deploys and shutdown*, the database check

Was:

> Fly's own health check stays on the DB-free `/api/health`: it runs every few seconds on every running machine, and a database blip would mark healthy machines failing.

Becomes:

> Fly's own health check (`/api/health/ready`) does not touch the database: it runs every 30 s on every running web machine, and a database blip would mark healthy machines failing.
