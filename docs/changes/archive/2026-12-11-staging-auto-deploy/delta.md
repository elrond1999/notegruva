# Spec delta

## Operations → Staging deploys

GitHub Actions deploys changes to app code or deployment configuration on `main` to the staging Fly app. `.github/workflows/staging-deploy.yml` builds `Dockerfile` with `fly.staging.toml`, rolls the web process group, and checks the staging database health endpoint. A manual run can redeploy `main`. Production release setup is deferred.

Store an app-scoped Fly deploy token as `FLY_STAGING_API_TOKEN` in the GitHub `staging` environment. A `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` in that environment keeps server action IDs stable across staging builds. The staging Fly app holds its own database, WorkOS, Tigris and worker secrets.

Staging uses a private Tigris bucket behind `local` storage references, so the web app and on-demand workers share the same blobs. The `library` prefix and existing `local:///` references still address those objects. `NOTEGRUVA_APPROVED_ORGANIZATION_ID` limits app access to active members of the staging organization and disables demo signup.

## Processing pipeline → Deploys and shutdown

Changes to the app or its deployment configuration on `main` deploy staging (`.github/workflows/staging-deploy.yml`). A staging rollout updates one web machine at a time with `--max-concurrent 1`; it queues while another deploy is running. OCR workers finish on the image they started with, and new workers use the current web image. Fly sends a stop signal and gives the process 60 seconds to exit (`kill_timeout` in the Fly configurations). Web auto-stop and worker idle exit go through the same shutdown path, so unfinished work can be taken again elsewhere.
