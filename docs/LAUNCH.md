# Launching BeforeTube

Open-sourcing the code is not enough — people have to find it, understand the one
rule in ten seconds, and have an install path that works for them. This is the
launch kit: repository setup, a tagged release, channel-specific rules, and
ready-to-post copy you should edit and post **from your own accounts**.

Only the repository owner can do the steps marked **[you]**: creating the GitHub
repo, picking the domain, pushing, posting, and submitting to directories.

## Contents

- [Before you post: repo setup](#before-you-post-repo-setup)
- [Cut the first release](#cut-the-first-release)
- [Launch sequence](#launch-sequence)
- [Channel guide and ready-to-post copy](#channel-guide-and-ready-to-post-copy)
  - [Show HN](#show-hn)
  - [Reddit](#reddit)
  - [DEV Community](#dev-community)
  - [Product Hunt](#product-hunt)
  - [Mastodon, Lemmy, and open-source communities](#mastodon-lemmy-and-open-source-communities)
  - [Self-hosting directories and awesome lists](#self-hosting-directories-and-awesome-lists)
  - [Android: Obtainium, IzzyOnDroid, F-Droid](#android-obtainium-izzyondroid-f-droid)
  - [Search engines and AI crawlers](#search-engines-and-ai-crawlers)
- [Launch-day order of operations](#launch-day-order-of-operations)
- [Measuring without tracking users](#measuring-without-tracking-users)
- [What the repository already does vs. what only you can do](#what-the-repository-already-does-vs-what-only-you-can-do)

> **Published status (2.0.3):** The repository is live at
> <https://github.com/S-hadowHeart/beforetube> (`main` + `gh-pages`), release
> [`v2.0.3`](https://github.com/S-hadowHeart/beforetube/releases/tag/v2.0.3)
> carries the signed arm64 APK and checksum with in-app updates (check,
> on-device download, SHA-256 verification, Android installer handoff), and the
> static overview is at <https://s-hadowheart.github.io/beforetube/>.
> `v2.0.2` (media controls + background playback), `v2.0.1` (embed fix) and
> `v2.0.0` remain available as superseded releases. Repository creation, repo
> configuration, Pages, and releases are **done**. The sections below
> remain as the reference for forks and future releases; what is still left for
> the maintainer is listed under
> [What the repository already does vs. what only you can do](#what-the-repository-already-does-vs-what-only-you-can-do).

## Before you post: repo setup

1. **[done] Create the GitHub repository** (public) named `beforetube` under
   your account or organisation. Do **not** let GitHub add a README, license,
   or `.gitignore` — this repo has them. The public repo is
   <https://github.com/S-hadowHeart/beforetube>.
2. **[done] Bake your slug into the docs and links:**

   ```bash
   node scripts/configure-repo.mjs S-hadowHeart/beforetube
   ```

   For a fork or renamed repo, run it again with `<owner>/<repo>`. It replaces
   every `OWNER/` placeholder in the README, license pages, issue templates,
   `package.json`, and docs. Run
   `grep -rn "OWNER/" --exclude-dir=.git --exclude-dir=.cache --exclude-dir=dist --exclude-dir=android/build .`
   afterwards; only `scripts/configure-repo.mjs` itself should mention the
   placeholder. Rebuild the APK after re-running it.
3. **[done] Initial commit and push** — `main` is pushed to
   `https://github.com/S-hadowHeart/beforetube`. Working tree state is already
   `git init`-ready; `data/beforetube.db*`, `data/cache.json*`, `dist/`,
   `.cache/`, `android/build/`, and `android/keystore/` are gitignored — never
   commit them. Two publishing notes:
   - `git ls-files android/keystore dist .cache data` shows only
     `data/.gitkeep` (no keystore, build output, cache, APK, database, or
     generated `data/home.json`).
   - The publishing token did not have GitHub's `workflow` scope, so GitHub
     rejected pushes containing `.github/workflows/*`. The CI workflow content
     is kept at [`docs/ci-workflow.yml`](ci-workflow.yml); see item 6 for how to
     enable it.
4. **[done] Repository settings** — description, topics, and website
   (`https://s-hadowheart.github.io/beforetube/`) are set, and the static
   overview is published to `gh-pages`. Still worth doing in the web UI:
   **Social preview** (Settings → Social preview → upload `public/og-image.png`,
   1200×630 — GitHub only generates previews for README links after upload),
   and optionally **Discussions**.
5. **Features:** **Issues** is enabled. Optionally enable **Discussions** and
   **Private vulnerability reporting** (Settings → Security) so
   [SECURITY.md](../SECURITY.md) has a private channel.
6. **CI:** [`docs/ci-workflow.yml`](ci-workflow.yml) runs `npm test` and syntax
   checks on Node 22 and 24 for pushes/PRs. It is not in `.github/workflows/`
   yet because the publishing token lacked `workflow` scope. To enable it, add
   the file via GitHub's web UI (Add file → Create new file →
   `.github/workflows/ci.yml`, paste the contents), or run
   `gh auth refresh -h github.com -s workflow`, then
   `mkdir -p .github/workflows && git mv docs/ci-workflow.yml .github/workflows/ci.yml && git commit -m "Add CI workflow" && git push`.
   Confirm the first run is green. It does not build the APK (the SDK/NDK setup
   is heavy); build releases locally or in a separate workflow with the
   keystore stored as secrets.
7. **[done] Read-through while signed out** — README images, MIT license in the
   About panel, and the Pages overview were checked logged out. Repeat after
   changing the repo or Pages site.
8. **Deploy an instance** ([DEPLOYMENT.md](DEPLOYMENT.md)) and set `PUBLIC_URL`
   to the final HTTPS origin. Installing the PWA is the zero-warning path for
   most people, so the live app should be up before launch posts. A bare
   `http://<ip>:3001` instance is fine for self-hosters but cannot be installed
   as a PWA. The GitHub Pages site is a **static overview only** (it cannot run
   the Node server).

## Cut the first release

Pushing `main` is not a release. Directories and Obtainium look for a **tagged
GitHub Release with the APK attached**.

```bash
# after configure-repo and rebuilding the APK so its links point at your repo
JAVA_HOME=/path/to/jdk17 ANDROID_HOME=/path/to/android-sdk npm run android:build
cat dist/beforetube-android.apk.sha256
```

- [x] The checksum in `dist/beforetube-android.apk.sha256` matches the
      checksum route on the site and the docs:
      `3f5ac2792cf6aa0f72ea2bcf87eadcd7169db2f743773dc6bca51d5653b296d6`
      (v2.0.3 release APK, 26,314,278 bytes; cert SHA-256
      `b0eaff5c…dd14e`).
- [x] Tag `v2.0.3` and create the GitHub Release — published at
      <https://github.com/S-hadowHeart/beforetube/releases/tag/v2.0.3> with
      notes and the APK + `.sha256` assets (GitHub marks it **Latest**).
      v2.0.3 adds in-app updates: GitHub Releases check, on-device download,
      SHA-256 verification, and Android installer handoff. `v2.0.2` (media
      controls + background playback; checksum `ede569fb…bbbd45`,
      26,293,707 bytes), `v2.0.1` (embed playback fix) and `v2.0.0` remain
      available for history but are superseded.
- [x] The Release page shows the APK as a downloadable asset; both assets
      download from `/releases/latest/download/…`. A self-hosted server without
      `dist/` redirects `/download/beforetube-android.apk` to
      `${REPO_URL}/releases/latest`.
- [x] `npm test` is green on the tagged commit (44/44 locally; CI workflow in
      `docs/ci-workflow.yml` is still to be enabled, see item 6 above).
- [ ] Verifying the downloaded APK on a second machine gives the same SHA-256
      (verified from the public release URL here against local `dist/`), and
      `apksigner verify --print-certs` shows the certificate fingerprint you
      expect.

If you rebuild the APK after this, bump `versionCode`/`versionName`, tag a new
version, and attach the new checksum — don't silently replace an asset under
the same tag.

## Launch sequence

Do these in order; each one feeds the next:

1. **Hosted instance up** with `PUBLIC_URL` and HTTPS (PWA installable).
2. **Repo public** with topics, social preview, green CI, and README checked in
   incognito.
3. **Tagged release** with APK + checksum (GitHub is now a working install
   path; in-app updates work from 2.0.3+ and Obtainium works for any release).
4. **Search engines:** submit sitemap in Google Search Console and Bing Webmaster
   Tools; check `/robots.txt`, `/sitemap.xml`, `/llms.txt`.
5. **Small communities first** where self-promotion is welcome and feedback is
   detailed (self-hosted / Android / open-source forums). Fix friction, then go
   wider.
6. **Show HN** when you can be around all day to answer comments.
7. **Reddit and Product Hunt** on separate days so you can engage in each.
8. **Directories** (IzzyOnDroid, awesome-selfhosted, AlternativeTo) after the
   release has been live and stable for a few days.

## Channel guide and ready-to-post copy

Copy below is written to be edited into your own voice. Post from a personal
account you actually use; Drive-by accounts get filtered on most platforms.
Never ask for upvotes, never use alt accounts, and always disclose that you
made it.

### Show HN

**Rules that matter:** Hacker News wants something you can **try right now**.
No signup wall or landing page. Put the clickable thing first and the story in
a comment. Don't ask for upvotes or shares. "Show HN" titles are `Show HN:
<what it is>` without hype. Participate in the comments; HN readers will test
the cutoff and the dependencies.

- Title option A: `Show HN: BeforeTube – a YouTube-style archive frozen before Nov 30, 2022`
- Title option B: `Show HN: Self-hosted YouTube archive and Android app with a hard 2022 cutoff`
- URL: your live HTTPS instance (or the repo if hosting isn't ready — better
  to have it up).

First comment:

> Hi HN — I built BeforeTube, a small self-hostable archive that behaves like a
> video site but only shows and plays videos verified as published strictly
> before Nov 30, 2022.
>
> Why Nov 30, 2022? It's a clear cutoff to build a time capsule around. The
> hard part wasn't the UI; it was making the date rule hold everywhere. The
> publish date comes from YouTube's public metadata, is compared server-side
> as a strict date, and every surface fails closed: home, search, channel
> walks, related videos, saved library items, watch links, and the Android
> app. A channel walk goes oldest-first and stops at the first upload on or
> after the cutoff (or a live broadcast) instead of paging forever.
>
> Technical bits:
> - Node.js 22.13+/24 with zero npm dependencies, SQLite via built-in
>   `node:sqlite`, accounts with scrypt hashes and hashed session tokens.
> - Installable PWA with an offline app shell, plus standalone /about,
>   /android and /privacy pages.
> - Self-contained Android APK built **without Gradle or Android Studio**:
>   a WebView Activity, a JNI call into a bundled nodejs-mobile Node 24
>   runtime, and the same server/web app extracted from assets. It runs on
>   127.0.0.1 on the phone, so no hosting is needed. ~25 MB, arm64. The
>   Android shell also publishes a native MediaSession + MediaStyle
>   notification, keeps a mediaPlayback foreground service and wake lock
>   while a video is loaded, and keeps playing with the app backgrounded or
>   the screen off; notification, lock-screen, headset and Bluetooth controls
>   cover play/pause, next, seek and Close.
> - Dockerfile + Render blueprint; accounts/library stay in a local SQLite
>   file (no external services, no tracking).
>
> Known limits: it leans on YouTube's public web endpoints (not the official
> Data API), so live search can be rate-limited; accounts are local to one
> instance; playback always uses YouTube's embed. The Android release was
> exercised on an Android 15 emulator; I'd love reports from physical phones.
>
> Try it: <https://your.domain> (PWA install works from Chrome). Source:
> <repo URL>. Android APK: Releases. Happy to answer anything about the date
> verification or the Gradle-free build.

### Reddit

Reddit communities differ on self-promotion; read each subreddit's sidebar and
rules immediately before posting, use link or text posts as required, and stick
to one or two communities first. Accounts with low karma or no history in a sub
are often auto-filtered. Good fits: **r/selfhosted** (focus: Docker, zero deps,
data ownership), **r/androidapps** (focus: APK, no Play Store, privacy),
**r/opensource**, **r/coolgithubprojects**, **r/privacy** (only if you follow
their strict self-promo rules — often no), and **r/DataHoarder** (focus:
personal archive, not redistribution). Avoid r/youtube and general news subs;
this is not news.

**r/selfhosted draft:**

> **BeforeTube – a self-hostable YouTube-style archive that only shows videos published before Nov 30, 2022**
>
> I've been working on a time-capsule video site you can run yourself. It has a
> home feed, search, channel pages, a watch page with a persistent miniplayer,
> local accounts, playlists, Watch later, likes, history and subscriptions —
> but every video is verified server-side as published strictly before
> 2022-11-30. Anything on or after the cutoff, live, or undated is blocked,
> including when it's pulled back out of your saved library.
>
> Self-host: single Node 22.13+/24 process, **zero npm dependencies** (SQLite
> via `node:sqlite`), Dockerfile + Render blueprint included, data is one
> SQLite file on a volume. No analytics, no external services besides
> YouTube's public endpoints and embed.
>
> There's also an installable PWA and a self-contained Android APK that runs
> the same server on the phone via nodejs-mobile (no hosting needed).
>
> Repo: <repo> · Live demo: <url>
> Feedback welcome, especially on deployment friction and edge cases for the
> cutoff.

**r/androidapps draft:**

> **BeforeTube – an open-source, self-contained Android app with a YouTube-style archive frozen before Nov 30, 2022**
>
> The APK bundles its own Node.js server and web app and runs entirely on the
> phone on 127.0.0.1 — no account, no hosting, no ads/trackers, no third-party
> SDKs. Its permissions are normal (network access, wake lock, and a
> media-playback foreground service) with no runtime prompts, plus Android's
> "Install unknown apps" toggle that the in-app updater asks for once. ~25 MB,
> arm64, Android 7.0+. Native media controls work from the notification shade,
> lock screen, headset and Bluetooth, and playback keeps going with the app
> backgrounded or the screen off. Updates happen inside the app: it checks
> GitHub Releases, downloads the new APK, verifies its SHA-256 and opens
> Android's installer, keeping accounts and your library. Accounts and your
> library stay in the app's private storage.
>
> It's not on Play; it's on GitHub Releases (and PWA install works from the
> site with no sideload warnings). Play Protect will show the usual
> unrecognised-developer prompt — the download page explains it and the
> checksum is published.
>
> Source: <repo> (MIT) · APK: <releases> · Install guide: <site>/android
> Tested on an Android 15 emulator; physical-device feedback very welcome.

### DEV Community

DEV is fine with "I built X" posts as long as they are substantive. Write a
technical story, not an ad. Good angles:

- **“Making a hard date cutoff hold on every surface”** — the single predicate,
  pre-filter vs. metadata verification, why library items are re-checked, why
  channel walks stop instead of page forever, and how fail-closed handles
  undated/live videos.
- **“Building an Android app with Node.js inside and no Gradle”** — WebView +
  JNI + nodejs-mobile, stripping libnode from 83 MB to 65 MB, 16 KB page
  alignment, the C++20 header requirement, and what the emulator test caught.

End both with a short "Try it / Source / Discuss on HN" footer. Canonical link
to the repo or your own blog if you cross-post; DEV supports `canonical_url`.

### Product Hunt

Product Hunt works better once the site has some polish and a few days of
uptime. Prepare a 240-character tagline, the 1200×630 `og-image.png` as the
thumbnail, 3–5 gallery images (`public/media/screenshot-*.png`), and a first
comment explaining the cutoff and the two install options. Ask friends who
genuinely find it useful to **check it out**, not to upvote. Schedule for 12:01
a.m. PT if you want a full day, and be present in the comments.

Tagline options:

- `A YouTube-style archive frozen before Nov 30, 2022`
- `Open-source time capsule for YouTube — self-host, PWA, or Android APK`

### Mastodon, Lemmy, and open-source communities

- **Mastodon:** post from your own instance with a screenshot, the live link,
  and one line on why the cutoff is enforced server-side. Use `#opensource`,
  `#selfhosted`, `#android`, `#nodejs` sparingly and relevantly.
- **Lemmy:** `!selfhosted@lemmy.world`, `!opensource@lemmy.ml`, and Android
  communities are good fits; post the same way you would to the matching
  subreddit and read the community sidebar first.
- **Discord/Matrix self-hosted and open-source rooms:** share only in
  on-topic `#showcase` channels, one message, no DMs.

### Self-hosting directories and awesome lists

These bring steady long-tail discovery rather than launch spikes. Contribute
via pull requests and follow each list's contribution guidelines:

- **awesome-selfhosted** (`awesome-selfhosted/awesome-selfhosted`): add under
  the relevant category (check the current “Media Streaming” / archiving
  sections) and match the list's alphabetical entry format and license
  requirements. Must have a live hosted demo or clear quick-start and a valid
  open-source license (MIT qualifies).
- **awesome-privacy** / **awesome-android** style lists: only where the entry
  fits the list's scope.
- **selfh.st / self-hosted app directories** and **AlternativeTo:** submit the
  live instance + repo. AlternativeTo should name the alternatives it is
  similar to (e.g. YouTube front-ends) and disclose that you are the developer.
- **Awesome-Node / Awesome-PWA** lists: submit as a PWA/Node app if the list is
  actively maintained.

Do not list BeforeTube as a YouTube downloader or as a replacement for
YouTube's own recommendations — it deliberately does not download video and
does not mirror content.

### Android: Obtainium, IzzyOnDroid, F-Droid

- **Obtainium:** no submission needed. Users point Obtainium at
  `https://github.com/<owner>/beforetube` once a release with the APK asset
  exists. Make sure the latest release's notes include the checksum so
  Obtainium's release page reads clearly. From 2.0.3+ the app's own in-app
  updater already handles this, so Obtainium is optional (and a fallback for
  users who prefer it).
- **IzzyOnDroid:** after 2–3 days of stable release and with the fastlane
  metadata in this repo, open an issue at
  <https://codeberg.org/IzzyOnDroid/repodata/issues> with the repo URL and
  release tag. Their inclusion criteria (FOSS, developer-signed APK on a
  tagged release, ≤30 MB, no debug/testOnly, fastlane metadata) are already
  satisfied by the build — see [ANDROID.md](ANDROID.md#store-and-directory-notes).
  Expect a few days of review and possible questions about the bundled node
  runtime.
- **F-Droid main repository:** submit a packaging request only if you (or a
  contributor) can support reproducible builds of the bundled nodejs-mobile
  runtime in F-Droid's build environment. It is not a blocker for launch;
  IzzyOnDroid + GitHub Releases + Obtainium already cover the no-Play-Store
  Android audience.
- **Google Play:** not planned. New personal developer accounts need 12 testers
  opted in for 14 continuous days before production access, and the WebView
  wrapper policy adds risk. If you ever publish there, do it from your own
  account and follow Play's WebView and data-safety rules.

### Search engines and AI crawlers

- Google Search Console: add the domain property, submit
  `https://your.domain/sitemap.xml`.
- Bing Webmaster Tools: add the site, submit the sitemap (also feeds several
  AI search indexes).
- Confirm `robots.txt` points at the sitemap, `llms.txt` returns the summary,
  and `/about`, `/android`, `/privacy` are indexable.
- The pages carry canonical, Open Graph, Twitter card, and JSON-LD metadata;
  validate them with the Schema Markup Validator and a share-preview debugger
  after you set `PUBLIC_URL`.
- Indexing takes days to weeks. Do not spin up doorway pages or buy links.

## Launch-day order of operations

| When | Action | Owner |
| --- | --- | --- |
| Day −3 | Deploy HTTPS instance, set `PUBLIC_URL`, verify `/robots.txt`, `/sitemap.xml`, `/llms.txt` | you |
| Day −3 | Run `node scripts/configure-repo.mjs <owner>/beforetube`, rebuild APK, commit, push | you |
| Day −2 | Submit sitemaps to Google/Bing; check repo in incognito | you |
| Day −1 | Tag `v2.0.3`, attach APK + `.sha256`, set social preview and topics | you |
| Day 0 morning | Post to the smallest fitting community first; fix any issues it finds | you |
| Day 0 afternoon | Show HN (only when you can monitor comments for several hours) | you |
| Day +2 | Reddit posts (one subreddit at a time) | you |
| Day +3 | DEV technical write-up | you |
| Day +4 | IzzyOnDroid request; awesome-selfhosted PR; AlternativeTo listing | you |
| Day +5 | Product Hunt (optional) | you |
| Ongoing | Answer issues, merge extraction fixes, cut patch releases with bumped `versionCode` | you + contributors |

## Measuring without tracking users

BeforeTube ships no analytics and sets no tracking cookies; keep it that way.
If you want numbers:

- **GitHub:** stars, forks, release download counts (the API shows per-asset
  download counts), and issue volume.
- **Hosting/proxy logs:** Caddy/nginx/Docker request logs give page and API
  traffic without client-side scripts. Respect users: don't log request bodies
  (auth payloads) or share raw IPs.
- **Optional privacy-friendly analytics:** only if you disclose it in your
  hosted copy and add it to `/privacy`; never add it to the APK or the
  open-source repo's defaults.

## What the repository already does vs. what only you can do

**Done by the project (ready to go):**

- MIT license, README with badges/screenshots/architecture, CONTRIBUTING,
  CODE_OF_CONDUCT, SECURITY, issue forms, PR template, and a CI workflow
  template at `docs/ci-workflow.yml` (enable in the web UI or with a
  workflow-scoped token)
- `scripts/configure-repo.mjs` to rewrite repo links, and
  `scripts/build-pages.mjs` to generate the `gh-pages` static overview
  (landing page + About/Android/Privacy) — live at
  <https://s-hadowheart.github.io/beforetube/>
- Public repository <https://github.com/S-hadowHeart/beforetube> with
  description, topics, homepage, MIT license, and release
  [`v2.0.3`](https://github.com/S-hadowHeart/beforetube/releases/tag/v2.0.3)
  (signed arm64 APK + checksum, verified against local `dist/`; `v2.0.2`
  media controls, `v2.0.1` embed fix and `v2.0.0` remain as earlier releases)
- `/about`, `/android`, `/privacy` pages with canonical/OG/JSON-LD metadata
- `robots.txt`, `sitemap.xml`, `llms.txt`, PWA manifest and service worker
- Self-host assets: Dockerfile, `.dockerignore`, `render.yaml`, deployment
  guide
- Android app: Gradle-free build, signed release APK + checksum, in-app
  install page, fastlane metadata, native media controls + background and
  screen-off playback, in-app updates (GitHub Releases check, on-device
  download, SHA-256 verification, Android installer handoff), verified on an
  Android 15 emulator
- This launch kit

**Only you can do (needs your accounts and choices):**

- Enable GitHub Actions CI by committing `docs/ci-workflow.yml` as
  `.github/workflows/ci.yml` via the web UI (or `gh auth refresh -h github.com
  -s workflow` then move it), and optionally upload the social preview image
  (`public/og-image.png`) in Settings → Social preview
- Choose and register a domain, deploy the live Node instance, set
  `PUBLIC_URL` and `SECURE_COOKIES=1` (the GitHub Pages site is a static
  overview; the real app needs a Node host)
- Back up `android/keystore/release.keystore` and `keystore.properties`
  (generated locally; gitignored). Losing them prevents updating installed
  copies.
- Test the arm64 APK on a physical phone (the emulator run used an x86_64
  build of the same sources) and re-verify the downloaded APK on a second
  machine
- Submit to search consoles, directories, and post on the communities above
  from your own accounts
- For future releases: bump `versionCode`/`versionName`, rebuild the APK,
  update checksums in the docs and `/android`, and publish a new tagged release
  (never silently replace assets under an existing tag)
