# Deployment

CodeAtlas is one server process that starts a worker process while it indexes.
All state is in one folder of SQLite files. There is no other service to run.

| Part of this guide | Status |
|---|---|
| Local run, settings, restart, shutdown, backup and restore | Run on macOS (arm64), Python 3.12 |
| Requests as a TLS proxy would forward them (Host, Origin, token) | Checked with curl against the real server |
| `Dockerfile` and `docker-compose.yml` | The version before the current interface was built and run on linux/arm64: health check, token, indexing a GitHub repository, restart with data kept. Not tried on linux/amd64 |
| Caddy and nginx examples | Not run |

## Local run

```bash
uv venv --python 3.12 .venv && uv pip install --python .venv/bin/python -r requirements.txt -e .
.venv/bin/python -m codeatlas models pull static      # 65 MB, once
(cd frontend && npm ci && npm run build)
.venv/bin/python -m codeatlas serve                   # http://127.0.0.1:7300
```

The server listens on 127.0.0.1 unless told otherwise. It refuses to start on any other address without
`CODEATLAS_ACCESS_TOKEN`.

Settings are environment variables. [`.env.example`](../.env.example) lists all of them with their defaults.
To load a `.env` file in a shell: `set -a; . ./.env; set +a`.

Restart the server after rebuilding the web interface. The content security policy lists the hashes of the scripts in the
exported pages and is computed at start.

## Container run

```bash
echo "CODEATLAS_ACCESS_TOKEN=$(openssl rand -hex 32)" > .env
docker compose up --build -d
docker compose ps                                     # wait for "healthy"
```

- The image runs as uid 10001. Compose adds a read-only root file system, drops all capabilities and limits memory to 2 GB.
- The model weights are downloaded while the image is built and checked by SHA-256. Search needs no network afterwards.
- `/data` is the named volume `codeatlas-data`: catalogue, indexes, running clones.
- Compose publishes the port on 127.0.0.1 only.
- The health check calls `/healthz`, which reads the catalogue and so also fails when the data folder is unusable.

The web interface asks for the token once per browser tab. Scripts send `Authorization: Bearer <token>`.

## TLS through a reverse proxy

The server speaks plain HTTP. For access from other machines, put a proxy with a certificate in front, keep the server on
loopback, and add the public name:

```bash
CODEATLAS_ACCESS_TOKEN=...                            # required once others can reach it
CODEATLAS_ALLOWED_HOSTS=atlas.example.com,127.0.0.1,localhost
```

A request with another `Host` header gets 421, one that changes state from another origin gets 403. The proxy must therefore
pass the original `Host` header on.

Caddy does so by default:

```
atlas.example.com {
    reverse_proxy 127.0.0.1:7300
}
```

nginx, inside a `server` block with a certificate:

```nginx
location / {
    proxy_pass http://127.0.0.1:7300;
    proxy_set_header Host $host;
    proxy_read_timeout 130s;
}
```

The read timeout covers an answer written by Claude. Local answers take milliseconds.

## Shutdown and crashes

SIGTERM ends the server gracefully: open requests get up to 10 seconds, a running indexing job is stopped, its git process is
ended and its clone deleted. The job is then marked as failed and can be started again.

An index is written in one transaction. After a crash or a kill, the previous index of that repository is still there. At the next
start, leftover clones are removed. The test suite covers restart, SIGTERM during a clone and SIGKILL during indexing.

## Backup and restore

The data folder has `catalog.db` (the list of repositories), `repos/*.db` (one index each) and, unless `CODEATLAS_MODELS_DIR` says
otherwise, `models/`. An index contains the full source text of its repository, so a backup is as confidential as the code.

Stop the server first; SQLite files copied while they are written may be unusable.

```bash
tar -czf codeatlas-backup.tgz -C data catalog.db repos          # back up
mkdir -p data && tar -xzf codeatlas-backup.tgz -C data          # restore into an empty folder
```

With compose:

```bash
docker compose stop
docker run --rm -v codeatlas_codeatlas-data:/data -v "$PWD":/backup debian:stable-slim tar -czf /backup/codeatlas-backup.tgz -C /data .
docker compose start
```

Everything can also be rebuilt from the repositories by indexing them again, so losing a backup costs time, not information.

## Upgrade

1. Back up the data folder.
2. Get the new version, install the requirements and rebuild the web interface, or run `docker compose build --pull`.
3. Restart.
4. Choose "Read again" for each repository. An index made by an older extractor is read again in full; until then the old one
   keeps answering.

An index from before the history page has no commits until its repository is read again. There are no schema migrations yet. If a release changes the tables, its notes must say so, and the way forward is to delete
`repos/` and index again.

## The public site

`site/` is separate from the app and optional. `npm ci` in both `frontend` and `site`, then `npm run build` in `site`, writes static files to
`site/out`, which any web server or static host can serve. For a path below the domain, such as GitHub Pages, set `SITE_BASE=/codeatlas` for the
build. It has not been deployed so far. After a change of the analysis, index Redash and Flask again and run
`python site/scripts/data.py http://127.0.0.1:7300`, or the site shows old results.

## Before real use

This has run on one developer's machine only. Before other people depend on it:

- **Test the image on your platform.** It has been run on linux/arm64 only.
- **Decide who may see what.** There is one shared token and no user accounts. Whoever has it can read every indexed repository,
  add repositories and delete them.
- **Consider the git token.** With `CODEATLAS_GIT_TOKEN` set, every user of the server can index any repository which that token can
  read. Use a fine-grained, read-only token for exactly the repositories that all users may see.
- **Leave `CODEATLAS_LOCAL_ROOTS` empty** on a shared server.
- **Add rate limits in the proxy.** The server has none. Indexing runs one job at a time, so it cannot be multiplied, but requests can.
- **Encrypt the disk.** Indexes contain source code in readable form.
- **Think about Claude.** With `ANTHROPIC_API_KEY` set, excerpts of the indexed code are sent to Anthropic with each question. Check
  that your rules allow it, including data retention: the default model, Claude Opus 5.6, requires 30-day retention, and
  organisations with a zero-retention agreement need another model in `CODEATLAS_LLM_MODEL`. This path has only been tested against
  a simulated API.
- **Watch it.** The server logs warnings and errors to stderr and has no metrics endpoint.
- **Keep dependencies current.** Versions and base images are pinned, so security updates arrive only when you raise them.
