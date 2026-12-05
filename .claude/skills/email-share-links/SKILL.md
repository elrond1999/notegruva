---
name: email-share-links
description: How mail providers replace large attachments with cloud links (Gmail/Drive, Outlook/OneDrive, iCloud Mail Drop, WeTransfer …), which links can and cannot be fetched server-side, and the URL patterns Notegruva detects. Read before changing email ingestion's attachment handling or adding a provider.
---

# Large attachments become share links

Above a size limit, every mail provider silently uploads the attachments to its
own cloud and puts a link in the body. The sender believes they attached the
files; what arrives is **a message with zero attachments**. Notegruva detects
this in `apps/web/src/lib/email-share-links.ts` and reports it as
`rejected_share_link` rather than "no attachments found".

## What Notegruva does today: detect and explain

The shipped behaviour is to name the provider, record the link, and show it to
the director — no fetching. **That is a scope decision, not a statement that
fetching is impossible.** Read the next section before repeating the claim that
these links cannot be fetched; an earlier version of this skill said exactly
that, and it was wrong.

## What is actually fetchable

Sort the providers by *why* a fetch fails, because a headless browser fixes two
of the three categories:

| Why it fails | Providers | Anonymous GET | Headless browser |
|---|---|---|---|
| Public bearer-token URL, but the page is JavaScript | WeTransfer, Filemail, Smash, Jumpshare, most likely iCloud Mail Drop | No | **Yes** |
| Decrypted client-side, key in the URL fragment | Proton Drive, MEGA | No — the fragment never reaches a server | **Yes** — the browser is what decrypts, and we do capture the fragment |
| Access-controlled | Drive with restricted sharing, any Workspace sender, tenant SharePoint | No | **No** — there is no session to render with. Authorization, not scraping; only OAuth or the sender choosing "anyone with the link" fixes it |

### Measured: Gmail's Drive links are restricted by default (2026-09-01)

Two independent real sends were tested end to end, from two different Gmail
accounts — eight attachments in total, swapped by Gmail into Drive links,
captured from the delivery log, then fetched. **All eight hit a Google sign-in
wall**, via both download endpoints. It is the default, not a per-file setting
someone happened to leave on:

```sh
# id comes from the captured drive.google.com/file/d/<id>/view link
curl -sL -o /dev/null -w '%{url_effective}\n' \
  "https://drive.usercontent.google.com/download?id=<id>&export=download"
# → https://accounts.google.com/v3/signin/...   = restricted, not fetchable
```

The detection path itself is confirmed working in production: the second send
was logged as `rejected_share_link` from a member address, with all four links
recorded. What fails is only the fetch.

So consumer Gmail lands in the **access-controlled** row in practice, not the
"plain GET works" one. The mechanism: Gmail grants access to the message's
*recipients*, and our inbox address is not a Google account, so the grant is
void. A plain GET works only if the sender explicitly picks "anyone with the
link" in the send dialog — which they must do every single time, making it too
unreliable to build on. Workspace senders cannot even do that: Google is
explicit that "only people with a Google Account can see Google Drive files you
attach in Gmail", which overrides link sharing.

**A headless browser does not help here** — there is no session to render with.
The only mechanism that actually works for Drive is OAuth against the sender's
own Google account (`drive.readonly`, which needs Google's verification
process). Treat that as the sole live option for Drive; everything else has been
tried and measured.

**Chromium is already in production here.** `lib/external/launcher.ts` drives
Playwright for the Styreportalen sync, the image extends
`mcr.microsoft.com/playwright:<ver>-noble`, and there is a session store, mutex
and a server-side job queue alongside it (`docs/spec.md`, *Web app* runtime and
*Synchronization to an external archive*). So "we would have to add a browser"
is **not** a valid cost argument in this repo — check spec.md before costing one.

### If the browser path is built

Two things make it different from the Styreportalen sync, which points at a
single fixed, trusted destination:

- **The URL comes from whoever sent the mail.** Use a session-less context —
  emphatically *not* the stored portal `storageState`, or a hostile page could
  reach the org's Styreportalen session. Keep the host allowlist, cap the size,
  check the content type. The sender is already allowlisted, so this is not
  open to the anonymous internet.
- **It cannot run inline.** The ingest route answers while the Email Worker
  holds an SMTP transaction open, and a browser fetch is 10–30s. A share-link
  mail would have to be *accepted* — note set created, files fetched by a
  background job — rather than rejected. A different flow, not a patch.

Never build any of this speculatively: work from a **real captured link**. The
delivery log records them, which is what the detection is for — pull one with:

```sh
cd apps/web && set -a && . ./.env.local && set +a && psql "$DATABASE_URL" -x \
  -c "select received_at, status, from_address, share_links, reason
      from email_deliveries order by received_at desc limit 3"
```

