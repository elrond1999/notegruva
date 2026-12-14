# OMR service

Reads the music on a scanned page and answers with the page's **bar facts**:
for each bar its rhythm, where its notes start, its dynamic marks and its
pitch classes, plus the key and where each line of music starts. The web app
compares bar facts to tell which note set an untitled page belongs to
(`docs/spec/batch-ingestion.md`, *Matching by music*).

It is the reading half only. It asks the web app for a page, reads it, and
posts the answer. Which org, which pages, what a match means: all of that is
in the web app. The service never sees an org, a note set or a title. See
`docs/spec/architecture.md`, *OMR service (Fly app)*.

| file | what |
|---|---|
| `service.py` | The loop: claim, download, read, answer, stop when idle. |
| `bar_facts.py` | Reduces the MusicXML homr writes to bar facts. No dependencies. |
| `test_service.py`, `test_bar_facts.py` | Tests. They need Python only, not homr. |
| `fixtures/` | Invented tunes (written for the tests, no real music). |

## Credits and licences

The reading is done by **[homr](https://github.com/liebharc/homr)** by
Christian Liebhardt and contributors, version 0.7.1, unchanged, installed
from PyPI.

- homr's code is licensed **AGPL-3.0**. Notegruva is AGPL-3.0 too.
- homr's model weights are licensed **CC BY-SA 4.0**
  (<https://creativecommons.org/licenses/by-sa/4.0/>). They are downloaded
  from homr's GitHub releases when the image is built, and used unchanged.
  The data they were trained on is listed in homr's `LICENSE_FAQ.md`.

Nothing of homr is copied into this repository. If we ever change homr's
source, the change is kept here, as the dependency policy asks
(`docs/spec/architecture.md`).

## What must never leave the machine

Sheet music is licensed. What homr writes holds the notes of the page: the
MusicXML, a teaser image, and its log, which prints every note. So:

- Each page is read in a temp folder that is deleted right after, read or not.
- Everything homr and its libraries print is thrown away. The service's own
  log lines hold a page id, a timing and the kind of a failure
  (`ValueError`), never an error message.
- Bar facts are a reduced copy of the notes. They go to the web app and
  nowhere else, and the web app stores them as blobs next to the page.

When you work on this service, do not print or open the MusicXML of a real
page, and do not print stored bar facts. Print counts and scores.

## Environment

| var | required | what |
|---|---|---|
| `OMR_SECRET` | yes | Shared secret, the same value as the web app's `OMR_SECRET`. |
| `APP_URL` | no | Web app base URL. Default `https://app.notegruva.no`. |
| `ORT_THREADS` | no | Threads per ONNX session. Default `2`. |
| `IDLE_SECONDS` | no | Stop after this long with nothing to claim. Default `120`. |
| `MAX_LIFE_SECONDS` | no | Stop after this long whatever happens. Default `14400` (4 hours). |
| `POLL_SECONDS` | no | Wait between two asks when nothing waits. Default `5`. |
| `PAGE_SECONDS` | no | Give a page up after this long. Default `240`. |

The web app needs `OMR_SECRET` (without it `/api/omr/*` answers 404 and no
page is queued), `OMR_MACHINES_TOKEN` (a deploy token of this app, to start
its machine) and, only if the app has another name, `OMR_APP`.

## Tests

```sh
cd apps/omr
python3 -m unittest test_bar_facts test_service
```

These use a stand-in for homr. To run the real reader through the service
and get numbers only (bar counts, timings), see
`.claude/skills/validate-omr/SKILL.md`.

## Running it locally

```sh
cd apps/omr
OMR_SECRET=<the local app's OMR_SECRET> APP_URL=http://localhost:3000 \
  uvx --python 3.11 --from 'homr[cpu]==0.7.1' python service.py
```

The first run downloads homr and its weights. It reads what the local app
has queued and stops after two idle minutes.

## One-time setup on Fly

Each step changes production: ask the owner first.

```sh
# 1. The app (from the repo root)
fly apps create notegruva-omr

# 2. The shared secret, the same value on both sides
SECRET="$(openssl rand -hex 32)"
fly secrets set --app notegruva-omr OMR_SECRET="$SECRET"
fly secrets set --app notegruva OMR_SECRET="$SECRET"

# 3. A token the web app starts this app's machine with
fly secrets set --app notegruva OMR_MACHINES_TOKEN="$(fly tokens create deploy --app notegruva-omr)"

# 4. Deploy. One machine; it reads nothing, and stops after two minutes.
pnpm deploy:omr

# 5. For the cost watch (.github/workflows/fly-cost-watch.yml): a deploy
#    token of this app as the repo secret FLY_OMR_API_TOKEN.
```

Then enable the `music` flag on an org (WorkOS dashboard, *Feature Flags*).
`pnpm ops music-pass --batch <id>` tries the pass on a batch that is already
grouped, and `pnpm ops music-report --days 30` says how it went.

## Cost

One `performance-2x` machine with 4 GB, billed only while it runs. A page
takes about 15 seconds. The web app writes one `omr.page` row per page and
the machine's `machine.life` row when it stops; the cost report and the
*Kostnad* tab show the sum as reading music (**Notelesing**).

### Notestudio local reader

The web app can also invoke `studio.py` for a manually ordered part. This
separate entry point leaves the matching service and its bar-facts protocol
unchanged. It uses the same HomrReader, weights and license terms above.
The script takes an image on stdin and returns MusicXML on stdout. Temporary
images and XML are private to one invocation. Never forward stdout to logs.

For local development, install the pinned `homr[cpu]==0.7.1` and pre-download
weights as in the Dockerfile. Set `STUDIO_HOMR_PYTHON` to that interpreter
and optionally `STUDIO_HOMR_PATH` to its module search path. Start the web
app from `apps/web` with `NOTESTUDIO_ENABLED=true` and `APP_URL` set to its
browser origin. The director must confirm the order. The organization must
have the music flag. In development only, `STUDIO_DEV_MUSIC_ORG` can grant
manual local homr access to one explicitly opted-in test organization.
It has no effect on the AI flag or on automatic matching.

The staging Fly config selects the web image variant `studio-homr`.
It uses the same installer, CPU weights and `HomrReader` as this service.
The web worker runs the reader directly to retain MusicXML. The matching
service still returns only bar facts. No connection to a production OMR
service is needed. The Docker build checks reader initialization offline.
The default web image skips the reader and weights.

The owner must enable the organization's `music` flag in WorkOS for staging.
This is the same flag used for music matching. Check the matching configuration
before enabling it. An order in Notestudio always requires director confirmation.
