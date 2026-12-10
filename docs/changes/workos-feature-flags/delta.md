# Delta: `music` and `costs` follow WorkOS Feature Flags

## docs/use-cases.md

### Changed: UC-10: See what the organization costs

Was:

> only in an organization where the team has enabled it (WorkOS metadata `costs: enabled`), and they see only their own organization.

Becomes:

> only in an organization where the team has enabled it (the WorkOS Feature Flag `costs`), and they see only their own organization.

## docs/spec/organizations.md

### Changed: Organization feature flags

The first paragraph was:

> A feature that only some orgs get is a flag in the org's WorkOS metadata, next to `plan`. The org has the feature when the key's value is exactly `enabled`; no key, or any other value, means it does not. The owner sets it in the WorkOS dashboard. Every flag is opt-in.

Becomes:

> A feature that only some orgs get is a flag the owner sets in the WorkOS dashboard. Every flag is opt-in. A flag lives in one of two places there, and each flag's definition names its place (`source`). The app looks in that place only:
>
> | source | flags | the org has the feature when |
> |---|---|---|
> | `feature-flags`: WorkOS's *Feature Flags* page | `music`, `costs` | WorkOS lists the flag (its slug is the key) as enabled for the org |
> | `metadata`: the org's WorkOS metadata, next to `plan` | `ai` | the key's value is exactly `enabled`; no key, or any other value, means it does not |
>
> A new flag uses `feature-flags`. `ai` stays in the metadata because it is a consent: on the *Feature Flags* page one change can enable a flag for every org at once, while metadata is set on one org at a time.
>
> **On the *Feature Flags* page** only the org's answer counts. The app asks WorkOS for the flags enabled for an org id (`featureFlags.listOrganizationFeatureFlags`), so a page, a worker and an ops command get the same answer, with no user session. A rule that serves the org enables the flag. A rule for a user does nothing here. *Everyone else* set to True enables it for every org, demo orgs too. A flag that is disabled for the environment is disabled for all. Staging and Production have their own rules.

The last paragraph was:

> A flag is one entry in `ORG_FEATURES`: `{ key, scope? }`. The metadata comes from `getOrgMetadata(orgId)` in `lib/auth.ts`, one cached WorkOS lookup (60 seconds, per machine) shared with the plan, so a change in the dashboard reaches every machine within a minute. If WorkOS cannot be reached, the machine's last answer for the org is used for another minute, so a short outage changes nothing. With no earlier answer the flag counts as disabled and a warning is logged.

Becomes:

> A flag is one entry in `ORG_FEATURES`: `{ key, source, scope? }`. Both sources are read in `lib/auth.ts`: `getOrgFeatureFlags(orgId)` for the flags WorkOS serves the org, and `getOrgMetadata(orgId)`, shared with the plan. Each is one cached WorkOS lookup (60 seconds, per machine), so a change in the dashboard reaches every machine within a minute. If WorkOS cannot be reached, the machine's last answer for the org is used for another minute, so a short outage changes nothing. With no earlier answer the flag counts as disabled and a warning is logged.

### Changed: Music reading is opt-in per organization

Was:

> so it runs only for an org with the `music` feature flag (WorkOS metadata `music: enabled`, see *Organization feature flags*).

Becomes:

> so it runs only for an org with the `music` feature flag (on WorkOS's *Feature Flags* page, see *Organization feature flags*).
