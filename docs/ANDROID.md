# BeforeTube for Android

A **self-contained APK** that runs the exact BeforeTube server and web app on
your phone — no hosting, no account, no Play Store.

```
WebView (http://localhost:47821) ──HTTP──▶ 127.0.0.1:47821 ──▶ Node.js 24 (libnode.so) ──▶ server.js + src/ + public/
  ▲                                         ▲
  └── MainActivity loads it after           └── extracted from APK assets into filesDir/app
      /api/health responds
```

- **Bundled runtime:** Node.js 24.24.0 for Android from
  [nodejs-mobile](https://github.com/digidem/nodejs-mobile/releases/tag/v24.24.0-0)
  (`libnode.so`, `arm64-v8a`) + the NDK's `libc++_shared.so`.
- **No Gradle, no Android Studio, no androidx.** A small Java layer (Activity +
  in-app updater + media controls, service, receivers), one JNI function, and a
  Node build script assemble the APK from the command line.
- **Same code as the web app.** `server.js`, `src/`, and `public/` are copied
  into `assets/beforetube/` at build time. The cutoff rule has a single
  implementation and cannot be bypassed from the app shell.
- **Loopback only.** Node listens on `127.0.0.1:47821`, and the WebView loads
  the app from `http://localhost:47821/` — not the bare IP. YouTube's embedded
  player intermittently rejects a page whose origin is a raw loopback IP
  (error 153 / “can’t be played in an embed”); `localhost` reaches the same
  loopback server and is accepted as an embed origin. The network security
  config allows cleartext HTTP only for `127.0.0.1` and `localhost`; WebView
  navigations to anything else open the system browser. Permissions are
  `INTERNET`, `ACCESS_NETWORK_STATE`, `WAKE_LOCK`, `FOREGROUND_SERVICE`, and
  `FOREGROUND_SERVICE_MEDIA_PLAYBACK` — normal permissions with no runtime
  prompts — plus `REQUEST_INSTALL_PACKAGES`, Android's special "Install unknown
  apps" access, used only to hand a checksum-verified update to the system
  package installer (granted once in Settings, and Android still asks to
  confirm every install).
- **Media controls and playback in the background.** A native `MediaSession`
  and `MediaStyle` notification mirror the web player (title, channel, artwork,
  seek bar, play/pause, next, Close). A `mediaPlayback` foreground service and
  a partial wake lock keep audio playing with the app backgrounded or the
  screen off; the wake lock is released on pause or Close. See
  [Media controls and background playback](#media-controls-and-background-playback).
- **Private data.** Accounts, sessions, playlists, likes, history, and
  subscriptions live in the app's private storage (`filesDir/data/`) and
  survive app updates. Uninstalling removes them. Nothing is uploaded anywhere
  except YouTube metadata/thumbnail/embed requests.
- **In-app updates (2.0.3+).** The app checks GitHub Releases, downloads the
  APK and its SHA-256 checksum inside the app, verifies the hash, and hands the
  file to Android's package installer. Android still asks you to confirm the
  install, and the first update needs "Install unknown apps" for BeforeTube.
  The same signing key + a higher `versionCode` keep accounts and the library.
  See [In-app updates](#in-app-updates).
- **Package:** `com.beforetube.app`, version `2.0.3` (versionCode `20003`),
  minSdk 24 (Android 7.0), targetSdk 35, `arm64-v8a`, signed with v2 + v3
  signatures.

## Contents

- [Install on your phone](#install-on-your-phone)
- [Verify the download](#verify-the-download)
- [In-app updates](#in-app-updates)
- [Media controls and background playback](#media-controls-and-background-playback)
- [What is verified](#what-is-verified)
- [Troubleshooting on a phone](#troubleshooting-on-a-phone)
- [Build from source](#build-from-source)
- [Testing with an emulator](#testing-with-an-emulator)
- [Signing key and updates](#signing-key-and-updates)
- [Publishing checklist](#publishing-checklist)
- [Store and directory notes](#store-and-directory-notes)

## Install on your phone

The APK is distributed through GitHub Releases (and may be mirrored by
directories such as IzzyOnDroid). Use the official link from the repository or
from your self-hosted `/android` page.

1. **Download** `beforetube-android.apk` on the phone (or the
   `beforetube-android.apk` asset from the latest release).
2. **Open the downloaded file** from the notification shade or the Files app.
   Android will ask you to allow your browser/Files app to *install unknown
   apps*: Settings → Apps → Special access → Install unknown apps → your
   browser → Allow from this source.
3. **Play Protect may say “Unsafe app blocked” or “App wasn’t scanned.”** Tap
   *More details → Install anyway*. Play Protect shows this for any new
   sideloaded app whose developer it does not recognise; it is not a malware
   verdict. Only continue if the file came from the official link and its
   checksum matches.
4. **Open BeforeTube.** The first launch takes a few seconds while the app
   extracts its bundled server and starts Node. You will see the BeforeTube
   loading screen, then the home feed.
5. **Playback** uses YouTube's official IFrame embed, so videos need an
   internet connection.

Updates: once 2.0.3 or newer is installed, use **Update app** in the account
menu (or the version button at the bottom of the sidebar). The app checks
GitHub Releases, downloads the newer APK inside the app, verifies its SHA-256
checksum, and opens Android's installer — no browser or file manager needed.
It also checks at most once every 12 hours and badges the sidebar when an
update exists. Android asks you to confirm the install once, and the first
in-app update asks you to allow *Install unknown apps* for BeforeTube. The same
signing key keeps accounts and your library (in-place update). You can still
install a newer APK manually over the old one, or use
[Obtainium](https://obtainium.imranr.dev/) with the repository URL.

> **Prefer no warnings at all?** Install the hosted site as a PWA instead
> (Chrome → Install app). See the [`/android`](https://github.com/S-hadowHeart/beforetube/blob/main/public/android.html)
> page for the side-by-side comparison.

## Verify the download

Release checksum (arm64-v8a, version 2.0.3 / versionCode 20003, built
2026-12-31):

```
3f5ac2792cf6aa0f72ea2bcf87eadcd7169db2f743773dc6bca51d5653b296d6  BeforeTube-Android.apk
```

- Size: 26,314,278 bytes (~25.1 MB). This release adds in-app updates (check,
  on-device download, SHA-256 verification, Android installer handoff) and
  supersedes `v2.0.2` (media controls + background playback), `v2.0.1`, and
  `v2.0.0`.
- Signing certificate SHA-256 (same key for every release):
  `b0eaff5c5ab17ef066ef3eeb38353f7442b303b50f80c8979ebf053d8abdd14e`.
- On a computer: `shasum -a 256 BeforeTube-Android.apk` (macOS/Linux) or
  `certutil -hashfile BeforeTube-Android.apk SHA256` (Windows).
- On the phone: any checksum tool, or `adb shell sha256sum` / `adb install`.
- The server route `GET /download/beforetube-android.apk.sha256` computes the
  checksum of the local `dist/` file at request time.
- `apksigner verify --print-certs dist/beforetube-android.apk` must print the
  certificate digest above and `Verified using v2 scheme: true`,
  `v3 scheme: true`.

## In-app updates

BeforeTube 2.0.3+ updates itself from inside the app without a browser, Files
app, or Obtainium.

- **Check:** `AppUpdater.java` requests
  `https://api.github.com/repos/S-hadowHeart/beforetube/releases/latest` and
  rejects drafts, prereleases, non-`vX.Y.Z` tags, and responses missing the
  expected assets. It requires both `beforetube-android.apk` and
  `beforetube-android.apk.sha256`, accepts only
  `https://github.com/S-hadowHeart/beforetube/releases/download/...` URLs (no
  userinfo, only HTTPS/443), and compares the release version numerically with
  the installed `versionName` from `PackageManager`.
- **When:** automatically on app start, at most once every 12 hours
  (`localStorage` key `beforetube.v2.updateAutoCheck`), and on demand from
  **Update app** in the account menu (signed-in and guest) or the sidebar
  version button. A newer release shows an **Update to vX** button, a badge in
  the account menu, and a one-time toast per version
  (`beforetube.v2.updateNotified`).
- **Download:** the APK and checksum are fetched directly by the app (no
  `DownloadManager`, browser, or `FileProvider`) into
  `cacheDir/updates/beforetube-<version>.apk`. The file is streamed to disk
  while SHA-256 is computed; progress is pushed to the page and rendered in the
  modal, the sidebar, and the `/android` page when opened inside the APK.
  Downloads are capped at 100 MB; Cancel aborts and deletes the partial file.
  Cached APKs for older versions are cleaned up after the next successful check.
- **Verify:** the expected hash comes from the release's `.sha256` asset fetched
  over GitHub HTTPS. The streamed hash must match, and the finished file is
  hashed again on disk before install. A mismatch deletes the file and reports
  that nothing was installed.
- **Install:** `PackageInstaller` creates a full-install session, writes the
  verified APK, and commits with a `PendingIntent` aimed at the non-exported
  `UpdateInstallReceiver`. On `STATUS_PENDING_USER_ACTION` the receiver starts
  Android's own confirmation screen (`EXTRA_INTENT`) on top of the Activity and
  reports status back to the updater. Android always requires that tap —
  a sideloaded app cannot install silently. The screen shows the same package
  and signing key, so the upgrade is in place and `filesDir/data/` (accounts,
  playlists, history, sessions) is kept. Installed-app broadcasts for
  `STATUS_SUCCESS` / failures / `STATUS_FAILURE_ABORTED` (user pressed Cancel)
  update the UI; on real updates the process usually restarts on the new
  version.
- **Permission:** the first update needs **Install unknown apps** for
  BeforeTube (`REQUEST_INSTALL_PACKAGES`). The app opens
  `Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES` for its own package and sets a
  pending flag; `onResume` re-checks `canRequestPackageInstalls()` and
  continues the download automatically once the toggle is on. No other app is
  affected.
- **Bridge and UI:** `window.BeforeTubeAndroid` exposes `getUpdateState()`,
  `checkForAppUpdate()`, `downloadAppUpdate()`, `cancelAppUpdate()`, and
  `openInstallPermission()`. Native state is pushed as JSON through
  `window.__beforetubeUpdateEvent(json)`. States: `idle`, `checking`,
  `available`, `up-to-date`, `downloading`, `verifying`, `confirming`,
  `installed`, `permission-required`, `error`. The shared
  `public/js/android-update.js` module owns state normalization, the modal/card
  renderers, progress patching, click delegation, and update toasts; the main
  app shell (`public/js/app.js`) and the `/android` page (`public/js/site.js`,
  only when running inside the APK) both use it. The GitHub Pages build strips
  `site.js`, so the update card never appears on the static site.

## Media controls and background playback

The Android shell publishes a native `MediaSession` and `MediaStyle`
notification from the web player's state, so playback can be controlled without
the app in front:

- **Where controls appear:** notification shade, Android 13+ media player card,
  lock screen, headset buttons, Bluetooth and other media-button devices. The
  notification shows the video title, channel, thumbnail, elapsed/duration seek
  bar and Close. Previous (from a lock screen/media button) restarts the current
  video; Next plays the next verified up-next video when one exists.
- **Bridge:** `public/js/player.js` sends player state immediately on state
  changes and at most once every 5 seconds while playing through
  `window.BeforeTubeAndroid.updateMediaState(json)`. `MainActivity.MediaBridge`
  forwards it to `AndroidMediaControls`. System actions come back through
  `window.__beforetubeMediaControl(action, value)`.
- **Android 13+ buttons:** the system derives media buttons from `PlaybackState`
  (not `Notification.Action`). `AndroidMediaControls` publishes play/pause,
  seek, skip-to-next and a custom `Close` action in `PlaybackState`; the
  notification also keeps regular actions for Android 7–12.
- **Background playback:** while a video is loaded (`paused`, `buffering`,
  `playing`, or `ended`), `MediaWebView` ignores the
  `onWindowVisibilityChanged(GONE)` callback that would otherwise mark the page
  hidden and make the YouTube embed pause itself. When the player closes,
  `syncWindowVisibility()` passes the real visibility through again.
- **Screen-off playback:** `PlaybackService` is a non-exported foreground
  service with type `mediaPlayback` that reuses notification ID `47821`. It is
  started while a video is loaded (including paused, so resuming from the lock
  screen still works after the Activity is backgrounded) and stopped on Close or
  session release. A `PARTIAL_WAKE_LOCK` named `BeforeTube:playback` is held only
  while `playing`/`buffering`; pause, end and Close release it.
- **Closing:** the notification is ongoing while a video is loaded; use its
  Close button (or close the player in the app) to end the session. Close stops
  the service, removes the notification, releases the wake lock, clears the
  `MediaSession`, and calls `closePlayer()` in the page.
- **Permissions:** `WAKE_LOCK`, `FOREGROUND_SERVICE` and
  `FOREGROUND_SERVICE_MEDIA_PLAYBACK` are normal permissions and show no prompt.
  Media-session notifications are exempt from the Android 13+
  `POST_NOTIFICATIONS` runtime permission, so BeforeTube does not declare or
  request it.
- **Web/PWA fallback:** outside the APK, `player.js` uses
  `navigator.mediaSession` when available: metadata/artwork, playback state,
  position, and play/pause/seek/seek-by/next-track handlers. Background and
  screen-off behavior there depends on the browser and is not guaranteed.

Useful emulator checks:

```bash
ADB="$ANDROID_HOME/platform-tools/adb"
"$ADB" shell dumpsys media_session | grep -A3 "BeforeTube"
"$ADB" shell dumpsys activity services com.beforetube.app | grep -E "PlaybackService|isForeground"
"$ADB" shell dumpsys power | grep "BeforeTube:playback"
"$ADB" shell cmd media_session dispatch pause   # works screen-off
"$ADB" shell cmd media_session dispatch play
"$ADB" shell cmd media_session dispatch next
```

## What is verified

### Build and static verification

| Check | Result |
| --- | --- |
| `npm run android:build` (no Gradle) | Builds in ~18 s after the toolchain is installed |
| APK signature (`apksigner verify`) | v2 + v3 verified; cert SHA-256 `b0eaff…dd14e` |
| Package (`aapt2 dump badging`) | `com.beforetube.app`, versionCode 20003, versionName 2.0.3, compileSdk 35, targetSdk 35, minSdk 24, `arm64-v8a` |
| Permissions | `INTERNET`, `ACCESS_NETWORK_STATE`, `WAKE_LOCK`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MEDIA_PLAYBACK` (normal, no runtime prompts) + `REQUEST_INSTALL_PACKAGES` (special "Install unknown apps" access for the in-app updater, granted once in Settings; the system still confirms every install) |
| Native libs | `libnode.so` (stripped, ~63 MB uncompressed), `libc++_shared.so`, `libnative.so`; 16 KB page aligned (`-Wl,-z,max-page-size=16384`) |
| `libnative.so` | Exports `Java_com_beforetube_app_MainActivity_startNode`; links `libnode.so`, `libc++_shared.so`, `liblog.so` |
| Size | 25.1 MB / 26,314,278 bytes (IzzyOnDroid's limit is 30 MB) |
| Assets | 43 files under `assets/beforetube/` including `server.js`, `src/`, `public/` (with `js/android-update.js`), `LICENSE`, and the optional `data-seed/home.json` (copied from `data/home.json` if present at build time) |

### Runtime verification (Android 15 / API 35 emulator)

The runtime was tested with x86_64 builds of the **same sources**
(`BT_ABI=x86_64`) plus the official arm64-v8a `2.0.2` release on a headless
Android 15 emulator — i.e. the APK was the only BeforeTube server present.
Media-control rows were verified on the 2.0.2 build (that code is unchanged in
2.0.3); updater rows were verified on 2.0.3 test builds against live GitHub
Releases.

| Test | Result |
| --- | --- |
| First launch | 2.0.3 test build extracted bundled web app `2.0.3`; started Node in-process; health check passed; WebView loaded `http://localhost:47821/` and showed the home feed |
| On-device server | `GET /api/health` → `{"ok":true,"cutoffDate":"2022-11-30"}`; `/api/home` returned the curated feed; `/api/search?q=lofi` returned verified results (e.g. `lTRiuFIWV54`, published 2019-12-08) |
| Watch page / embed fix | The x86_64 2.0.2 build loaded watch pages for `JGwWNGJdvx8`, `dQw4w9WgXcQ`, and `MmB9b5njVbA` from `http://localhost:47821/` without a player error; tapping play on `MmB9b5njVbA` advanced playback to 0:06. Before the fix, the identical build served from `http://127.0.0.1:47821/` showed the “can’t be played in an embed” error for `JGwWNGJdvx8`. |
| Web embed fix | `npm start` on `http://127.0.0.1:3001` redirected browser navigation to `http://localhost:3001/`; in a desktop browser `dQw4w9WgXcQ` played there with no player error |
| Web Media Session fallback | Ran the web app (`npm start`, `http://localhost:3001`) in a desktop browser: the persistent player published `MediaMetadata` (title, channel, album BeforeTube, hqdefault artwork) and `playbackState` playing/paused; `window.__beforetubeMediaControl` play, pause, seek, close worked with no console errors. For 2.0.3 the main app and `/android` page loaded with no console errors, the update card stayed hidden outside the APK, and the service worker upgraded to `beforetube-shell-v2.0.3` (32 cached entries including `/js/android-update.js`). |
| MediaSession + notification | Active `MediaSession` with title, channel, duration and artwork, `actions=807` while an up-next video existed, and a custom `Close` action; MediaStyle notification showed title, artwork, Pause/Next/Close (Android 15 System UI renders Play/Pause, Close, Next from `PlaybackState`) and a working seek bar (dragging jumped the web player to ~45 s). |
| Notification controls | Tapping notification Play/Pause resumed playback and reacquired the wake lock; Next loaded the following verified video with fresh metadata; Close closed the player, removed the notification, stopped `PlaybackService`, cleared the `MediaSession` to `STATE_NONE` and released the wake lock. |
| Background playback | After pressing Home while a video was playing, the WebView kept playing and the reported position advanced; the foreground service stayed running and the wake lock stayed held. |
| Screen-off playback + controls | With the screen off, playback position kept advancing (~5 s per 5 s) with `PlaybackService` `isForeground=true`, `foregroundId=47821`, `types=0x00000002` and wake lock `BeforeTube:playback` held. `cmd media_session dispatch pause` while screen-off paused playback, changed the notification to Play and released the wake lock; `dispatch play` resumed and reacquired it; `dispatch next` loaded and played the next verified video. These are the same `MediaSession` callbacks used by lock screens, Bluetooth and headset buttons; physical accessories were not available on the emulator, so the `KEYCODE_MEDIA_*` media-button handler is covered by code review rather than hardware testing. |
| In-app update — check | A `2.0.1` x86_64 test build (from the 2.0.3 sources) called the live GitHub Releases API, detected `v2.0.2`, and showed **Update to v2.0.2** in the sidebar and **Update app · v2.0.2** in the account menu. The check ran automatically on launch and manually from the modal. The 2.0.3 test build correctly reported **You’re up to date** against the live `v2.0.2` release. |
| In-app update — permission | With installation access not yet granted, **Download & install** opened Android Settings’ “Install unknown apps” screen for BeforeTube. After enabling **Allow from this source** and pressing Back, `onResume` re-checked the permission and continued the download automatically. |
| In-app update — download + verify | The app downloaded the real `beforetube-android.apk` release asset (26,293,707 bytes) and its `.sha256` asset itself, streamed progress to the modal, matched SHA-256, and opened Android’s package installer with “Do you want to update this app?”. |
| In-app update — cancel | Pressing **Cancel** in Android’s installer returned the app to **available** with “Update cancelled. You can try again whenever you like.”; the installed app was unchanged. |
| In-place update + data kept | Pressing **Update** installed the official arm64-v8a `2.0.2` release over the `2.0.1` test build (same signing key, higher versionCode). The app restarted on `2.0.2` (UA `BeforeTubeAndroid/2.0.2`); the local account `updatetest` and its Watch later (`dQw4w9WgXcQ`) and Liked (`JGwWNGJdvx8`) entries were still present. Installing the 2.0.3 test build over 2.0.2 likewise kept the account and library. |
| In-app update — UI and `/android` | Sidebar button, account-menu entry and badge, the update modal (`available`, `up-to-date`), and the in-app update card on the `/android` page inside the APK all rendered correctly. A fresh 2.0.3 install showed only **Installed v2.0.3** after the check (a lower “latest release” is never displayed) and the `/android` page showed its in-app card plus the new updater FAQ and copy. |
| Cutoff — live | Live broadcast candidate → `403 LIVE_NOW` |
| Cutoff — post-cutoff | Video published 2026-12-20 → `403 AFTER_CUTOFF` |
| Accounts on device | Registered `emutest`, created playlist “Emulator Gems”, added a video; `GET /api/auth/me` returned the session |
| Persistence | `am force-stop` terminated the app and its server; relaunch restarted Node, kept the database, and `emutest` / the playlist were still there |
| Release hardening | `run-as` refused access (`package not debuggable`) |
| Logs | No `AndroidRuntime` crashes; only emulator-GPU warnings (`WebGL1 blocklisted`, `tile memory limits exceeded`) |

**Still worth doing before wide promotion:** install `dist/beforetube-android.apk`
on a real arm64 phone and confirm launch, playback, screen-off/background
playback, lock-screen controls, a Bluetooth or wired headset button, and an
in-app update from a real installed `2.0.2` to `2.0.3` (check → download →
SHA-256 verify → Android confirmation → data preserved) on a physical device.
The arm64 artifact is built from the same sources and was verified statically
(signature, badging, bundled assets, alignment); the updater was executed on
the emulator against the real signed arm64 `2.0.2` release asset.

## Troubleshooting on a phone

| Symptom | Fix |
| --- | --- |
| “App not installed” / “Package appears to be invalid” | Download finished incompletely or the file was renamed; re-download and compare the SHA-256. An update fails if the installed copy was signed by another key — uninstall the old copy (this erases its data). |
| “Blocked by Play Protect” | More details → Install anyway (only for the official release with a matching checksum). |
| Loading screen stays on “Starting the local server…” | Wait 10–20 s on first launch; the extraction of ~40 files and Node start can be slow on low-end phones. Tap **Try again**. If it persists, check free storage and that Android System WebView is enabled. |
| Home feed empty, loading skeleton forever | The phone has no working connection to YouTube (captive portal, DNS filter, region block). API calls and playback need the network even though the server is local. |
| Blank video / player error | The persistent player shows a message specific to YouTube's error code (for example 153 = missing/invalid Referer or origin; 101/150 = owner disabled embedding; 100 = unavailable) with an **Open on YouTube** button. BeforeTube loads from `localhost`, so error 153 should not occur in the app; if playback still fails, test the same video in Chrome or another network. WebGL warnings from the emulator are harmless. |
| No media controls or notification | Load a video first; the media notification appears only while a verified video is loaded. On Android 13+ the system renders Play/Pause, Next and Close from the app's `MediaSession`/`PlaybackState`. Make sure notifications are allowed for BeforeTube in system settings. Close is a deliberate button, so the ongoing notification cannot be swiped away by accident. |
| Playback stops when backgrounded or screen off | In a browser/PWA this depends on the browser; in the APK, exclude BeforeTube from aggressive OEM battery savers (Settings → Battery → unrestricted) and resume after pausing. The partial wake lock is held while playing/buffering and released on pause by design. |
| A link opens in Chrome instead of the app | Only `http://127.0.0.1:47821` and `localhost` stay in the WebView; all other http/https links open in the system browser by design. |
| Back button exits app | Back first exits fullscreen, then navigates the WebView back; pressing back at the start screen twice exits. |
| Library lost after switching builds | Android wipes app data when the signing key changes or the app is uninstalled. The release keystore in `android/keystore/` must be reused for every update. |
| No “Update app” entry | In-app updates exist only in the Android APK from 2.0.3 onward; open the account menu or the button at the bottom of the sidebar. On 2.0.2 or older (and in the web/PWA) install a newer release manually once. |
| “GitHub’s update service is busy (API rate limit)” | GitHub limits unauthenticated API requests per IP address. Wait a few minutes and tap **Check again**; the automatic check runs at most every 12 hours. |
| Tapping **Download & install** opens Android Settings | That is the one-time **Install unknown apps** permission for BeforeTube. Turn on **Allow from this source**, then press Back — the download continues automatically. |
| “Checksum mismatch — the downloaded update was discarded” | The downloaded file did not match the release’s published SHA-256, so nothing was installed. Retry on a stable connection; if it persists, download the APK from the release page, verify its checksum on a computer, and install it manually. |
| “Android blocked the install” or package conflict | Allow **Install unknown apps** for BeforeTube and retry. A package conflict means the installed copy was signed with a different key (uninstall erases data) or the release does not have a higher `versionCode`. |
| Update downloaded but the installer did not appear | Check that no other app or system screen is covering BeforeTube, then open the update dialog and tap **Download & install** again — the cached, verified APK is reused without downloading it again. |

## Build from source

Requirements: JDK 17+, Android SDK command-line tools, `unzip` and `zip`.
The web app itself needs no build step.

### One-time SDK setup

```bash
export ANDROID_HOME="$HOME/Android/Sdk"      # macOS default: ~/Library/Android/sdk
"$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" \
  "platforms;android-35" "build-tools;35.0.1" "ndk;27.2.12479018" "platform-tools"
```

### Build

```bash
git clone https://github.com/S-hadowHeart/beforetube.git
cd beforetube
JAVA_HOME=/path/to/jdk17 ANDROID_HOME="$ANDROID_HOME" npm run android:build
# → dist/beforetube-android.apk
# → dist/beforetube-android.apk.sha256
# → dist/beforetube-android.apk.idsig  (v4 signature side file, optional)
```

On first run the script generates `android/keystore/release.keystore` and
`android/keystore/keystore.properties` (RSA 3072, PKCS12, random password).
Both are gitignored — **back them up**.

### What the script does

1. Downloads `nodejs-mobile-android-24.24.0-0.zip` into `.cache/` and checks
   its SHA-256
   (`8d563b4b51c3308a5ae97553294c890725b0bd71d7a2d24a2ba77d74115dbbc7`);
   extracts `arm64-v8a/libnode.so` and the Node headers.
2. Copies `server.js`, `package.json`, `LICENSE`, `src/`, `public/`, and (if
   present) `data/home.json` as `data-seed/home.json` into
   `android/app/src/main/assets/beforetube/`.
3. `aapt2 compile` resources → `aapt2 link` against `android.jar` →
   `javac --release 8` → `d8` → `classes.dex`.
4. Compiles `android/app/cpp/native-lib.cpp` with the NDK clang++
   (`aarch64-linux-android24-clang++`, `-std=c++20`, `-isystem` for Node/V8
   headers, `-Wl,--no-undefined -Wl,-z,max-page-size=16384`) against the
   bundled `libnode.so`.
5. Strips `libnode.so` (`llvm-strip --strip-unneeded`: ~84 MB → ~63 MB).
6. Packages assets, `classes.dex`, and `lib/<abi>/{libnode,libc++_shared,libnative}.so`
   into an APK, `zipalign -P 16 -f 4`, signs with `apksigner`, verifies, writes
   the `.sha256` and `.idsig`.

### Environment overrides

| Variable | Effect |
| --- | --- |
| `ANDROID_HOME` / `ANDROID_SDK_ROOT` | Android SDK root |
| `JAVA_HOME` | JDK 17+ (falls back to `javac` on `PATH`) |
| `BT_BUILD_TOOLS` | Pin `build-tools` version (default newest installed) |
| `BT_PLATFORM_JAR` | Pin `android.jar` / platform (default newest installed) |
| `BT_NDK` | Pin NDK directory |
| `BT_NODE_RUNTIME_DIR` | Use an already-extracted nodejs-mobile directory (offline builds) |
| `BT_CACHE_DIR` | Download cache directory (default `.cache`) |
| `BT_ABI` | `arm64-v8a` (default, release) or `x86_64` (emulator test only) |
| `BT_OUTPUT` | Output APK path other than `dist/beforetube-android.apk` |
| `BT_SKIP_STRIP=1` | Keep `libnode.so` symbols (much larger APK) |
| `BT_KEYSTORE`, `BT_KEYSTORE_PASS`, `BT_KEY_ALIAS`, `BT_KEY_PASS`, `BT_KEY_DN` | Sign with an existing key or set the subject of a newly generated key |

### Version bumps

- Increase `android:versionCode` (currently `20003`) and
  `android:versionName` (`2.0.3`) in
  [`android/app/AndroidManifest.xml`](../android/app/AndroidManifest.xml) for
  every published release. Update `version` in `package.json` to the same
  `versionName` (the build script checks they match), the `appVersion` default
  in `MainActivity.java`, the JSON-LD `softwareVersion` in `public/index.html`,
  `public/android.html`, `site/index.html`, the version chip on
  `public/android.html` / `site/index.html`, `public/sw.js` `VERSION`, and add
  `fastlane/metadata/android/en-US/changelogs/<versionCode>.txt`.
  `tests/version.test.js` guards all of these.
- The in-app updater compares the GitHub release tag (`vX.Y.Z`) numerically
  with the installed `versionName`. Every published update needs a higher
  version and `versionCode`; assets must be named `beforetube-android.apk` and
  `beforetube-android.apk.sha256` on a published (not draft/prerelease)
  release.
- `MainActivity` extracts the web app into `filesDir/app` and records a
  `.version` marker. When `versionName` changes, it replaces `filesDir/app/`
  in full but keeps `filesDir/data/` (database, cache, home feed seed is only
  copied if `home.json` is missing).
- Node runs with `BEFORETUBE_ANDROID=1`, `HOST=127.0.0.1`, `PORT=47821`,
  `BEFORETUBE_DATA_DIR=filesDir/data`, `HOME=filesDir/data/home`,
  `TMPDIR=filesDir/data/tmp`, and `NODE_ENV=production`. The WebView user
  agent gets the suffix ` BeforeTubeAndroid/2.0.3`.
- If a server-side change alters how data is extracted, the existing
  `filesDir/data/home.json` is refreshed automatically when stale; nothing
  else needs migration for users.

## Testing with an emulator

Only needed for maintainers. The release APK is `arm64-v8a`; most desktop
emulators are x86_64, so build a test variant signed with the same key:

```bash
# one-time emulator + image
"$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" \
  "emulator" "system-images;android-35;default;x86_64"

# test build (does not touch dist/)
JAVA_HOME=/path/to/jdk17 ANDROID_HOME="$ANDROID_HOME" \
  BT_ABI=x86_64 BT_OUTPUT=/tmp/beforetube-x86_64.apk npm run android:build

# AVD + boot (headless)
export ANDROID_AVD_HOME="$HOME/.android/avd"
echo no | "$ANDROID_HOME/cmdline-tools/latest/bin/avdmanager" create avd \
  -n bt_x86 -k "system-images;android-35;default;x86_64" -d pixel_5 --force
"$ANDROID_HOME/emulator/emulator" -avd bt_x86 -no-window -no-audio \
  -no-boot-anim -no-snapshot -gpu swiftshader_indirect -memory 2048 &

ADB="$ANDROID_HOME/platform-tools/adb"
"$ADB" wait-for-device
"$ADB" -e shell 'while [ "$(getprop sys.boot_completed)" != 1 ]; do sleep 2; done'
"$ADB" -e install -r /tmp/beforetube-x86_64.apk
"$ADB" -e shell am start -W -n com.beforetube.app/.MainActivity

# inspect logs, health, and the screen
"$ADB" -e logcat -s BeforeTube:V BeforeTubeNode:V AndroidRuntime:E
"$ADB" -e forward tcp:47821 tcp:47821
curl -s http://127.0.0.1:47821/api/health
"$ADB" -e exec-out screencap -p > /tmp/emulator-home.png
```

To exercise media controls on the emulator, open a watch page, play a video,
press Home, and run the `cmd media_session dispatch` commands from
[Media controls and background playback](#media-controls-and-background-playback);
`dumpsys notification --noredact`, `dumpsys activity services`, and `dumpsys
power` show the notification, foreground service, and wake lock. System UI taps
can be located with `uiautomator dump`; allow a few seconds for animations on a
software-rendered emulator.

To test the in-app updater on the emulator, build a lower-version test variant
from a copy of the repo — for example change `package.json` to `2.0.1` and the
manifest to `versionCode="20001"` / `versionName="2.0.1"` — install that, and
launch it. It will detect the live `v2.0.2` (or newer) release from GitHub.
`tools` for tapping through the flow: `adb shell input tap`, `adb shell
uiautomator dump /sdcard/window.xml`, `adb exec-out screencap -p`, and
`adb logcat -s BeforeTubeUpdate`. On a fresh install,
`adb shell appops set com.beforetube.app REQUEST_INSTALL_PACKAGES allow` skips
the Settings screen; otherwise tap through "Allow from this source". The
Android 15 x86_64 emulator used for testing can install the arm64-v8a release
APK over the test build, so the whole check → download → verify → install →
data-preserved path runs against the real published asset. Remember to revert
any test-only version edits before building `dist/`.

To test the cutoff through the on-device server, pick any current video from
`https://www.youtube.com/results?search_query=news` and call
`curl -i http://127.0.0.1:47821/api/video/<id>` — it must answer `403
AFTER_CUTOFF` (or `403 LIVE_NOW` for a live broadcast). A pre-cutoff video such
as `lTRiuFIWV54` must answer `200`.

On the CI emulator, expect Chromium GPU warnings (`WebGL1 blocklisted`,
`tile memory limits exceeded`) from software rendering; they are not app
errors.

## Signing key and updates

- `android/keystore/release.keystore` + `keystore.properties` are generated on
  first build and **ignored by git**. Back them up in a password manager or
  CI secret store. Losing the key means installed copies can never be updated
  in place, and directories pinned to the signature must restart the package.
- For CI, create the keystore once and pass `BT_KEYSTORE` (base64-decoded to a
  file), `BT_KEYSTORE_PASS`, `BT_KEY_ALIAS`, `BT_KEY_PASS` as repository
  secrets. Never commit keystores or `keystore.properties`.
- The release workflow/script should keep the same certificate:
  `b0eaff5c5ab17ef066ef3eeb38353f7442b303b50f80c8979ebf053d8abdd14e`.

## Publishing checklist

Before the first public release (only the repository owner can do these):

1. **Repository slug** (already configured for `S-hadowHeart/beforetube`). For
   a fork or renamed repo, bake in the new slug (also updates badges, footer,
   pages, and docs):
   ```bash
   node scripts/configure-repo.mjs <owner>/<repo>
   ```
2. **Tag a GitHub release** (e.g. `v2.0.3`, target `main`), with a title and
   notes (use the template below, based on
   `fastlane/metadata/android/en-US/changelogs/20003.txt`).
3. **Upload release assets:**
   `dist/beforetube-android.apk` and `dist/beforetube-android.apk.sha256`.
   Keep those exact asset names, publish the release as **Latest** (not a
   draft or prerelease), and use a plain `vX.Y.Z` tag: the in-app updater reads
   `releases/latest` and requires both assets. (The `.idsig` file is optional;
   upload it if your release process uses v4 signatures, otherwise omit.)
4. **Verify the published artifact** by downloading it and checking the
   SHA-256 again, and confirm `GET /download/beforetube-android.apk` on your
   hosted instance either serves your `dist/` copy or redirects to the release.
5. **Keep checksums in sync.** The checksum above matches the `v2.0.3` release
   APK. Every rebuild produces a new checksum (signing timestamps change);
   update this file, `/android`, and the release notes when you upload a
   rebuilt APK. Never replace assets under an existing tag.
6. **Record the signing certificate** in the release notes (optional but helps
   users and repositories verify continuity): `b0eaff5c…dd14e`.

### GitHub release notes template

```markdown
## BeforeTube 2.0.3 for Android

In-app updates. BeforeTube can now update itself without a browser, file
manager, or Obtainium. Self-contained APK: bundles its own Node.js server and
runs entirely on the phone. No hosting, no account, no ads, no trackers.

- New **Update app** entry in the account menu and a version/update button at
  the bottom of the sidebar: checks GitHub Releases, downloads the newer
  signed APK inside the app, verifies its SHA-256 checksum, then hands it to
  Android's installer.
- Automatic check at most once every 12 hours, with a one-time notice when a
  newer version exists. The `/android` page inside the app has the same update
  card.
- No browser or file manager needed. Android still asks you to confirm the
  install once — a sideloaded app cannot install silently — and the first
  in-app update asks you to allow "Install unknown apps" for BeforeTube.
- Updates use the same signing key and a higher versionCode, so accounts,
  playlists, likes, history and sessions stay on the phone.
- New `REQUEST_INSTALL_PACKAGES` permission, used only to hand a
  checksum-verified update to Android's package installer. Nothing installs
  without your confirmation.
- Still strict: only videos verified as published before Nov 30, 2022.
- arm64-v8a, Android 7.0+ (minSdk 24), targetSdk 35, ~25.1 MB
- SHA-256: `3f5ac2792cf6aa0f72ea2bcf87eadcd7169db2f743773dc6bca51d5653b296d6`
- Signing certificate SHA-256: `b0eaff5c5ab17ef066ef3eeb38353f7442b303b50f80c8979ebf053d8abdd14e`

Assets:
- `beforetube-android.apk`
- `beforetube-android.apk.sha256`

Upgrading from 2.0.2, 2.0.1 or 2.0.0: install this release over the existing
app once (same signing key, local accounts and libraries are preserved). From
2.0.3 onward, future updates are handled inside the app.

Verify: `shasum -a 256 beforetube-android.apk`
Install steps and Play Protect explanation: <your-site>/android
Source and build notes: /android/README.md and docs/ANDROID.md
```

## Store and directory notes

- **Google Play:** not listed. New personal Play developer accounts must run a
  closed test with at least 12 testers opted in for 14 continuous days before
  applying for production access, and Play's webview-wrapper policies make a
  WebView shell risky. Publishing the APK via GitHub Releases + PWA remains the
  recommended path. If you choose to publish on Play, you must do it from your
  own developer account and comply with Play's WebView and data-safety rules.
- **IzzyOnDroid (F-Droid-compatible repo):** accepts FOSS apps where the
  developer signs releases and the signed APK is attached to a tagged GitHub
  release. Requirements met here: MIT license, source on GitHub, release
  signing key (not debug), `testOnly` not set, APK ≤ 30 MB (currently
  ~25 MB), Fastlane metadata in
  [`fastlane/metadata/android/en-US/`](../fastlane/metadata/android/en-US/)
  (title, short/full description, icon, feature graphic, phone screenshots,
  changelog) and no tracking/ads. To request inclusion, open an issue at
  <https://codeberg.org/IzzyOnDroid/repodata/issues> after the first tagged
  release exists, with the repository URL and the release tag. Their pipeline
  rebuilds or verifies the APK and may ask for reproducible-build tweaks.
- **F-Droid (main repo):** inclusion is by request/community and requires
  reproducible builds from source; F-Droid builds everything itself, so the
  nodejs-mobile runtime download and SDK/NDK toolchain must be reproducible in
  their build environment. Use IzzyOnDroid until/unless that pipeline is set
  up. There is no need to wait for F-Droid to launch.
- **Obtainium:** works immediately once a tagged GitHub release has the APK
  asset. Users add `https://github.com/<owner>/<repo>` and Obtainium tracks
  releases, verifies the SHA-256 if configured, and shows updates. From 2.0.3+
  the app also updates itself in place, so Obtainium is optional.
- **Self-update permission in directories:** the APK declares
  `REQUEST_INSTALL_PACKAGES` for its in-app updater. Some stores and
  directories restrict self-update permissions; if one rejects the app for
  that reason, users can still install the GitHub release APK or use
  Obtainium, or the directory can be given a build from a fork with the
  updater removed.
- **Bubblewrap/TWA:** not needed because the bundled-server APK exists and a
  TWA requires a hosted HTTPS PWA plus `assetlinks.json`. The PWA itself is
  installable directly from Chrome with no warnings.
- **Play Protect / unknown sources:** unavoidable for any APK distributed
  outside Play. The mitigation is the PWA option, an open checksum, the
  in-app `/android` guide, and a consistent signing certificate.
