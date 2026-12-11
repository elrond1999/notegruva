# Spec delta

## Processing pipeline → Ingestion: pull queue & autoscale

Deployments with `FLY_EPHEMERAL_WORKER_REGION` use app-scoped Fly Machines API access to create workers running the same image as the app. One worker starts when a browser upload begins. While pages are queued, the app targets one worker per `PAGES_PER_MACHINE` outstanding pages across the app, up to `MAX_FLEET` and at most four. Workers poll the shared queue, exit after their idle grace period, and Fly removes them. A ready-check for an existing set wakes a worker when necessary and sends the request over Fly's private network. Staging uses Frankfurt, a dedicated vCPU, 2 GB RAM, one page per worker, 20 pages per worker in the scaling calculation, and a cap of four workers.

## Operations → Environment variables

`FLY_EPHEMERAL_WORKER_REGION` enables creation and automatic removal of ingest Machines in the specified Fly region. It requires an app-scoped `MACHINES_API_TOKEN` and `INGEST_CLAIM_TOKEN`.

On-demand staging sets `MAX_FLEET` to four. For a fixed fleet, set it to the provisioned machine count.
