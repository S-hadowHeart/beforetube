# Contributing to BeforeTube

Thanks for helping improve BeforeTube! Issues, bug fixes, extraction fixes,
accessibility improvements, translations, documentation, and launch help are all
welcome.

Before opening a pull request, please read this guide and the
[Code of Conduct](CODE_OF_CONDUCT.md).

## The one invariant

**Every video displayed or played anywhere in BeforeTube must be verified as
published strictly before `2022-11-30` (November 30, 2022).** The check is
server-side in `src/youtube.js`, `src/catalog.js`, `src/channels.js`, and the API
routes in `server.js`. Undated, unavailable, live, or otherwise unverifiable
videos fail closed.

No UI feature, cache optimization, or extraction fix is worth weakening that
rule. If you touch extraction code, add or update a test in `tests/` that proves
the cutoff still holds.

## Ground rules

- **Zero npm dependencies** for the web app and server. BeforeTube runs on Node.js
  built-ins only (`http`, `node:sqlite`, `crypto`, etc.). Please don't add a
  runtime dependency without opening an issue first.
- **Node.js 22.13 or newer** is the minimum (for built-in `node:sqlite`).
- **Tests must stay offline.** `tests/` must pass without network access; use
  captured fixtures rather than live YouTube calls.
- **No tracking, ads, or third-party scripts** in BeforeTube pages. The only
  third-party embed is YouTube's official IFrame player.
- Keep changes focused. Separate refactors from behavior changes where possible.
- By contributing, you agree your work is licensed under the repository's
  [MIT License](LICENSE), and that you have the right to submit it.

## Development setup

```bash
git clone https://github.com/S-hadowHeart/beforetube.git
cd beforetube
npm test
npm start        # http://127.0.0.1:3001
```

There is nothing to install — there is no `node_modules` for the app. Useful
commands:

```bash
npm test                 # offline test suite (node --test)
npm run dev              # restart server on file changes (node --watch)
npm run refresh-home     # rebuild data/home.json from live verified YouTube data
```

Useful URL checks while developing:

- `http://127.0.0.1:3001/robots.txt`, `/sitemap.xml`, `/llms.txt` — generated
  crawl/discovery files
- `http://127.0.0.1:3001/about`, `/android`, `/privacy` — standalone static pages
- `http://127.0.0.1:3001/api/health` — `{"ok":true,"cutoffDate":"2022-11-30"}`

## Project layout

| Path | What it is |
| --- | --- |
| `server.js` | HTTP server, API routes, local auth, static files and crawl routes |
| `src/youtube.js` | YouTube response parsing, publish-date extraction, date-only cutoff helpers |
| `src/catalog.js` | Verified home feed, search, video metadata, related, cache |
| `src/channels.js` | Channel search, channel page walk (oldest first, stops at cutoff/live) |
| `src/store.js` | `node:sqlite` accounts, sessions, library, playlists, subscriptions |
| `src/site.js` | URL configuration, template tokens, robots/sitemap/llms generators |
| `public/` | Vanilla ES-module SPA, standalone pages, PWA manifest, service worker, brand assets |
| `tests/` | Offline `node:test` suites |
| `scripts/build-brand-assets.mjs` | Rebuilds icons and `og-image.png` from inline SVG (macOS `sips`) |
| `android/` | Self-contained Android shell (Java + JNI + bundled Node.js runtime) |
| `docs/` | Deployment, launch kit, Android publishing notes |

## Coding style

Match the file you're editing. In general:

- 2-space indentation, single quotes, semicolons, trailing commas in multiline
  literals, ES modules everywhere (`import`/`export`).
- Browser code is plain ES modules — no bundler, no framework, no transpiler.
- Escape every dynamic string inserted into HTML with `esc()` (or build DOM nodes
  via `textContent` when possible).
- Keep API errors in the existing shape:
  `{ "error": { "code": "UPPER_SNAKE", "message": "Human readable." } }`.
- Mutating API requests require `Content-Type: application/json` and a JSON body
  (even `{}` for empty payloads) for same-origin/CSRF protection. Don't bypass
  these checks in clients.
- Prefer small, named helpers over new global state. Keep functions in `app.js`
  near related code, and keep static page styles in `public/css/site.css`.
