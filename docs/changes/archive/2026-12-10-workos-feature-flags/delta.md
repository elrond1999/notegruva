# Delta: the organization flags follow WorkOS Feature Flags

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

> A feature that only some orgs get is a flag on WorkOS's own *Feature Flags* page, which the owner sets in the WorkOS dashboard. The flag's slug is its key here. Every flag is opt-in. The org's WorkOS metadata holds the plan, never a flag.
>
> Only the org's own answer counts. The app asks WorkOS for the flags enabled for an org id (`featureFlags.listOrganizationFeatureFlags`), so a page, a worker and an ops command get the same answer, with no user session. A rule that serves the org enables the flag. A rule for a user does nothing here. *Everyone else* set to True enables the flag for every org, demo orgs too. A flag that is disabled for the environment is disabled for all, and one that does not exist in WorkOS is disabled. Staging and Production have their own rules.

The last paragraph was:

> A flag is one entry in `ORG_FEATURES`: `{ key, scope? }`. The metadata comes from `getOrgMetadata(orgId)` in `lib/auth.ts`, one cached WorkOS lookup (60 seconds, per machine) shared with the plan, so a change in the dashboard reaches every machine within a minute. If WorkOS cannot be reached, the machine's last answer for the org is used for another minute, so a short outage changes nothing. With no earlier answer the flag counts as disabled and a warning is logged.

Becomes:

> A flag is one entry in `ORG_FEATURES`: `{ key, scope? }`. The org's enabled flags come from `getOrgFeatureFlags(orgId)` in `lib/auth.ts`, one cached WorkOS lookup for all of them (60 seconds, per machine; the plan has its own), so a change in the dashboard reaches every machine within a minute. If WorkOS cannot be reached, the machine's last answer for the org is used for another minute, so a short outage changes nothing. With no earlier answer the flag counts as disabled and a warning is logged.

### Changed: AI is opt-in per organization

Was:

> The owner agrees with the org first, then sets the org's `ai` feature flag (WorkOS metadata `ai: enabled`, see *Organization feature flags*). A demo org starts without it.

Becomes:

> The owner agrees with the org first, then serves the org the `ai` feature flag (see *Organization feature flags*) with a rule for that org. *Everyone else* must stay False for this flag: True would send every org's pages to the vendor without their consent, and nothing in the code stops it. A demo org starts without it.

### Changed: Music reading is opt-in per organization

Was:

> so it runs only for an org with the `music` feature flag (WorkOS metadata `music: enabled`, see *Organization feature flags*).

Becomes:

> so it runs only for an org with the `music` feature flag (on WorkOS's *Feature Flags* page, see *Organization feature flags*).
