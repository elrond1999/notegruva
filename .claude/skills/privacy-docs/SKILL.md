---
name: privacy-docs
description: Where Notegruva holds personal data, which vendors (sub-processors) receive it, and the owner's decisions for the data processing agreement (databehandleravtale, GDPR art. 28). Load before adding a column, log or vendor that touches member emails, sender addresses, scans or OCR text, and before working on the agreement, its signing flow, retention or deletion.
---

# Privacy and the data processing agreement

Mapped from the code on 2026-11-12. Not legal advice. Fix this file when the code
or a decision changes.

## Roles

- The band (a WorkOS organization) is the controller. Notegruva is the processor.
- Users, orgs, memberships and roles live in WorkOS, not in our database.

## Personal data in our own storage

| Data | Where |
|------|-------|
| Member email | `note_sets.approved_by`, `files.rescan_requested_by`, `files.page_approved_by`, `org_allowed_senders.added_by` |
| Sender address, subject, share links of every inbound mail | `email_deliveries` (also mail to unknown addresses, `org_id` null) |
| Approved sender addresses | `org_allowed_senders` |
| Styreportalen login email and session cookies | `external_sessions` (the password is in WorkOS Vault) |
| Scans and OCR text (can hold handwritten names, stamps) | S3 blobs, `files` |
| The order line a sheet-music store prints up the margin of a download ("Ordrenummer 000049457 <buyer name> <buyer email> <date> Lisens til 1 utskrift"), as OCR read it. Holds the buyer's name and email (often a member's own, sometimes a band's shared address). Kept whole on purpose, like the rest of the OCR text (owner, 2026-11-20); grouping uses only the order number | `stage_runs.result.marginLines` (extract stage) |
| Uploaded file names, SFTP username | `ingest_batch_documents`, `sftp_accounts` |

## Sub-processors

| Vendor | Receives | Location |
|--------|----------|----------|
| WorkOS | names, emails, memberships, Styreportalen password (Vault) | US |
| Fly.io | runs web, workers, SFTP gateway and the OMR service (page images and bar facts only, no personal data); Fly's logs hold the SFTP clients' IP addresses (the gateway logs them for the login lockout) | `arn` (Stockholm), see `fly.toml` |
| PlanetScale | the whole database (shared cluster `shared`, database `notegruva`; billed through Cloudflare, which does not see the data). Neon until 2026-11-16 | `eu-central-1` (Frankfurt), from the host in `DATABASE_URL` |
| AWS S3 | all scans and page images | `eu-west-1`, see `fly.toml` |
| Cloudflare | inbound mail (Email Worker), outbound mail (`lib/mail.ts`), marketing site | global |
| Anthropic | OCR text only, for orgs with the `ai` flag: the header lines of cover and overview pages (words outside the music regions), from the analyze stage. Never a page image | US |
| Sentry | error events from web and the Email Worker. Rule in spec, *Operational alerting*: ids only, never emails, scans or OCR text | not in the repo; the Sentry MCP can tell (`find_organizations` gives the region URL) |

OCR (Paddle, Tesseract) runs inside our own container: no vendor.
Styreportalen is not a sub-processor: the band tells us to push its data there.

Adding or swapping a vendor that sees org data means: update this table, the
public sub-processor list, and give org admins 30 days notice.

## Owner decisions (2026-11-12)

