# SFTP ingestion

Part of the technical specification. The index is `docs/spec.md`.

## SFTP ingestion

A printer uploads scans over SFTP, and one scanning session becomes one **batch** (see *Batch ingestion*). See `docs/use-cases.md`, *UC-2d*. This section covers only what is SFTP-specific: the protocol, the login, and the gateway.

### Why SFTP, and not FTP or SMB

Printers in our users' hands talk to the internet, not to a server on their own network, so the protocol has to work over the open internet. SMB does not (ISPs and routers block it, and it is unsafe exposed). Plain FTP sends the password in clear text and needs a passive port range. SFTP runs on one TCP port, is encrypted, and is supported by most current office printers. FTP/FTPS can be added to the same gateway later if a user's printer only speaks FTP.

### Credentials

One login per org in `sftp_accounts` (`lib/sftp-account.ts`). The username is `ng` + 8 characters and the password 16 characters, both over the inbox alphabet (`lib/ids.ts`: lowercase, no `i`/`l`/`1`/`o`/`0`), since both are typed into a printer's small screen. The password is about 79 bits, is stored only as a **scrypt** hash (`node:crypto`, no dependency), and is shown once when created; "Ny SFTP-tilgang" under *Innstillinger* replaces it and the old one stops working at once. Verification is constant-time (`timingSafeEqual`).

The login is **write-only** by construction: the gateway answers `OPENDIR`/`READDIR` with an empty listing, refuses `READ`, and treats `REMOVE`/`RENAME`/`MKDIR` as harmless no-ops (some printers create a folder or rename a temp file, and fail the job if those error). So a leaked password allows uploading into that org's batch and nothing else.

Port 22 on the internet gets constant password guessing. The gateway rejects any username not shaped like ours (`ng` + 8 characters) without asking the app and without counting it, and locks an IP out for 15 minutes after 10 failed logins with names of our shape. A blocked IP's retries do not extend the block. The IP comes from the PROXY protocol header Fly's proxy adds (`handlers = ['proxy_proto']` and `PROXY_PROTOCOL=1` in `fly.toml`); without it every client looks like the proxy, and on 2026-11-18 bots filled that one shared lockout and kept the printer out.

Port 22 on the internet sees constant password guessing. The gateway refuses any username that does not have the issued shape (`ng` + 8 alphabet characters) without asking the app, and refuses an IP outright after 10 failed logins in 15 minutes, so bot traffic never reaches the app's scrypt check.

### The gateway contract

Four machine-to-machine routes, all behind a shared secret (`SFTP_INGEST_TOKEN` as a bearer token; unset → the routes fail closed with 503), listed in `proxy.ts`'s `unauthenticatedPaths`:

| route | called when | answers |
|---|---|---|
| `POST /api/ingest/sftp/auth` | an SSH password login | `{ ok }`, and records `last_login_at` |
| `POST /api/ingest/sftp/upload` | the printer closes a file | `{ accepted, batchId, quietAt }` or `{ accepted: false, reason }` |
| `POST /api/ingest/sftp/close` | the gateway's quiet timer fires | `{ closed }` or `{ closed: false, quietAt }` if more arrived |
| `POST /api/ingest/sftp/sweep` | gateway boot, then every minute while busy, every 30 minutes otherwise | `{ closed, regrouped, reanalyzed }` counts and `busy` (see *Batch ingestion* → *The sweep*) |

The gateway sends the file's type from its **magic bytes** (`%PDF`, PNG, JPEG, TIFF, BMP, WebP), not from its name: printers upload under names like `scan_0001.tmp` and rename afterwards. A file that is none of these (a printer's connection-test file, an empty file) is accepted at the SFTP level, so the printer is happy, but dropped by the gateway and never reaches the app. Uploads are serialized per account in the gateway, because intake derives `sort_order` from the max already in the set and concurrent files would collide on it.
