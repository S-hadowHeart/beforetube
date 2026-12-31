# Deploying BeforeTube

BeforeTube is a single Node.js process: an HTTP server that also serves the web
app, the JSON API, and the generated SEO files. There is **no `npm install` step,
no database server, and no external service** beyond YouTube's public endpoints.
Accounts, sessions, playlists, and caches live on local disk.

This guide covers running it in production with Docker or a plain Node host,
putting HTTPS in front, making the canonical/OG URLs point at your domain, and
protecting the data directory.

- [Quick local run](#quick-local-run)
- [Environment variables](#environment-variables)
- [Docker](#docker)
- [HTTPS with a reverse proxy](#https-with-a-reverse-proxy)
- [Render (Blueprint)](#render-blueprint)
- [Railway, Fly.io, and other container hosts](#railway-flyio-and-other-container-hosts)
- [VPS with systemd](#vps-with-systemd)
- [Data, persistence, and backups](#data-persistence-and-backups)
- [SEO checklist after deploying](#seo-checklist-after-deploying)
- [Upgrading](#upgrading)
- [Security notes](#security-notes)
- [Troubleshooting](#troubleshooting)

## Quick local run

Requires **Node.js 22.13 or newer** (Node 24 LTS recommended).

```bash
npm start                  # http://127.0.0.1:3001
HOST=0.0.0.0 PORT=3001 npm start
npm test                   # offline test suite, no network access
```

The defaults are `HOST=127.0.0.1`, `PORT=3001`, data in `./data/`.

## Environment variables

| Variable | Default | Used for |
| --- | --- | --- |
| `PORT` | `3001` | HTTP port to listen on. Most PaaS providers inject this. |
| `HOST` | `127.0.0.1` | Bind address. Use `0.0.0.0` in containers / on PaaS. Keep `127.0.0.1` behind a local reverse proxy. |
| `PUBLIC_URL` | derived from the request (`Host` / `X-Forwarded-Host`, `X-Forwarded-Proto`) | Public origin, e.g. `https://beforetube.example`. Used for canonical/Open Graph/Twitter URLs, JSON-LD, `robots.txt` (`Sitemap:`), `sitemap.xml`, `llms.txt`, and the `/download/...` release fallback. No trailing slash. |
| `SITE_URL` | — | Fallback alias for `PUBLIC_URL` (used only when `PUBLIC_URL` is unset). |
| `REPO_URL` | `https://github.com/S-hadowHeart/beforetube` | Source repository. Drives footer/repository links, the issue template URLs on the rendered pages, and the release-page fallback for APK downloads. Run `node scripts/configure-repo.mjs owner/repo` once before publishing to bake in your default. |
| `SECURE_COOKIES` | unset | Set to `1` when the site is served over HTTPS. Adds `; Secure` to the `bt_session` cookie. Not enabled by default so plain-HTTP local/LAN use keeps working. |
| `BEFORETUBE_DATA_DIR` | `<repo>/data` | Directory for `beforetube.db` (SQLite), `home.json`, and `cache.json`. In Docker this is `/app/data`. |

Notes:

- `PUBLIC_URL` is optional — the origin can be inferred per request — but setting
  it explicitly is strongly recommended in production so crawlers, social
  previews, and `robots.txt` always see the real HTTPS origin, even behind a
  proxy that does not forward headers consistently.
- `PUBLIC_URL` and `REPO_URL` are read at request time, so changing them only
  needs a restart, not a rebuild.
- `SITE_NAME` is not configurable; the brand is BeforeTube everywhere.

## Docker

The included [`Dockerfile`](../Dockerfile) is a small `node:24-bookworm-slim`
image that runs as the unprivileged `node` user and stores all state under
`/app/data`.

```bash
docker build -t beforetube .

docker run -d --name beforetube \
  -p 127.0.0.1:3001:3001 \
  -v beforetube-data:/app/data \
  -e PUBLIC_URL=https://beforetube.example \
  -e REPO_URL=https://github.com/you/beforetube \
  -e SECURE_COOKIES=1 \
  --restart unless-stopped \
  beforetube
```

- The container sets `HOST=0.0.0.0`, `PORT=3001`, and
  `BEFORETUBE_DATA_DIR=/app/data`; override `PORT` if your proxy expects another
  port.
- The named volume `beforetube-data` holds the database and caches. **Without a
  volume, accounts and libraries are lost when the container is recreated.**
- A `HEALTHCHECK` polls `/api/health`; `docker ps` shows `healthy` once ready.
- To serve the Android APK from your own instance at
  `/download/beforetube-android.apk`, mount a built `dist/` directory read-only:
  `-v "$PWD/dist:/app/dist:ro"`. Without it, the download route redirects to
  `${REPO_URL}/releases/latest`.

Compose example:

```yaml
services:
  beforetube:
    build: .
    restart: unless-stopped
    ports:
      - "127.0.0.1:3001:3001"
    volumes:
      - beforetube-data:/app/data
      - ./dist:/app/dist:ro   # optional: serve the APK locally
    environment:
      PUBLIC_URL: https://beforetube.example
      REPO_URL: https://github.com/you/beforetube
      SECURE_COOKIES: "1"
volumes:
  beforetube-data:
```

## HTTPS with a reverse proxy

PWA install, service workers, and secure cookies all want HTTPS. Put Caddy,
nginx, or your platform's edge proxy in front of BeforeTube and keep the Node
server bound to `127.0.0.1`.

### Caddy

```caddyfile
beforetube.example {
    encode zstd gzip
    reverse_proxy 127.0.0.1:3001
}
```

Caddy obtains certificates automatically and forwards `Host`
(`X-Forwarded-Host`) and `X-Forwarded-Proto`, so `PUBLIC_URL` is technically
optional — still set it for certainty.

### nginx

```nginx
server {
    listen 443 ssl http2;
    server_name beforetube.example;

    ssl_certificate     /etc/letsencrypt/live/beforetube.example/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/beforetube.example/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_read_timeout 120s;   # live YouTube lookups can take a few seconds
    }
}

server {
    listen 80;
    server_name beforetube.example;
    return 301 https://$host$request_uri;
}
```

Important: preserve the original `Host` header — the API's same-origin check
compares the browser's `Origin` header to `Host`. If nginx rewrites `Host` to
`127.0.0.1:3001`, sign-in, registration, and library mutations fail with
`403 BAD_ORIGIN`.

Set `SECURE_COOKIES=1` and `PUBLIC_URL=https://beforetube.example` on the Node
process when TLS terminates at the proxy.

## Render (Blueprint)

The repository includes [`render.yaml`](../render.yaml): a Docker web service
named `beforetube`, a 1 GB persistent disk mounted at `/app/data`, and
`healthCheckPath: /api/health`.

1. Push your fork to GitHub.
2. In the Render dashboard choose **New → Blueprint** and select the repository.
3. Fill in the two prompted variables:
   - `PUBLIC_URL` — `https://<service>.onrender.com` or your custom domain.
   - `REPO_URL` — `https://github.com/<you>/beforetube`.
4. Deploy. Render injects `PORT`; the container already sets `HOST=0.0.0.0`.

The disk survives deploys and restarts. Free instance types do not support
persistent disks — use a paid instance or a host that offers volumes.

## Railway, Fly.io, and other container hosts

Any host that builds a `Dockerfile`, injects `PORT`, and can mount a persistent
volume works. Checklist:

- **Build:** repository root `Dockerfile`.
- **Port:** use the platform-provided `PORT`. In the `Dockerfile`,
  `ENV PORT=3001` is only the fallback; injected variables win.
- **Health check:** `GET /api/health` → `200 {"ok":true,"cutoffDate":"2022-11-30"}`.
- **Volume:** mount at `/app/data` so `beforetube.db`, `home.json`, and
  `cache.json` persist.
- **Replicas:** keep it at **one** instance. Search sessions and channel cursors
  live in process memory, and SQLite is a single local file — there is no shared
  session store.
- **Environment:** `PUBLIC_URL=https://<your-domain>`, `REPO_URL=...`,
  `SECURE_COOKIES=1`.

Fly.io example `fly.toml` essentials:

```toml
app = "beforetube"
primary_region = "iad"

[build]
  dockerfile = "Dockerfile"

[env]
  HOST = "0.0.0.0"
  PORT = "3001"
  PUBLIC_URL = "https://beforetube.fly.dev"
  SECURE_COOKIES = "1"

[[mounts]]
  source = "beforetube_data"
  destination = "/app/data"

[http_service]
  internal_port = 3001
  force_https = true
  auto_stop_machines = "stop"
  min_machines_running = 1

[[http_service.checks]]
  interval = "30s"
  timeout = "5s"
  grace_period = "15s"
  method = "GET"
  path = "/api/health"
```

Create the volume once with `fly volumes create beforetube_data --size 1`, set
`REPO_URL` with `fly secrets set` or `[env]`, then `fly deploy`.

## VPS with systemd

Plain Node on a small VPS (Node 24 from NodeSource or a tarball), with Caddy or
nginx terminating TLS:

```ini
# /etc/systemd/system/beforetube.service
[Unit]
Description=BeforeTube
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=beforetube
Group=beforetube
WorkingDirectory=/opt/beforetube
ExecStart=/usr/bin/node server.js
Restart=on-failure
RestartSec=3

Environment=NODE_ENV=production
Environment=HOST=127.0.0.1
Environment=PORT=3001
Environment=PUBLIC_URL=https://beforetube.example
Environment=REPO_URL=https://github.com/you/beforetube
Environment=SECURE_COOKIES=1
Environment=BEFORETUBE_DATA_DIR=/var/lib/beforetube

# Hardening: the app only writes to its data directory.
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/beforetube

[Install]
WantedBy=multi-user.target
```

```bash
sudo useradd --system --home /var/lib/beforetube --shell /usr/sbin/nologin beforetube
sudo mkdir -p /var/lib/beforetube && sudo chown beforetube:beforetube /var/lib/beforetube
sudo cp -r server.js package.json src public scripts LICENSE /opt/beforetube/   # or git clone there
sudo systemctl daemon-reload && sudo systemctl enable --now beforetube
curl -s http://127.0.0.1:3001/api/health
```

Point Caddy/nginx at `127.0.0.1:3001` as shown above.

## Data, persistence, and backups

Everything BeforeTube stores lives in the data directory (`./data` by default,
`/app/data` in Docker):

| Path | What it is | Replaceable? |
| --- | --- | --- |
| `beforetube.db` (+ `-wal`, `-shm` while running) | Accounts, sessions, playlists, likes, history, subscriptions | **Back this up** — the only irreplaceable data |
| `home.json` | Prebuilt home feed seed | Yes, regenerated when missing/stale |
| `cache.json` | YouTube metadata cache | Yes, rebuilt on demand |

Backups:

- **Best:** take a consistent online snapshot with `VACUUM INTO` (or
  `sqlite3 data/beforetube.db ".backup backup.db"` if you have the sqlite3 CLI):
  ```bash
  node -e "new (require('node:sqlite').DatabaseSync)('data/beforetube.db').exec(\"VACUUM INTO 'data/backup.db'\")"
  docker exec beforetube node -e "new (require('node:sqlite').DatabaseSync)('/app/data/beforetube.db').exec(\"VACUUM INTO '/app/data/backup.db'\")"
  docker cp beforetube:/app/data/backup.db ./beforetube-backup.db
  ```
  Then copy `backup.db` off the machine.
- **Simple:** stop the process/container, then copy `beforetube.db` together
  with its `-wal`/`-shm` files. Copying only the `.db` while the WAL has
  uncheckpointed writes can lose recent accounts.
- There is no built-in schedule or export UI. Set up a cron job or hosting
  snapshot for the volume.

Notes:

- Sessions are stored hashed in the database and expire after 30 days.
- Account passwords are `scrypt`-hashed with per-user salts. Library data and
  usernames are **not** encrypted at rest; protect the volume and backups.
- To reset everything, stop the server and delete the data directory. Users
  lose accounts and libraries; nothing is stored anywhere else.
- There is no cross-instance sync. Two deployments are two separate archives.

## SEO checklist after deploying

1. Set `PUBLIC_URL` to the exact HTTPS origin (no trailing slash) and restart.
2. Set `REPO_URL` (or run `node scripts/configure-repo.mjs you/beforetube`
   before committing) so footer, issue, and release links point at your repo.
3. Verify the generated crawl files show your origin:
   ```bash
   curl -s https://beforetube.example/robots.txt
   curl -s https://beforetube.example/sitemap.xml | head -20
   curl -s https://beforetube.example/llms.txt | head -20
   ```
4. Confirm canonical/OG tags resolve to your domain:
   ```bash
   curl -s https://beforetube.example/about | grep -E 'canonical|og:url|og:image'
   ```
5. Submit `https://beforetube.example/sitemap.xml` in Google Search Console and
   Bing Webmaster Tools.
6. Optionally validate the home page and `/android` with the
   [Schema Markup Validator](https://validator.schema.org/) and a social preview
   debugger (Open Graph / Twitter cards use `/og-image.png`).
7. Service worker caveat: `public/sw.js` precaches the app shell. After editing
   any shell asset, bump `VERSION` in `public/sw.js` so installed PWAs refresh
   their cache. The new pages (`/about`, `/android`, `/privacy`) are already part
   of the `2.0.3` shell.

## Upgrading

- Pull the new source (or rebuild the image) and restart. Database migrations
  run automatically when the store opens.
- Keep the data directory/volume across upgrades.
- On Render/Railway/Fly, redeploy the same service with the disk still attached.
- Android APK upgrades must be signed with the same release keystore; see
  [ANDROID.md](ANDROID.md).

## Security notes

- **Single origin, same-origin writes.** Mutating API calls require
  `Content-Type: application/json`, a JSON body, and a same-origin `Origin`
  (when present). If you front the app with a proxy, forward the original
  `Host` header (see nginx note above).
- **Public exposure.** Anyone who can reach the site can browse public YouTube
  metadata and register a local account. There is no admin panel, no email, and
  no password recovery. If you want a private instance, restrict access at the
  proxy or network level.
- **No built-in rate limiter.** Heavy traffic will also be slowed by YouTube's
  own throttling; put CDN/rate limiting in front if you expect abuse.
- **Report vulnerabilities privately** as described in
  [SECURITY.md](../SECURITY.md), especially anything that bypasses the
  `2022-11-30` cutoff.

## Troubleshooting

| Symptom | Likely cause / fix |
| --- | --- |
| `403 BAD_ORIGIN` on sign-in or library changes | Proxy rewrote `Host`; forward the original `Host` header or access the app on its own origin. |
| Canonical/OG URLs or sitemap show `http://127.0.0.1:3001` | `PUBLIC_URL` is unset and the request's Host header is local. Set `PUBLIC_URL` to the public HTTPS origin. |
| Data disappears after redeploying | No persistent volume mounted at the data directory (`/app/data` in Docker). |
| `/download/beforetube-android.apk` redirects to GitHub | No `dist/beforetube-android.apk` in the instance. Mount `dist/` or upload the APK to a GitHub release. |
| Home feed empty on first load | YouTube unreachable or slow from the host; retry, or run `npm run refresh-home` locally to generate `data/home.json`. |
| Login lost after browser restart over HTTPS | Set `SECURE_COOKIES=1` only when actually on HTTPS; check the proxy forwards cookies. |
| PWA install prompt does not appear | Site must be HTTPS (or `localhost`), manifest + icons + service worker must load. See [Android & PWA install](ANDROID.md). |
