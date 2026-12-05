# SFTP gateway

The SFTP server printers upload scans to. It is the transport half of the SFTP
ingestion channel: it checks logins against the web app, buffers each file,
and posts it to the app when the printer closes it. All policy (which org,
batches, grouping, the notification email) lives in the app. See
`docs/spec.md`, *SFTP ingestion*.

The login is write-only: listings are always empty, reads are refused, and
folder/rename/delete requests answer OK without doing anything (some printers
fail the scan job when they error). A file that is not a PDF or image by its
first bytes (a printer's connection test) is answered OK and dropped.

## Environment

| var | required | what |
|---|---|---|
| `SFTP_HOST_KEY` | yes | Server host private key, PEM (or the PEM base64-encoded). |
| `INGEST_TOKEN` | yes | Shared secret; must equal the app's `SFTP_INGEST_TOKEN`. |
| `APP_URL` | no | Web app base URL. Default `https://app.notegruva.no`. |
| `PORT` | no | Listen port. Default `2222`; Fly maps public port 22 to it. |
| `MAX_FILE_MB` | no | Largest file accepted. Default `190`, just under the app's 200 MB request body limit (`proxyClientMaxBodySize`). |
| `SWEEP_SECONDS` | no | How often to call the app's `/api/ingest/sftp/sweep`, which closes quiet batches and re-fires lost steps. Default `60`, used while the app answers `busy` (ingest work in the last 15 minutes); also called once at boot. This process is the app's only always-on clock. |
| `PROXY_PROTOCOL` | no | `1` to expect a PROXY protocol header (v1 or v2) on every connection and take the client IP from it. Set in `fly.toml`, together with `handlers = ['proxy_proto']` on port 22: the two must change together, or every login fails. Unset locally. |
| `SWEEP_IDLE_SECONDS` | no | How long to wait between sweeps while the app answers not `busy`. Default `1800`. A scan coming in brings the tick back to `SWEEP_SECONDS`. Keeps the web app and its database from waking every minute. |

## One-time setup on Fly

```sh
# 1. The app (from the repo root)
fly apps create notegruva-sftp

# 2. Host key. RSA in PEM form, because many printers' SSH stacks only know
#    ssh-rsa. Keep the key: replacing it makes every printer refuse the server
#    ("host key changed") until someone accepts the new one on the printer.
ssh-keygen -t rsa -b 3072 -m PEM -N '' -f /tmp/notegruva-sftp-hostkey
fly secrets set --app notegruva-sftp SFTP_HOST_KEY="$(base64 < /tmp/notegruva-sftp-hostkey)"
rm /tmp/notegruva-sftp-hostkey /tmp/notegruva-sftp-hostkey.pub

# 3. Shared secret, the same value on both sides
TOKEN=$(openssl rand -hex 32)
fly secrets set --app notegruva-sftp INGEST_TOKEN="$TOKEN"
fly secrets set --app notegruva --stage SFTP_INGEST_TOKEN="$TOKEN"

# 4. A dedicated IPv4 (shared IPv4 only carries HTTP), then deploy
fly ips allocate-v4 --app notegruva-sftp
pnpm deploy:sftp

# 5. DNS: an A record (and AAAA) for sftp.notegruva.no to the IPs from
#    `fly ips list --app notegruva-sftp`. DNS only, NOT proxied through
#    Cloudflare: the orange cloud only carries HTTP.
```

`--stage` on the web app's secret avoids restarting prod; it applies on the
next web deploy, which must also carry the code that reads it.

## Run and test locally

```sh
pnpm dev:sftp      # from the repo root; builds @notegruva/log, then runs the gateway
```

That runs `scripts/dev-env.sh` first, which writes `.env.local` (gitignored)
with `INGEST_TOKEN=dev`, `APP_URL=http://localhost:3000`, `PORT=2222` and a
freshly generated RSA host key, then starts `src/index.ts` with the file
loaded. Nothing is pulled from Fly: the production host key is the identity
every printer has pinned, and the production token is useless against a local
app. The script never changes a value that is already in the file, so edit
`.env.local` to override and delete it to start over. A var set in the shell
wins over the file (`APP_URL=http://localhost:3001 pnpm dev:sftp`).

The web app is the other half of the handshake: `pnpm dev` writes
`SFTP_INGEST_TOKEN=dev` and `SFTP_BATCH_QUIET_SECONDS=20` into
`apps/web/.env.local` (local defaults in `scripts/env-pull.sh`), and
`dev-env.sh` reports when the two tokens differ. Then create a login under
*Innstillinger* → *Skanning fra skriveren* and upload with
`sftp -P 2222 <username>@localhost`, or drive it like a printer with the
`validate-sftp-ingest` skill.

```sh
pnpm --filter @notegruva/sftp-gateway test      # gateway end to end against a fake app
```

## Printer compatibility

On top of ssh2's modern defaults the server also offers
`diffie-hellman-group14-sha1`, `ssh-rsa` host-key signatures and the
`aes128-cbc`/`aes256-cbc` ciphers, which older printer firmware often needs.
If a printer still cannot connect, run the gateway with ssh2's `debug` option
to see which algorithms it offers.
