# Email worker

The Cloudflare Email Worker behind Notegruva's **email ingestion channel**: mail
sent to an org's unique address becomes a note set.

It parses the message and hands it to `POST /api/ingest/email` in `apps/web`,
then turns that endpoint's verdict into an SMTP answer. All policy — which org
an address belongs to, whether the sender is allowed, what counts as a usable
attachment — lives in the app. See `docs/spec.md`, *Email ingestion*.

## One-time setup

Current state on `notegruva.no` (verified 2026-09-01): Email Routing has been
enabled on the **apex** since June for real mail — `hei@` and `dev@` forward to
a personal address, and the catch-all is `disabled / drop`. Ingestion therefore
lives on its own subdomain so none of that is disturbed.

1. **Enable the ingestion subdomain — dashboard only.** There is no wrangler
   command and no documented API for this; `wrangler email routing enable
   post.notegruva.no` fails with *"Could not find zone"*, because a subdomain is
   not a zone. Do it at **Compute → Email Service → Email Routing →
   notegruva.no → Settings → Subdomains → add `post`**. Cloudflare writes the
   MX/SPF records itself. Confirm with:

   ```sh
   dig +short MX post.notegruva.no      # empty until this is done
   ```

2. **Deploy the Worker** (safe before step 1 — with no route attached it
   receives nothing):

   ```sh
   pnpm deploy:email
   ```

3. **Set the shared secret** in both places, from one generated value:

   ```sh
   SECRET=$(openssl rand -hex 32)
   printf '%s' "$SECRET" | npx -y wrangler@4 secret put INGEST_TOKEN   # in apps/email-worker
   fly secrets set --stage -a notegruva \
     "EMAIL_INGEST_TOKEN=$SECRET" "EMAIL_INGEST_DOMAIN=post.notegruva.no"
   unset SECRET
   ```

   `--stage` avoids restarting production for a secret the running release has
   no use for yet; it applies on the next `fly deploy`. Drop `--stage` when the
   route is already live and you are rotating the secret.

4. **Point the subdomain's mail at the Worker — one literal rule.** Cloudflare's
   catch-all exists only at the zone apex (there is no per-subdomain catch-all)
   and custom-address rules match literals, not wildcards. Pointing the apex
   catch-all at the Worker would capture mail to the *real* domain, so instead
   every org address is a `+tag` on one shared mailbox: Email Routing implements
   RFC 5233 subaddressing, so `noter+<token>@…` is matched by the `noter@…`
   rule and the tag survives in `message.to` for the app to read.

   ```sh
   npx -y wrangler@4 email routing rules create notegruva.no \
     --name "Notegruva ingestion (subdomain, +token)" \
     --match-type literal --match-field to --match-value "noter@post.notegruva.no" \
     --action-type worker --action-value notegruva-email
   ```

   **Turn on Subaddressing first** — it is off by default and this rule is
   useless without it: **Compute → Email Service → Email Routing → Settings →
   Subaddressing**. Dashboard-only. Symptom if you forget: senders get
   `550 5.1.1 Address does not exist` and nothing reaches the Worker.

   Note the rule lives on the **zone** (`notegruva.no`) while matching a
   **subdomain** address — wrangler resolves the domain argument to a zone, so
   passing `post.notegruva.no` fails with *"Could not find zone"*.

   Verify the apex is untouched afterwards (catch-all must stay `disabled /
   drop`): `bash .claude/skills/email-channel-ops/status.sh`.

## Day-to-day

```sh
pnpm deploy:email                       # deploy code
pnpm --filter @notegruva/email-worker tail   # live logs, incl. rejection reasons
```

Rejections are also recorded in the app's `email_deliveries` table and shown to
the director under **Innstillinger** — the Worker's log is for debugging the
transport, not for answering "did my mail arrive?".