Still unmeasured: **iCloud Mail Drop**. Worth testing before dismissing, because
Apple sends those links to arbitrary recipients who have no Apple account at
all — so they are bearer URLs by design, and are the strongest remaining
candidate for a browser fetch.

## Provider table

Detection is by hostname (plus a path test where the host also serves ordinary
links). "Fetchable" is about an anonymous server-side GET.

"Reachable" is about an anonymous server-side GET; the table above says what a
headless browser adds.

| Provider | Swaps at | Link pattern | Reachable by plain GET |
|---|---|---|---|
| Gmail → Google Drive | 25 MB, automatic | `drive.google.com/file/d/<id>/view`, `drive.usercontent.google.com`, `docs.google.com/**/d/**` | Only if sender chose "anyone with the link"; **never** for Workspace senders |
| Google Photos | manual | `photos.app.goo.gl`, `photos.google.com` | No |
| Outlook / M365 → OneDrive | 25 MB (Outlook.com), 10 MB (Exchange default), 150 MB (raised) | `1drv.ms`, `onedrive.live.com`, `<tenant>-my.sharepoint.com/:b:/g/personal/…` | Rarely — anonymous links sometimes with `?download=1`; tenant links need sign-in |
| Apple Mail → iCloud Mail Drop | 20 MB, automatic | `www.icloud.com/attachment/?u=…` wrapping `cvws.icloud-content.com/B/…` | Unverified — the wrapper carries the direct content URL, but the one sample seen had `${f}`/`${uk}` placeholders. Needs a real message |
| Proton Drive | manual | `drive.proton.me/urls/<id>#<key>` | No — key lives in the fragment (a browser *can* do it) |
| Zoho ("Huge Attachments") | plan limit, prompted | `zohoexternal.com`, `download.zoho.com` | Unverified |
| GMX / web.de Cloud | manual | `share.gmx.net`, `share.web.de` | No |
| Dropbox | manual | `dropbox.com/s/…`, `/scl/…`, `/sh/…` | Yes, with `?dl=1` |
| WeTransfer | manual | `wetransfer.com/downloads/<id>`, `we.tl/t-<id>` | No |
| Filemail (Norwegian) | manual | `filemail.com/d/<id>` | No |
| Smash | manual | `fromsmash.com/<id>` | No |
| Jumpshare | manual | `jumpshare.com`, `jmp.sh/<id>` | No |
| Box | manual | `box.com/s/<id>` | No |
| MEGA | manual | `mega.nz/#!…` | No — key in fragment (a browser *can* do it) |
| FileSender (SIKT/Uninett) | manual, Norwegian edu | `filesender.sikt.no`, `filesender.uninett.no` | Token link, unverified |

## Gotchas

- **Gmail puts its Drive chip only in the HTML part**, not the plain-text
  alternative — scan both. The `href` is HTML-escaped (`&amp;`), so unescape
  before storing or the link 404s.
- **Never match on a bare host alone** where the host serves ordinary pages
  (`docs.google.com`, `dropbox.com`, `*.sharepoint.com`, `box.com`). A
  signature link would be reported as a failed delivery. Pair those with a path
  test.
- **The practical ceiling is ~18 MB, not 25 MB.** Cloudflare Email Routing caps
  the message, and base64 inflates attachments by ~33%, so a 25 MB wire limit
  is about 18 MB of actual files. Both the settings page and the bounce text
  say 18 MB — keep them in step.
- A message can carry several links and mix providers; `describeShareLinks`
  names each provider once.
- **The URL regex keeps the `#fragment`** — deliberately, since that is where
  Proton and MEGA put the decryption key. Do not "tidy" it away.
- Links are recorded even on a delivery refused for another reason (an
  unapproved sender), because `shareLinks` is set right after the org gate — so
  a test mail from the wrong address still yields a usable sample.

## Adding a provider

Add a row to `RULES` in `email-share-links.ts` (host regex, optional path
regex, Norwegian-facing display name) and a case to
`email-share-links.test.ts`. Add a row to the table above. If the new provider
is genuinely fetchable, that is a separate decision — re-read *What is actually
fetchable* first, and note which of the three categories it falls into.

## Sources

- Gmail attachment limits and the automatic Drive swap — https://support.google.com/mail/answer/6584
- Drive attachments and recipient access (the Workspace override) — https://support.google.com/mail/answer/2487407
- Apple Mail Drop — https://support.apple.com/guide/mail/send-large-attachments-mlhle695333c/mac
- Zoho Huge Attachments — https://www.zoho.com/mail/help/huge-attachments.html
- GMX share links — https://support.gmx.com/email/composing-and-sending/attachment-sharelink.html
- Exchange MIME headers (`X-MS-Has-Attach`) — https://learn.microsoft.com/en-us/openspecs/exchange_server_protocols/ms-oxcmail/
