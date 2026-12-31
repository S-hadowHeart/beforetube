# BeforeTube

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js 22.13+](https://img.shields.io/badge/node-%E2%89%A522.13-3c873a.svg)](package.json)
[![Zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](#run-it)
[![PWA ready](https://img.shields.io/badge/PWA-installable-5a0fc8.svg)](#install-options)
[![Android APK](https://img.shields.io/badge/Android-self--contained%20APK-3ddc84.svg)](https://github.com/S-hadowHeart/beforetube/releases/latest)
[![Static overview](https://img.shields.io/badge/overview-GitHub%20Pages-222.svg)](https://s-hadowheart.github.io/beforetube/)

**A YouTube-style archive with one hard rule: every video shown or played must be
verified as published strictly before November 30, 2022.** Not in the home feed,
not in search, not on channel pages, not in related videos, not in playlists,
not through the bundled Android app, and not through a direct watch link.
Videos published on or after that date — or whose date cannot be verified — never
reach the player.

<img src="public/media/screenshot-home.png" alt="BeforeTube home feed showing date-verified pre-cutoff videos" width="800">

BeforeTube is a complete, self-hostable alternative front end for YouTube's
archive: home feed, live search, channel pages, a persistent YouTube-style
player with miniplayer, local accounts, playlists, Watch later, likes, history,
subscriptions, an installable PWA, and a self-contained Android app. It is built
with **Node.js built-ins only — zero npm dependencies, no build step, no API key,
no tracking, no ads.** Accounts and libraries live in a local SQLite database via
`node:sqlite`.

## Contents

- [Run it](#run-it)
- [Install options](#install-options)
- [What's inside](#whats-inside)
- [How the cutoff is enforced](#how-the-cutoff-is-enforced)
- [Accounts & storage](#accounts--storage)
- [API](#api)
- [SEO, PWA, and standalone pages](#seo-pwa-and-standalone-pages)
- [Android app](#android-app)
- [Deploying](#deploying)
- [Project layout](#project-layout)
- [Tests](#tests)
- [Launching & discoverability](#launching--discoverability)
- [Contributing, security, license](#contributing-security-license)
- [Notes & limits](#notes--limits)

## Run it

Requires **Node.js 22.13 or newer** (Node 24 LTS recommended; tested on Node 26).

```bash
git clone https://github.com/S-hadowHeart/beforetube.git
cd beforetube
npm test        # offline test suite, no network access
npm start       # http://localhost:3001
```

Nothing to install — there is no `node_modules`. By default the server binds
`127.0.0.1:3001` and keeps its data in `./data/`. Open the printed
`http://localhost:3001` URL: plain browser navigations to `127.0.0.1` are
redirected to `localhost` because YouTube's embedded player rejects the bare
loopback IP as a page origin.

```bash
PORT=4000 HOST=0.0.0.0 npm start   # custom port / listen on all interfaces
npm run dev                        # node --watch server.js
npm run refresh-home               # rebuild the home feed in data/home.json
```

First page load uses `data/home.json` when present and refreshes it in the
background from live, date-verified YouTube data. If `data/home.json` is missing
or stale, the server builds and caches it automatically on the first request
(`npm run refresh-home` does the same ahead of time). The file is generated and
gitignored; if it exists when you build the Android app, it is bundled into the
APK as a first-run seed.

## Install options

| Option | Best for | Needs hosting? | Install warnings? |
| --- | --- | --- | --- |
| **Run locally / self-host** | Trying it, privacy, hacking on it | No (local) / yes (public) | None |
| **Installable PWA** | Phones, tablets, desktops | HTTPS deployment of your instance | None — browser install prompt |
| **Self-contained Android APK** | Android users without a hosted instance | No — bundles its own server | Yes: Android's standard "unknown app" / Play Protect warning |
| **Obtainium** | Tracking APK releases outside the app (optional) | No | Same sideload prompt once |
| **In-app updater** | Updating the APK from 2.0.3 onward | No | One Android install confirmation per update |
| **Google Play** | — | — | Not listed; see [Android docs](docs/ANDROID.md#publishing-checklist) |

- **PWA:** open your HTTPS deployment (or `http://localhost:3001` locally) in
  Chrome/Edge/Safari, then use the **Install app** button in BeforeTube's top bar
  or the browser's "Install app / Add to Home Screen" menu. The app shell and
  `/about`, `/android`, `/privacy` work offline; API calls and videos need the
  network.
- **Android APK:** download `beforetube-android.apk` from
  [GitHub Releases](https://github.com/S-hadowHeart/beforetube/releases/latest), or use
  the **Download APK** button on `/android` when the server has `dist/` mounted.
  Verify against the published `.sha256` file. Built without Gradle; checked
  statically (signature, manifest, alignment, size) and runtime-tested on an
  Android 15 emulator (API 35, x86_64 test build of the same sources — launch,
  on-device server, watch page, persistence, `403 AFTER_CUTOFF`, native media
  controls with background/screen-off playback, and the in-app updater:
  GitHub check, on-device download, SHA-256 verification, Android installer
  confirmation, and an in-place upgrade that kept the account and library).
  Once 2.0.3+ is installed, **Update app** in the menu downloads, verifies, and
  hands new releases to Android's installer without a browser or file manager;
  the first update asks for "Install unknown apps" for BeforeTube and Android
  always asks to confirm the install. Built-in install guide: `/android` page
  and [docs/ANDROID.md](docs/ANDROID.md).
- If you host BeforeTube somewhere public, set `PUBLIC_URL` to that origin so
  the app's install button, canonical URLs, and Open Graph tags point at it
  (see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)).

## What's inside

- **Home feed** — date-verified, most-viewed picks across ten categories,
  category chips, a "Surprise me" random verified pick, and "Show more".
- **Live search** — type any query (or press `/`). The server searches YouTube
  live, date-checks each candidate server-side, and returns only pre-cutoff
  results. Sort by relevance, view count, or rating, and continue with "Show
  more".
- **Channels tab** — search YouTube for channels, then open a channel page to
  walk its uploads from oldest toward newest. Every upload is date-verified; the
  walk stops at the first verified upload on or after the cutoff or a live
  broadcast. Unverifiable uploads are skipped. "Show more videos" continues the
  walk.
- **Watch page** — the YouTube IFrame embed is only mounted after the server
  verifies the video. Shows channel link, verified publish date, views,
  expandable description, Like / Save / Share, and related pre-cutoff videos.
- **Persistent player** — one app-level player survives navigation. Route
  changes shrink it into the corner miniplayer; returning to the watch page
  expands it. Custom controls: play/pause, next, seek bar with buffer, volume,
  captions, playback speed, miniplayer, theater mode, fullscreen, end-screen
  overlay with autoplay countdown, and keyboard shortcuts. On the web it
  publishes metadata and play/pause/seek/next handlers through the browser Media
  Session API where available; the Android APK adds native system media controls
  and background/screen-off playback.
- **Local accounts** — register/sign in with a username and password, stored
  only on your machine. No email, no OAuth, no Google login. The signed-in
  account keeps playlists, likes, history, and subscriptions in
  `data/beforetube.db`.
- **Guest library** — without an account, everything is saved in this browser.
  Guest saves are merged into the account on sign-in or registration, and the
  guest storage keys are cleared only after a successful merge.
- **Library** — Watch later, Liked videos, History (with resume position /
  progress bars), Subscriptions, and custom playlists. All saved IDs are
  re-checked against the cutoff before display; blocked or unavailable videos are
  filtered out fail-closed.
- **Playlists** — create, rename, delete, add/remove videos, and reorder with
  up/down controls. "Watch later" is the default playlist. Playlists are also
  reachable from the sidebar and the Save modal.
- **Subscriptions** — follow channels from watch pages, channel pages, or
  channel search results; unfollow from the Subscriptions page or any follow
  button.
- **Installable PWA** — web app manifest, maskable icons, shortcuts, offline app
  shell via a service worker, and an in-app install button on the app shell
  plus `/about` and `/android`. Never caches API responses or downloads.
- **Standalone pages** — `/about` (how it works, install, FAQ), `/android`
  (PWA vs APK install guide, verification steps), `/privacy` (plain-language
  policy: no analytics, no ads, local data). All share one stylesheet and carry
  their own canonical/OG/JSON-LD metadata.
- **SEO & discovery** — per-page titles/descriptions, Open Graph/Twitter cards
  with a generated 1200×630 image, JSON-LD (`WebSite`, `WebApplication`,
  `SoftwareApplication`, `FAQPage`, breadcrumbs), `robots.txt`, `sitemap.xml`,
  `llms.txt`, clean URLs, and `_` token rendering for any domain.
- **Self-contained Android app** — WebView shell + JNI bridge + bundled Node.js
  runtime (`libnode.so`) + this exact server and web app, built without Gradle
  or Android Studio. See [Android app](#android-app).
- **Help modal** (`?` key) and an About page explaining the cutoff, shortcuts,
  and privacy.

### Player keyboard shortcuts

Shortcuts are ignored while typing in an input or when a modal is open, and are
listed in the app's `?` help modal.

| Keys | Action |
| --- | --- |
| `Space`, `K` | Play / pause |
| `J` / `L` | Step back / forward 10 seconds |
| `←` / `→` | Step back / forward 5 seconds |
| `↑` / `↓` | Volume up / down |
| `0`–`9` | Jump to 0%–90% of the video |
| `M` | Mute / unmute |
| `F` | Fullscreen on / off |
| `T` | Theater mode on / off |
| `I` | Enter / exit the miniplayer |
| `C` | Captions on / off (when available) |
| `<` / `>` | Playback speed down / up (`Shift` + comma / period) |
| `Esc` | Exit fullscreen, close a menu/modal, or expand the miniplayer |
| `/` | Focus the search bar |
| `?` | Open the shortcut list |

## How the cutoff is enforced

Cutoff constant: `2022-11-30` (exclusive). `src/catalog.js` owns the rule:

```js
meta.date < '2022-11-30' && !meta.liveNow && !meta.unavailable
```

- **Publish date, not upload heuristics.** The real publish date is read from
  YouTube metadata (`publishDate`, falling back to `uploadDate`), reduced to its
  calendar date, and compared against `2022-11-30` as a strict date string.
  November 29 and earlier pass; November 30 and later fail.
- **Fail closed.** Unavailable, private, removed, live-now, or undated videos are
  rejected. There is no "probably old enough" fallback.
- **Enforced on every surface:**
  - `/api/home` and category feeds are rebuilt from verified metadata and
    re-filtered on request.
  - `/api/search` date-checks candidates before returning them, with a cheap
    relative-age pre-filter and a 45-minute search session cursor.
  - `/api/video/:id` and `/api/related` return `403`/`404` block errors and the
    client mounts no embed.
  - `/api/videos?ids=` re-verifies every library lookup; Watch later, Liked,
    History, playlists, and any library UI only render verified videos.
  - `/api/channel/:id` walks uploads oldest-first and stops at the first verified
    on/after-cutoff upload or live broadcast. A channel with no verified
    pre-cutoff uploads shows an empty state.
  - The Android app runs this same server on-device; there is no second
    client-side code path that could skip the check.
- **Room for today's metadata, not today's videos.** Titles, descriptions, view
  counts, channel banners, and thumbnails come from YouTube as they exist now;
  channel pages and comments are not part of the archive.

## Accounts & storage

- **Database:** `data/beforetube.db` (SQLite, WAL mode; runtime files are
  gitignored). Tables cover users, sessions, playlists, playlist items, likes,
  history, and subscriptions.
- **Passwords:** hashed with `scrypt` (N=16384, r=8, p=1) plus a random per-user
  salt. Plaintext is never stored or logged.
- **Sessions:** random 256-bit tokens. Only a SHA-256 hash of each token is
  stored server-side; the raw token is sent in an `HttpOnly; SameSite=Lax`
  cookie named `bt_session` (30-day expiry). Set `SECURE_COOKIES=1` behind HTTPS.
- **Request protection:** cookie-setting and mutating routes require same-origin
  requests and JSON bodies. Invalid origins return `403 BAD_ORIGIN`;
  missing/expired sessions on library routes return `401 AUTH_REQUIRED`.
- **Guest storage:** `beforetube.v2.*` keys in `localStorage` hold guest Watch
  later, custom playlists, liked videos, history, and subscriptions. Signing out
  returns to guest mode; guest data is never mixed into another account unless
  that account signs in in the same browser.
- **Import merge:** on sign-in/registration (and at boot if guest data is still
  pending), the client calls `POST /api/library/import` with guest data. The
  server unions video IDs, unions likes/subscriptions, keeps the newer history
  entry per video, and creates missing custom playlists or appends to same-named
  ones. Guest keys are cleared only if the import succeeds; otherwise they remain
  for a retry.
- **Autoplay preference:** stored per browser under `beforetube.autoplay.v2`.
- **Data directory override:** `BEFORETUBE_DATA_DIR` relocates `beforetube.db`,
  `home.json`, and `cache.json` (used by the Docker image and Android app).

## API

All responses are JSON. Errors use the shape
`{ "error": { "code", "message", ...details } }`. Public GET routes accept `HEAD`
too. Mutations require a JSON body (`Content-Type: application/json`) and
same-origin headers.

### Public

| Endpoint | Purpose |
| --- | --- |
| `GET /api/health` | `{ ok: true, cutoffDate }` |
| `GET /api/config` | Cutoff constants and public category list |
| `GET /api/home` | Verified home feed (`all` + `categories`) |
| `GET /api/random` | One random verified video for "Surprise me" |
| `GET /api/search?q=&sort=` | Live video search. `sort` = `relevance` (default), `views`, `rating`. Returns `{ videos, nextCursor, stats: { scanned, filtered, found } }` |
| `GET /api/search?cursor=…` | Next page of the same search (`410 SEARCH_EXPIRED` if unknown/expired) |
| `GET /api/search/channels?q=` | Live channel search; returns `{ channels, nextCursor, stats: { checked } }` |
| `GET /api/search/channels?cursor=…` | Next page of channel results (`410 SEARCH_EXPIRED`) |
| `GET /api/channel/:id` (or `/api/channel?id=`) | Verified oldest→newest channel walk: `{ status, channel, videos, nextCursor, stopped, stopReason, exhausted, oldestApplied, stats }`. `400 INVALID_CHANNEL_ID`, `404 CHANNEL_NOT_FOUND` |
| `GET /api/channel?cursor=…` | Continue the channel walk (`410 CHANNEL_EXPIRED`) |
| `GET /api/video/:id` | Verified metadata for one video. `200 { video, cutoffDate, cutoffLabel }`; block errors: `400 INVALID_VIDEO_ID`, `403 AFTER_CUTOFF`, `403 LIVE_NOW`, `404 UNAVAILABLE` |
| `GET /api/related?id=` | Related verified videos for a verified source video |
| `GET /api/videos?ids=a,b,c` | Filter up to 100 IDs down to verified pre-cutoff videos (used by every library page) |

### Auth (cookie `bt_session`)

| Endpoint | Purpose |
| --- | --- |
| `GET /api/auth/me` | `{ user }` for the current session, or `{ user: null }` |
| `POST /api/auth/register` | Body `{ username, password, displayName? }` → `201 { user, library }`, sets cookie |
| `POST /api/auth/login` | Body `{ username, password }` → `200 { user, library }`, sets cookie; `401 INVALID_CREDENTIALS` |
| `POST /api/auth/logout` | Deletes the session and clears the cookie → `{ ok: true }` |

### Library (session required)

| Endpoint | Purpose |
| --- | --- |
| `GET /api/library` | Full library: `{ library: { playlists, liked, history, subscriptions } }` |
| `POST /api/library/import` | Merge guest data: `{ watchLater, liked, history, subscriptions, playlists }` → `{ library }` |
| `POST /api/playlists` | Create a custom playlist, body `{ name }` → `201 { library }` |
| `PATCH /api/playlists/:id` | Rename custom playlist, body `{ name }` → `{ library }` |
| `DELETE /api/playlists/:id` | Delete custom playlist → `{ library }` |
| `POST /api/playlists/:id/items` | Add video, body `{ videoId }` → `{ library }` |
| `DELETE /api/playlists/:id/items/:videoId` | Remove video → `{ library }` |
| `PUT /api/playlists/:id/order` | Reorder all items, body `{ videoIds: [...] }` → `{ library }` |
| `POST /api/likes` | Body `{ videoId, liked: true\|false }` → `{ library }` |
| `POST /api/history` | Upsert progress, body `{ videoId, position?, duration? }` → `{ library }` |
| `DELETE /api/history` | Clear history → `{ library }` |
| `POST /api/subscriptions` | Follow channel, body `{ channelId, title, avatarUrl? }` → `{ library }` |
| `DELETE /api/subscriptions/:channelId` | Unfollow channel → `{ library }` |

Use `watch-later` as the playlist ID for the default Watch later list; custom
playlists use their numeric ID from `GET /api/library`.

Quick checks:

```bash
curl -s http://localhost:3001/api/health
curl -s 'http://localhost:3001/api/search?q=lofi%20hip%20hop' | head -c 400
curl -s 'http://localhost:3001/api/channel/UCSJ4gkVC6NrvII8umztf0Ow' | head -c 400
```

## SEO, PWA, and standalone pages

Everything is domain-agnostic: HTML pages contain placeholder tokens
(`{{SITE_URL}}`, `{{REPO_URL}}`, `{{RELEASES_URL}}`, `{{ISSUES_URL}}`) that the
server replaces on every HTML response from `PUBLIC_URL` (or the request's
host/proxy headers) and `REPO_URL`.

| Route | What it serves |
| --- | --- |
| `/` | App shell: meta/OG/Twitter tags, JSON-LD (`WebSite`, `Organization`, `WebApplication`), install button, noscript/SEO fallback content, service-worker registration |
| `/about` | Standalone page: how the cutoff works, features, install options, screenshots gallery, open-source section, FAQ, JSON-LD (`AboutPage`, `BreadcrumbList`, `FAQPage`) |
| `/android` | Android install landing: PWA option + APK download card, checksum link, sideload/Play Protect steps, PWA-vs-APK comparison, FAQ, JSON-LD (`SoftwareApplication`) |
| `/privacy` | Plain-language privacy policy: no analytics/ads/tracking, what is stored locally, cookies, logs/hosting caveats, rights, contact |
| `/manifest.webmanifest` | PWA manifest: name, colors, maskable + any icons, shortcuts, screenshots |
| `/sw.js` | Service worker (v2.0.3): precaches the app shell + standalone pages/styles; never caches `/api/` or `/download/`; offline navigation fallback |
| `/robots.txt` | Allows `/`, disallows `/api/` and `/download/`, points to the sitemap |
| `/sitemap.xml` | The four public pages with `lastmod`, `changefreq`, `priority` |
| `/llms.txt` | Markdown site guide for LLM crawlers (project summary, pages, API, install links) |
| `/favicon.ico`, `/favicon.svg`, `/icons/*`, `/og-image.png`, `/media/screenshot-*.png` | Brand, social-preview, and screenshot assets |

Convenience behavior:

- Clean URLs: `/about/` → `301` `/about`; `/index.html` → `301` `/`.
- `/download/beforetube-android.apk` serves `dist/beforetube-android.apk` when
  present (attachment download), otherwise `302` to `${REPO_URL}/releases/latest`.
- `/download/beforetube-android.apk.sha256` computes the SHA-256 of the local
  APK at request time, or returns `404` when there is no local build.
- HTML is sent `Cache-Control: no-cache`; `sw.js` is served with
  `Service-Worker-Allowed: /`.

Before publishing, configure your own URLs:

```bash
node scripts/configure-repo.mjs your-name/beforetube   # bakes in your repo links
PUBLIC_URL=https://beforetube.example REPO_URL=https://github.com/your-name/beforetube npm start
```

`scripts/build-brand-assets.mjs` rebuilds icons, favicons, and `og-image.png`
(macOS `sips`); generated files are committed so other platforms don't need to.

## Android app

The Android build is a small native shell that runs **this same server and web
app on the phone**:

- `android/app/java/.../MainActivity.java` — WebView + native loading/error
  screens. On launch it extracts the bundled web app into app-private storage,
  starts Node on `127.0.0.1:47821`, polls `http://127.0.0.1:47821/api/health`,
  then loads the app from `http://localhost:47821/`. The WebView uses
  `localhost` (which resolves to the same loopback server) because YouTube's
  embedded player rejects the bare `127.0.0.1` IP as a page origin. External
  links open in the system browser; fullscreen video and back navigation are
  handled.
- `android/app/java/.../AndroidMediaControls.java` — native `MediaSession` and
  `MediaStyle` notification built from the web player's state, with artwork,
  seek bar, play/pause, next, and Close. It manages the playback foreground
  service and a partial wake lock, and maps notification buttons, media-session
  commands, and headset/Bluetooth key events back to the web player.
- `android/app/java/.../PlaybackService.java` and `MediaActionReceiver.java` —
  non-exported foreground service (`mediaPlayback`, reusing the media
  notification) that keeps the process alive while a video is loaded, and a
  non-exported receiver for the notification action buttons.
- `android/app/java/.../AppUpdater.java` and `UpdateInstallReceiver.java` —
  in-app updater. Checks `api.github.com/repos/S-hadowHeart/beforetube/releases/latest`
  (assets `beforetube-android.apk` + `beforetube-android.apk.sha256`, download
  URLs restricted to the repo's GitHub Releases path, drafts/prereleases
  skipped), downloads into `cacheDir/updates/`, verifies SHA-256 while
  streaming and again on disk, then commits a `PackageInstaller` session whose
  `PendingIntent` targets the non-exported receiver. The receiver shows
  Android's install confirmation (the system always requires one) and reports
  the result back. The JS bridge (`getUpdateState`, `checkForAppUpdate`,
  `downloadAppUpdate`, `cancelAppUpdate`, `openInstallPermission`) and shared
  `public/js/android-update.js` module drive the account-menu **Update app**
  entry, the sidebar version button, the update modal, and the `/android` page
  card when opened inside the APK. Auto-checks at most every 12 hours and
  notifies once per version. From version 2.0.3 the first update asks for
  "Install unknown apps" for BeforeTube and resumes automatically after the
  toggle is enabled.
- **Background and screen-off playback** — while a video is loaded,
  `MainActivity` keeps the WebView's page visibility active when the Activity is
  backgrounded and the service/wake lock keep audio playing with the screen off.
  Pausing releases the wake lock; Close (or closing the player) stops the
  service, cancels the notification, clears the media session, and restores
  normal WebView visibility.
- `android/app/cpp/native-lib.cpp` — JNI bridge (`startNode`) that sets
  `BEFORETUBE_DATA_DIR`, `HOST=127.0.0.1`, `PORT=47821`, `TMPDIR`, and calls
  `node::Start()`.
- `libnode.so` — Node.js 24.24.0 built for Android by
  [nodejs-mobile](https://github.com/digidem/nodejs-mobile/releases/tag/v24.24.0-0),
  plus the NDK's `libc++_shared.so` and the JNI bridge.
- The web/shell assets are copied from `server.js`, `package.json`, `src/`, and
  `public/` at build time, so the APK always ships the same cutoff enforcement.
  If `data/home.json` exists at build time it is bundled as a first-run seed.
- Package `com.beforetube.app`, minSdk 24 (Android 7.0), targetSdk 35,
  `arm64-v8a`, release APK ≈ 25 MB. Permissions: `INTERNET`,
  `ACCESS_NETWORK_STATE`, `WAKE_LOCK`, `FOREGROUND_SERVICE`, and
  `FOREGROUND_SERVICE_MEDIA_PLAYBACK` — normal permissions with no runtime
  prompt — plus `REQUEST_INSTALL_PACKAGES`, Android's special "Install unknown
  apps" access, used only to hand a verified update to the system package
  installer (granted once in Settings; Android still asks to confirm every
  install). Cleartext HTTP is allowed only to `127.0.0.1`/`localhost`.
- Accounts and libraries live in the app's private storage (`filesDir/data/`),
  persist across app updates (including in-app updates — same package and
  signing key, higher `versionCode`), and are removed on uninstall.

Build it yourself without Gradle or Android Studio:

```bash
JAVA_HOME=/path/to/jdk17 ANDROID_HOME=/path/to/android-sdk npm run android:build
# → dist/beforetube-android.apk + dist/beforetube-android.apk.sha256
```

The script needs JDK 17+, Android SDK `platforms;android-35`,
`build-tools;35.0.1`, `ndk;27.2.12479018`, and `zip`/`unzip`. It downloads the
nodejs-mobile runtime once into `.cache/`, verifies its checksum, and creates a
release signing key at `android/keystore/release.keystore` on first build (both
gitignored — **back up the keystore**; updates must be signed with the same key).
See [android/README.md](android/README.md) for every environment override and
[docs/ANDROID.md](docs/ANDROID.md) for the user install guide, Play Protect
explanation, in-app updater architecture, emulator testing, and publishing
checklist (GitHub releases, Obtainium, IzzyOnDroid, F-Droid, Play Store
constraints).

## Deploying

- **Docker:** `docker build -t beforetube . && docker run -d -p 3001:3001 -v beforetube-data:/app/data -e PUBLIC_URL=https://your.domain beforetube`
- **Render:** the repo ships [`render.yaml`](render.yaml) — a Docker web service
  with a persistent disk and health check.
- **Any PaaS / VPS / Fly.io / Railway:** one process, persistent volume at the
  data directory, HTTPS in front, `PUBLIC_URL`, `REPO_URL`, `SECURE_COOKIES=1`.
- **Static overview (GitHub Pages):** <https://s-hadowheart.github.io/beforetube/>
  hosts the landing page plus About / Android / Privacy, built from `site/` by
  `npm run pages:build` and published to the `gh-pages` branch. GitHub Pages
  only serves static files, so the live app still needs the Node server above
  (or use the Android APK).
- **Env vars:** `PORT`, `HOST`, `PUBLIC_URL` (alias `SITE_URL`), `REPO_URL`,
  `SECURE_COOKIES`, `BEFORETUBE_DATA_DIR`.
- Serve the APK from your instance by placing it at
  `dist/beforetube-android.apk` (or mounting `dist/` into `/app/dist`) — the
  `/android` page and `/download/...` routes pick it up automatically.

Full instructions, reverse-proxy configs, backups, SEO checks, and
troubleshooting: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Project layout

```
server.js                 HTTP server, static/SEO routes, API, auth/session cookies, downloads
src/youtube.js            YouTube client, parsers, publish-date extraction, HTML fallback
src/catalog.js            Cutoff rule, metadata cache, search sessions, home, related, random
src/channels.js           Channel archive walks, channel search sessions, TTL cursors
src/store.js              Local accounts, sessions, SQLite library (node:sqlite)
src/site.js               URL/origin config, template tokens, robots.txt, sitemap.xml, llms.txt
public/
  index.html              App shell (meta/OG/JSON-LD, topbar + account mount, sidebar, main)
  about.html              Standalone About page
  android.html            Standalone Android install page (PWA + APK)
  privacy.html            Privacy policy page
  manifest.webmanifest    PWA manifest
  sw.js                   Service worker (app shell precache, offline fallback)
  favicon.ico, favicon.svg, og-image.png, icons/, media/
  css/base.css            Tokens, shell, sidebar, buttons, chips, toasts, skeletons
  css/pages.css           Hero, cards, results, watch page, library, about, states
  css/v2.css              Persistent/mini player, accounts, modals, channels, playlists, PWA UI
  css/site.css            Styles for the standalone About/Android/Privacy pages
  js/app.js               Hash router, auth, guest/account library, PWA install, home, search
  js/player.js            App-level persistent YouTube player: controls, mini, theater, end screen
  js/watch.js             Watch page validation, metadata, description, related list
  js/channel.js           Channel page header, About, verified archive walk, Show more
  js/ui.js                Cards, result rows, related items, channel cards, skeletons
  js/templates.js         About, search landing, empty/404 panels, auth/save/help/install modals
  js/site.js              PWA install/service-worker helper for the standalone pages
  js/icons.js             Inline SVG icon set
  js/utils.js             Escaping, formatting, thumbnails, avatar fallback, fetch helper
data/
  .gitkeep                Keeps the empty data directory in git
  home.json               Generated, date-verified home feed seed (gitignored; optional)
  beforetube.db*, cache.json   Runtime state (created automatically, gitignored)
site/
  index.html              Landing page source for the GitHub Pages static overview
  pages.css               Extra styles appended to site.css for the Pages build
scripts/
  build-brand-assets.mjs  Regenerates icons, favicons, og-image.png (macOS sips)
  build-pages.mjs         Builds the static GitHub Pages overview into .cache/pages
  configure-repo.mjs      Replaces the placeholder repo slug with your own
  build-android.mjs       Gradle-free APK build (aapt2, javac, d8, clang, apksigner)
  refresh-home.js         Rebuilds data/home.json from live verified YouTube data
android/                  Native Android shell source (Java + JNI + manifest/res)
tests/
  cutoff.test.js          Cutoff rule, ID/query validation, card/detail metadata
  youtube.test.js         Channel profile, upload, continuation, and channel search parsers
  store.test.js           Accounts, hashing, sessions, playlists, likes, history, subs, import
  channels.test.js        Channel IDs, cutoff re-export, cursor/session rejection
  site.test.js            robots, sitemap, llms, token rendering, origin/link config
docs/
  DEPLOYMENT.md           Docker, Render, proxies, backups, env vars, troubleshooting
  ANDROID.md              Install, media controls, verification, building, testing, publishing the APK
  LAUNCH.md               Launch kit: channel rules, ready-to-post copy, release checklist
  ci-workflow.yml         GitHub Actions CI definition (enable at .github/workflows/ci.yml)
Dockerfile, .dockerignore, render.yaml
.github/                  Issue templates, PR template
```

## Tests

```bash
npm test
```

The suite uses `node --test` with no dependencies and no network access
(**38 tests**). It covers the strict date cutoff (Nov 29 passes, Nov 30 fails,
missing/undated/live fail closed), ID validation, YouTube channel/search parser
fixtures, account validation and scrypt hashing, session hash storage and
revocation, playlist CRUD/reorder errors, likes/history/subscriptions,
guest→account merge semantics, channel cursor rejection, player error messages
(including error 153 loopback hints), media-control payload mapping for Android
and browser MediaSession, loopback→localhost navigation redirects, release
version consistency across package/Android/PWA/docs, and the SEO/crawl outputs
(robots, sitemap, llms, template tokens, escaped XML, validated origins and
links).

## Launching & discoverability

Open-sourcing the code is not enough — people have to find it. The repo ships
what maintainers and directories expect: README with screenshots and badges,
MIT license, contributing guide, code of conduct, security policy, issue/PR
templates, a CI workflow template (`docs/ci-workflow.yml`), tagged releases, a
static GitHub Pages overview, a landing page (`/`), an Android install page
with checksum, and crawl files. See [docs/LAUNCH.md](docs/LAUNCH.md) for:

- GitHub repository setup checklist (topics, description, social preview,
  release assets, pinned links).
- Platform-specific posting rules and ready-to-post copy for Show HN, Reddit,
  DEV Community, Product Hunt, self-hosted communities, Obtainium, IzzyOnDroid,
  and F-Droid.
- What only the repository owner can do (push, domain, hosting, store accounts).

## Contributing, security, license

Contributions are welcome — bugs, extraction fixes, accessibility, docs, and
launch help. Start with [CONTRIBUTING.md](CONTRIBUTING.md) and the
[Code of Conduct](CODE_OF_CONDUCT.md).

- The one invariant: every displayed or played video must be verified as
  published strictly before `2022-11-30`; unverifiable videos fail closed.
- Keep the web app/server at zero npm dependencies and keep `npm test` offline.
- **Do not open a public issue for cutoff bypasses or security bugs.** Follow
  [SECURITY.md](SECURITY.md) to report privately.
- Licensed under the [MIT License](LICENSE) © BeforeTube contributors.
  BeforeTube is an independent project and is not affiliated with YouTube or
  Google.

## Notes & limits

- **Unofficial data source.** BeforeTube relies on YouTube's public web
  endpoints rather than the official Data API. Those endpoints can rate-limit
  bursts or change shape; the HTML fallback keeps search working when InnerTube
  search is rejected, but sustained heavy use may be slowed or throttled by
  YouTube. Playback always uses YouTube's official IFrame embed.
- **Local only by design.** Accounts are local to the instance (or phone).
  There is no email recovery, password reset, or multi-device sync. Signing in
  from another browser creates a separate guest library until merged.
- **Accounts are not encrypted at rest.** Passwords are hashed, but library data
  and usernames are ordinary SQLite rows. Protect the data directory and
  backups.
- **No comments or native YouTube suggestions.** Related videos and end-screen
  up-next picks are drawn by BeforeTube and re-verified; comments and YouTube's
  own end-screen suggestions are never shown.
- **Channels tab scope.** Channel search returns channels regardless of upload
  dates (a channel is not a video); the channel page only lists uploads verified
  before the cutoff and stops the walk at the first newer/live upload on the
  sorted list.
- **Android build scope.** The release APK targets `arm64-v8a` and Android 7.0+;
  it relies on the device's Android System WebView for rendering and playback.
  The signing keystore is generated locally and gitignored.
- **Trademarks.** BeforeTube is an independent project and is not affiliated
  with YouTube. Playback uses YouTube's embed; all branding in the UI is
  BeforeTube's own.
