# Spec delta

## Processing pipeline → Ingestion: pull queue & autoscale

Deployments with `FLY_EPHEMERAL_WORKER_REGION` use app-scoped Fly Machines API access to create workers running the same image as the app. One worker starts when a browser upload begins. While pages are queued, the app targets one worker per `PAGES_PER_MACHINE` outstanding pages across the app, up to `MAX_FLEET`. Workers inherit the app's shutdown settings, poll the shared queue, and exit after `WORKER_IDLE_EXIT_MS` of idle time so Fly can remove them. A ready-check for an existing set wakes a worker when necessary and sends the request over Fly's private network.

## Operations → Environment variables

`FLY_EPHEMERAL_WORKER_REGION` enables creation and automatic removal of ingest Machines in the specified Fly region. It requires an app-scoped `MACHINES_API_TOKEN` and `INGEST_CLAIM_TOKEN`.

Staging sets the worker profile in the deployment's `[env]` section.

```toml
FLY_EPHEMERAL_WORKER_REGION = 'fra'
FLY_EPHEMERAL_WORKER_CPU_KIND = 'performance'
FLY_EPHEMERAL_WORKER_CPUS = '1'
FLY_EPHEMERAL_WORKER_MEMORY_MB = '2048'
MAX_FLEET = '4'
PAGES_PER_MACHINE = '20'
OCR_CONCURRENCY = '1'
WORKER_IDLE_EXIT_MS = '120000'
```

For a fixed fleet, set `MAX_FLEET` to the provisioned machine count.
