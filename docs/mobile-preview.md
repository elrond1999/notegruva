# Test the web app on a phone in Codex Cloud

Ask Codex **«Oppdater mobilvisningen fra denne grenen og gi meg direktelenken til Wonka v4.»**

The private preview is a separate Next.js copy with a local demo identity, temporary
PostgreSQL and local blobs. Changes there stay local. The four Wonka runs use real
scans with example assignments and duplicate choices. Use this for navigation,
layout, review controls and downloads. WorkOS, external services, service worker
and background processing are disabled. Use staging for those tests.

## Refresh an existing preview

1. Check the current Cloud environment's HTTP portal for port 3000 and its exact
   URL. Use only an owner-private portal. Check the demo banner and the service
   on both ports before reusing them. If the app is down, see below.
2. Edit the checkout in `/workspace/notegruva`. The local helper includes uncommitted
   changes and new files under `apps/web/src`. Review its output before applying.

   ```sh
   cd /workspace/ng-local
   python3 refresh.py
   python3 refresh.py --apply
   ```

   This rebuilds the source tree in a temporary directory, reapplies the demo
   overrides and copies changed files into the disposable app. Next reloads.
   Conflicts or removed files require manual review. Keep the demo identity,
   proxy restrictions and disabled instrumentation confined to the copy.
   Never sync back into the checkout. Review changes to public assets, packages,
   schema or Next configuration separately and restart affected services.
3. Verify the preview locally, then give the owner the current portal URL with
   `/notesett` or `/notesett/wonka-v4` appended. Refresh Safari if it was open.
   The first request can take a minute while Next compiles.

   ```sh
   curl -fsS http://127.0.0.1:3000/notesett | grep -o 'wonka-v[1-4]' | sort -u
   curl -fsS http://127.0.0.1:3000/notesett/wonka-v4 | grep -o 'DANNY ELFMAN' | head -1
   ```

   Check for all four versions and the composer. On a phone, check the title,
   the unassigned-pages link and **Last ned → Samlet PDF**. The initial v4
   fixture exports 18 pages. Check HTTP status, PDF type and page count.
   For automated tests use DOM text, image dimensions and overflow at 390 px.
   Keep licensed pages out of screenshots sent to models. Use synthetic
   Storybook stories for visual comparisons.

## Restart only missing services

The helper files, demo overrides and licensed fixtures live **outside Git** in
`/workspace/ng-local`. These commands assume that directory is intact. Keep
each server in its own long-running shell. Check for existing listeners first.
Never stop an unrelated service or run the old one-off `swap.sh`.

1. Check the local DB with `/workspace/ng-local/run.sh` and a Node pg client.
   Reuse a live DB. If it is gone, stop the demo Next process before changing
   its DB URL. Start a fresh disposable cluster in a separate shell.

   ```sh
   source /workspace/.notegruva/activate.sh
   cd /workspace/notegruva/apps/web
   umask 077
   node_modules/.bin/tsx scripts/dev-db.mts > /workspace/ng-local/db.log
   ```

   Wait for `Throwaway database up` in the log. Stopping this process deletes
   its database and any demo edits. Only for a fresh DB with the fixtures present,
   populate the four sets and rebuild the list summaries.

   ```sh
   cd /workspace/ng-local/apps/web
   ../../run.sh node seed.cjs
   ../../run.sh node --import tsx --input-type=module -e 'import {backfillVoiceSummaries} from "./src/lib/voice-summary.ts"; console.log(await backfillVoiceSummaries())'
   ```
2. From `/workspace/ng-local/apps/web`, run `bash start.sh` for Next on
   `127.0.0.1:3107`. Check `/workspace/ng-local/web.log` and request
   `http://127.0.0.1:3107/notesett` before continuing.
3. From the same directory in another shell run `../../run.sh node forward.cjs`.
   It forwards HTTP and WebSocket traffic from `0.0.0.0:3000` to Next.
   Repeat the checks above. A portal alone does not start a server.

## If the workspace has been replaced

The local scripts and data do not travel with a Git clone. Restore a trusted
private copy of the demo workspace if available. Otherwise recreate it separately.

- Copy the web source, public assets, migrations and TypeScript/Next configs
  into a sibling workspace. Link installed dependencies and build the shared
  packages. Keep all dotenv files out. The normal dev command pulls Fly secrets.
- Start the disposable cluster as above. Launch Next with a clean environment,
  a loopback-only DATABASE_URL from that cluster, DEFAULT_STORAGE_MODE=local,
  an isolated LOCAL_BLOB_DIR, METRICS_SINK=none and APP_URL set to the current
  portal origin. Restrict allowedDevOrigins and serverActions.allowedOrigins
  to the current portal hostname. Update these settings when the URL changes.
- In the copy only, supply a local demo user and organization, a visible demo
  banner and local fonts. Disable WorkOS callbacks, external integrations,
  service worker and startup workers. Keep native OCR, canvas, sharp and
  OpenCV modules server-side in webpack. Recheck installed module paths.
- Use synthetic fixtures by default. For authorized private Wonka tests, restore
  the local fixture data and matching seed script. Keep blobs, credentials,
  logs and demo authentication overrides out of Git. Start Next with
  `next dev --webpack --hostname 127.0.0.1 --port 3107` and forward the private
  portal as above. Never deploy this copy.