- Signing is click-through in the app by an org admin (WorkOS role `admin`). Store who, when, version and a hash of the text.
- Existing orgs: banner for admins, read-only after about 30 days until accepted.
- Improvement logs (`voice_name_corrections`, `manual_actions`) store no member identity: no email, no user id, no hash. Org id, before/after values and OCR text are fine. Do not add member identity to a new analysis log.
- US vendors are allowed and listed with country and transfer basis.
- Retention: all org data deleted 3 months after the band stops (owner, 2026-12-09, stated on the marketing page and in the agreement, section 13). For those 3 months the band pays for its storage only, and can come back. Done with `pnpm ops delete-org` (`apps/web/src/ops/commands/delete-org.ts`) (spec, *Deleting an organization*); what counts as the org's data is `ORG_ROW_SETS` in `lib/org-data.ts`, so a new org-scoped table goes there. `email_deliveries` rows deleted after 12 months: `lib/email-retention.ts`.
- Sub-processor changes: general approval, 30 days notice by mail to admins, public list page.
- Text: Norwegian, from the Datatilsynet template (https://www.datatilsynet.no, search "databehandleravtale mal"). Version 0 for pilot bands, lawyer review before wider sale.
- The processor side is the owner as a private person until a company exists.

## AI is opt-in per org, and outside the agreement (decided 2026-11-12)

Why: sheet music is licensed, and the owner does not want it sent to an AI
vendor on a general basis (risk of use for model training).

- The flag is `ai` on WorkOS's *Feature Flags* page (org metadata until 2026-12-10; see spec, *AI is opt-in per organization*). An org no rule serves has no AI. The owner sets it in the WorkOS dashboard, one org at a time: *Everyone else* stays False, or every org's pages go to the vendor.
- Without it, the one vendor call is skipped: `analyze-metadata` (OCR text, in the analyze stage). Nothing from the org reaches Anthropic.
- Enforced by an ambient policy (`@notegruva/core/ai-policy`): the web app's default is "no AI", and `withOrgFeature(orgId, "ai", fn)` / `withNoteSetFeature` (`apps/web/src/lib/org-features.ts`) open a scope per org. Unwrapped work sends nothing.
- New orgs, demo orgs included, start without the flag.
- The base agreement does not list any AI vendor and does not cover AI processing. No in-app terms for AI: the owner agrees with each org directly before enabling the flag.
- A new feature that sends org data to a model must call `aiAllowed()` before the call and run inside a `withOrgFeature(orgId, "ai", fn)` scope.
- **Text only (owner, 2026-12-15).** A model vendor may get text, never a page image, in production as well as in development: not a full page, a band, a crop or a masked copy. The text is the words OCR read outside the music regions (title, credits, part names, headings), so no lyrics (owner confirmed that line the same day). A task that must see the page needs an open model run on our own machines (none is) or a method that is no AI. So propose new AI features on OCR text only, and never masking as a way to send a page to a vendor. Built on 2026-12-15 (`docs/changes/archive/2026-12-15-text-only-ai/`): the two image calls (`ocr-vision`, `rehearsal-marks`) and the vendor providers are gone, and `packages/vlm/src/vendor-sdk-imports.test.ts` fails when a file other than the analyze stage imports a vendor SDK. Spec: `organizations.md`, *Model vendors get text, never a page*.

## Development agents count as an AI vendor (owner rule, 2026-11-20)

Why: the same licence reason as above. A coding agent that opens a page image sends the staves and notes to its model vendor.

- An agent never opens an unmasked page image: not a downloaded page, a contact sheet of raw pages, a source PDF, a fixture page in the private fixtures folder (`~/notegruva-fixtures`), or a browser screenshot of a real note set. OCR text is fine.
- To look at a page it makes a masked copy (staves covered): `.claude/skills/diagnose/mask-page.mts`, built on `maskSheetImage` in `packages/core/src/mask/`. The working rule and the limits are in the diagnose skill, *Never open a real page image*.
- Enforced by `.claude/hooks/sheet-image-gate.sh`: Read opens an image or PDF only when the file carries the mark `notegruva:image-ok:` (the mask tool and the screenshot tools write it) or sits in a folder of app assets.
- The AI policy default is "not allowed" everywhere since this date (`packages/vlm/src/ai-policy.ts`): also in the CLI, in scripts and in tests. `scripts/eval-rehearsal-marks.mts` runs its local mode only.
- The owner also said production will never use AI. The per-org flag above still exists in the code as of this date: removing the model path from the product is a decision of its own.
- A new tool that writes an image an agent will open: a page goes through `maskSheetImage`; anything else is marked with `markNotSheet` (`.claude/hooks/mark-image.mjs`). Never publish or upload an unmasked page from an agent session either (an Artifact, a PR screenshot).

## Known gaps (re-checked on origin/main 2026-11-13, check before trusting)

Quick check: `git grep -il -e databehandler -e agreement_accept origin/main -- apps packages docs`
(no hits means no agreement code yet), and `git log origin/main -i --grep=privacy --grep=dpa`.

- Agreement text v0 is in `apps/web/src/lib/agreement.ts` (with `SUB_PROCESSORS`, the source for the public list). Placeholders left: processor name and address, Sentry region. Keep the vendor table above and `SUB_PROCESSORS` in sync.
- No privacy policy or terms anywhere (app, marketing, docs).
- No public sub-processor list page.
- No acceptance table or gate.
- `voice_name_corrections.changed_by`: no longer written, and cleared at boot (2026-11-13). The column is still there; drop it in a later change, from `syncSchema` and the `CREATE TABLE` in `src/instrumentation.ts`.
- S3 objects are public by URL (unguessable id, no access check on the object; anonymous GET answered 200 on 2026-12-14). See spec, *S3 provider*. Fixed by `docs/changes/archive/2026-12-14-private-bucket-signed-images` (signed links); the bucket is closed only after that deploy. Until it is, this line is still true.
