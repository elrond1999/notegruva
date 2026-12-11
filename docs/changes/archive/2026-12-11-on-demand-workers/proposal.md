# On-demand ingest workers

Status: deployed to staging on 2026-12-11

- Create staging workers only when an upload or ingest queue needs them. One starts during upload. The total queue size sets demand at one worker per twenty pages, capped at four.
- Run each worker on a Frankfurt performance-1x Machine with 2 GB RAM and one OCR page at a time. Fly removes the Machine after the worker's existing two-minute idle shutdown.
- Keep durable pages and analysis in Postgres and blob storage. Preserve the configured fleet on deployments that have yet to opt in.
- The owner approved this behavior in the staging rollout request on 2026-12-11.