- Use `node --check <file>` (or `npm test`) before pushing.

## Making changes

### Changing extraction or adding a YouTube surface

1. Fetch the metadata shape from a real response.
2. Add or adjust pure parsing helpers so they can be unit-tested in `tests/`.
3. Route every result through the shared publish-date cutoff helpers — never
   compare relative strings like "2 years ago" yourself.
4. Add fixture tests covering: pre-cutoff passes, cutoff day (2022-11-30) fails,
   later dates fail, missing/unavailable/live fail closed, and malformed payloads
   do not throw.
5. Verify the new surface with a hosted copy or `npm start` and check both a
   pre-cutoff video and a post-cutoff video directly.

### Changing the UI

- Test at desktop width (about 1280 px) and narrow/mobile width (about 390 px),
  plus the 800×610 layout used for screenshots if relevant.
- Keyboard shortcuts live in `public/js/player.js` / `public/js/app.js` and are
  documented in the help modal and README. Update both if you add or change one.
- UI copy should be clear about the cutoff: "before November 30, 2022" or
  "pre-cutoff". Blocked states should explain why, not silently fail.
- If your change alters the look of pages used in marketing screenshots,
  regenerate the screenshots in `public/media/` (800×610) or note it in the PR.

### Changing SEO, PWA, or standalone pages

- `public/index.html` (the app shell), `public/about.html`, `public/android.html`,
  and `public/privacy.html` use `{{SITE_URL}}`, `{{REPO_URL}}`,
  `{{RELEASES_URL}}`, and `{{ISSUES_URL}}` tokens. They are replaced by
  `renderTemplate()` in `src/site.js`. Don't hardcode a domain.
- JSON-LD blocks and meta tags should stay consistent with the visible page copy.
- The service worker (`public/sw.js`) must never cache `/api/` or downloads. Bump
  `VERSION` when changing the precache list, and add new static shell files to
  `SHELL`.
- New crawl files belong in `src/site.js` with a unit test in `tests/site.test.js`.

### Brand assets

`public/icons/*.png`, `public/favicon.*`, and `public/og-image.png` are generated
by `node scripts/build-brand-assets.mjs` (uses macOS `sips`). Commit the generated
PNG/ICO files along with the script change so contributors on other platforms
don't need to regenerate them.

### Android app

The `android/` directory holds a small native shell: a Java `Activity` with a
WebView, a C++ JNI bridge, and the bundled Node.js runtime (nodejs-mobile). The
build script copies the exact same web app and server into the APK.

```bash
npm run android:build
```

You need JDK 17+, Android SDK platform 35, build-tools 35.x, NDK 27.x, and the
`unzip`/`zip` command-line tools. See [android/README.md](android/README.md) and
[docs/ANDROID.md](docs/ANDROID.md) for the exact `sdkmanager` command and signing
key handling. Never commit a keystore, `keystore.properties`, downloaded
toolchains, or generated APKs.

## Commits and pull requests

- Write short, imperative commit subjects, e.g. `Fix channel search cursor
  handling` or `Add privacy page`.
- Describe the user-visible effect in the PR: what changed, how you tested it,
  and any tradeoffs. Link related issues.
- Include tests for logic changes. For UI changes, include a screenshot or a
  short list of steps you verified.
- Keep the PR focused; split unrelated refactors into separate PRs.
- Make sure `npm test` passes and `node --check` passes for every JS file you
  touched. The CI workflow template in `docs/ci-workflow.yml` runs the same
  checks on Node 22 and 24 once enabled (see `docs/LAUNCH.md`).

## Reporting bugs and security issues

- Use the issue templates. Include your Node version, OS, whether you use the
  web app, PWA, hosted instance, or APK, and the exact steps to reproduce.
- For a YouTube-side breakage, include the failing endpoint from the browser
  network tab and any server log line (never share passwords or session cookies).
- **Do not open a public issue for a cutoff bypass or security bug.** Follow
  [SECURITY.md](SECURITY.md).

## Community

Be kind and assume good faith. Harassment or exclusionary behavior is not
tolerated — see the [Code of Conduct](CODE_OF_CONDUCT.md). Maintainers are
volunteers; reviews may take a few days. Thank you for contributing!
