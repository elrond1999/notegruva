# Deploy staging from main

Status: done

The owner approved automatic staging deployments from `main` through GitHub Actions. Build the existing staging app from checked-in source and preserve its worker configuration and access to existing data. A separate Fly app and a manual release workflow will be configured when production launches.

The staging deploy uses an app-scoped Fly token in GitHub's `staging` environment. Reuse the existing Fly app, database, object store, and WorkOS setup.
