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
  media controls, service, receiver), one JNI function, and a Node build script
  assemble the APK from the command line.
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
  `FOREGROUND_SERVICE_MEDIA_PLAYBACK` — all normal permissions with no runtime
  prompts.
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
- **Package:** `com.beforetube.app`, version `2.0.2` (versionCode `20002`),
  minSdk 24 (Android 7.0), targetSdk 35, `arm64-v8a`, signed with v2 + v3
  signatures.

## Contents

- [Install on your phone](#install-on-your-phone)
- [Verify the download](#verify-the-download)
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

Updates: install a newer APK over the old one (same signing key = in-place
update, data preserved). The app cannot self-update because it is not on a
store — watch Releases, or use [Obtainium](https://obtainium.imranr.dev/) with
the repository URL.

> **Prefer no warnings at all?** Install the hosted site as a PWA instead
> (Chrome → Install app). See the [`/android`](https://github.com/S-hadowHeart/beforetube/blob/main/public/android.html)
> page for the side-by-side comparison.

## Verify the download

Release checksum (arm64-v8a, version 2.0.2 / versionCode 20002, built
2026-12-29):

```
ede569fb97e66f5a8fd2e43442aff232d581ef0b5e05121d6b14c75f70bbbd45  BeforeTube-Android.apk
```

- Size: 26,293,707 bytes (~25.1 MB). This release adds
  notification/lock-screen/headset/Bluetooth media controls and
  background/screen-off playback, and supersedes `v2.0.1` (embed playback fix)
  and `v2.0.0`.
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
| `npm run android:build` (no Gradle) | Builds in ~18 s on a clean machine after SDK install |
| APK signature (`apksigner verify`) | v2 + v3 verified; cert SHA-256 `b0eaff…dd14e` |
| Package (`aapt2 dump badging`) | `com.beforetube.app`, versionCode 20002, versionName 2.0.2, compileSdk 35, targetSdk 35, minSdk 24, `arm64-v8a` |
| Permissions | `INTERNET`, `ACCESS_NETWORK_STATE`, `WAKE_LOCK`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MEDIA_PLAYBACK` (all normal, no runtime prompts) |
| Native libs | `libnode.so` (stripped, ~65 MB uncompressed), `libc++_shared.so`, `libnative.so`; 16 KB page aligned (`-Wl,-z,max-page-size=16384`) |
| `libnative.so` | Exports `Java_com_beforetube_app_MainActivity_startNode`; links `libnode.so`, `libc++_shared.so`, `liblog.so` |
| Size | 25.1 MB / 26,293,707 bytes (IzzyOnDroid's limit is 30 MB) |
| Assets | 42 files under `assets/beforetube/` including `server.js`, `src/`, `public/`, `LICENSE`, and the optional `data-seed/home.json` (copied from `data/home.json` if present at build time) |

### Runtime verification (Android 15 / API 35 emulator)

The runtime was tested with an x86_64 build of the **same sources**
(`BT_ABI=x86_64`), installed on a fresh headless Android 15 (`default;x86_64`)
emulator — i.e. the APK was the only BeforeTube server present.

| Test | Result |
| --- | --- |
| First launch | Extracted bundled web app `2.0.2`; started Node in-process; health check passed; WebView loaded `http://localhost:47821/` and showed the home feed |
| On-device server | `GET /api/health` → `{"ok":true,"cutoffDate":"2022-11-30"}`; `/api/home` returned the curated feed; `/api/search?q=lofi` returned verified results (e.g. `lTRiuFIWV54`, published 2019-12-08) |
| Watch page / embed fix | The x86_64 build of the same 2.0.2 sources loaded watch pages for `JGwWNGJdvx8`, `dQw4w9WgXcQ`, and `MmB9b5njVbA` from `http://localhost:47821/` without a player error; tapping play on `MmB9b5njVbA` advanced playback to 0:06. Before the fix, the identical build served from `http://127.0.0.1:47821/` showed the “can’t be played in an embed” error for `JGwWNGJdvx8`. |
| Web embed fix | `npm start` on `http://127.0.0.1:3001` redirected browser navigation to `http://localhost:3001/`; in a desktop browser `dQw4w9WgXcQ` played there with no player error |
| Web Media Session fallback | Ran the web app (`npm start`, `http://localhost:3001`) in a desktop browser: the persistent player published `MediaMetadata` (title, channel, album BeforeTube, hqdefault artwork) and `playbackState` playing/paused. `window.__beforetubeMediaControl` play, pause, seek(92000), close worked with no console errors, and the service worker upgraded to cache `beforetube-shell-v2.0.2` and removed the old cache. |
| MediaSession + notification | Active `MediaSession` with title, channel, duration and artwork, `actions=807` while an up-next video existed, and a custom `Close` action; MediaStyle notification showed title, artwork, Pause/Next/Close (Android 15 System UI renders Play/Pause, Close, Next from `PlaybackState`) and a working seek bar (dragging jumped the web player to ~45 s). |
| Notification controls | Tapping notification Play/Pause resumed playback and reacquired the wake lock; Next loaded the following verified video with fresh metadata; Close closed the player, removed the notification, stopped `PlaybackService`, cleared the `MediaSession` to `STATE_NONE` and released the wake lock. |
| Background playback | After pressing Home while a video was playing, the WebView kept playing and the reported position advanced; the foreground service stayed running and the wake lock stayed held. |
| Screen-off playback + controls | With the screen off, playback position kept advancing (~5 s per 5 s) with `PlaybackService` `isForeground=true`, `foregroundId=47821`, `types=0x00000002` and wake lock `BeforeTube:playback` held. `cmd media_session dispatch pause` while screen-off paused playback, changed the notification to Play and released the wake lock; `dispatch play` resumed and reacquired it; `dispatch next` loaded and played the next verified video. These are the same `MediaSession` callbacks used by lock screens, Bluetooth and headset buttons; physical accessories were not available on the emulator, so the `KEYCODE_MEDIA_*` media-button handler is covered by code review rather than hardware testing. |
| Cutoff — live | Live broadcast candidate → `403 LIVE_NOW` |
| Cutoff — post-cutoff | Video published 2026-12-20 → `403 AFTER_CUTOFF` |
| Accounts on device | Registered `emutest`, created playlist “Emulator Gems”, added a video; `GET /api/auth/me` returned the session |
| Persistence | `am force-stop` terminated the app and its server; relaunch restarted Node, kept the database, and `emutest` / the playlist were still there |
| Release hardening | `run-as` refused access (`package not debuggable`) |
| Logs | No `AndroidRuntime` crashes; only emulator-GPU warnings (`WebGL1 blocklisted`, `tile memory limits exceeded`) |

**Still worth doing before wide promotion:** install `dist/beforetube-android.apk`
on a real arm64 phone and confirm launch, playback, screen-off/background
playback, lock-screen controls, and a Bluetooth or wired headset button on a
physical device.
The arm64 artifact is built from the same sources and was verified statically
(signature, badging, dependencies, alignment); only the x86_64 variant was
executed on the emulator.

## Troubleshooting on a phone

| Symptom | Fix |
| --- | --- |
| “App not installed” / “Package appears to be invalid” | Download finished incompletely or the file was renamed; re-download and compare the SHA-256. An update fails if the installed copy was signed by another key — uninstall the old copy (this erases its data). |
| “Blocked by Play Protect” | More details → Install anyway (only for the official release with a matching checksum). |
| Loading screen stays on “Starting the local server…” | Wait 10–20 s on first launch; the extraction of ~40 files and Node start can be slow on low-end phones. Tap **Try again**. If it persists, check free storage and that Android System WebView is enabled. |
| Home feed empty, loading skeleton forever | The phone has no working connection to YouTube (captive portal, DNS filter, region block). API calls and playback need the network even though the server is local. |
| Blank video / player error | The persistent player shows a message specific to YouTube's error code (for example 153 = missing/invalid Referer or origin; 101/150 = owner disabled embedding; 100 = unavailable) with an **Open on YouTube** button. 2.0.2 loads from `localhost`, so error 153 should not occur in the app; if playback still fails, test the same video in Chrome or another network. WebGL warnings from the emulator are harmless. |
| No media controls or notification | Load a video first; the media notification appears only while a verified video is loaded. On Android 13+ the system renders Play/Pause, Next and Close from the app's `MediaSession`/`PlaybackState`. Make sure notifications are allowed for BeforeTube in system settings. Close is a deliberate button, so the ongoing notification cannot be swiped away by accident. |
| Playback stops when backgrounded or screen off | In a browser/PWA this depends on the browser; in the APK, exclude BeforeTube from aggressive OEM battery savers (Settings → Battery → unrestricted) and resume after pausing. The partial wake lock is held while playing/buffering and released on pause by design. |
| A link opens in Chrome instead of the app | Only `http://127.0.0.1:47821` and `localhost` stay in the WebView; all other http/https links open in the system browser by design. |
| Back button exits app | Back first exits fullscreen, then navigates the WebView back; pressing back at the start screen twice exits. |
| Library lost after switching builds | Android wipes app data when the signing key changes or the app is uninstalled. The release keystore in `android/keystore/` must be reused for every update. |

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
5. Strips `libnode.so` (`llvm-strip --strip-unneeded`: 83 MB → 65 MB).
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

- Increase `android:versionCode` (currently `20002`) and
  `android:versionName` (`2.0.2`) in
  [`android/app/AndroidManifest.xml`](../android/app/AndroidManifest.xml) for
  every published release. Update `version` in `package.json` to the same
  `versionName` (the build script checks they match).
- `MainActivity` extracts the web app into `filesDir/app` and records a
  `.version` marker. When `versionName` changes, it replaces `filesDir/app/`
  in full but keeps `filesDir/data/` (database, cache, home feed seed is only
  copied if `home.json` is missing).
- Node runs with `BEFORETUBE_ANDROID=1`, `HOST=127.0.0.1`, `PORT=47821`,
  `BEFORETUBE_DATA_DIR=filesDir/data`, `HOME=filesDir/data/home`,
  `TMPDIR=filesDir/data/tmp`, and `NODE_ENV=production`. The WebView user
  agent gets the suffix ` BeforeTubeAndroid/2.0.2`.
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
2. **Tag a GitHub release** (e.g. `v2.0.2`, target `main`), with a title and
   notes (use the template below, based on
   `fastlane/metadata/android/en-US/changelogs/20002.txt`).
3. **Upload release assets:**
   `dist/beforetube-android.apk` and `dist/beforetube-android.apk.sha256`.
   (The `.idsig` file is optional; upload it if your release process uses v4
   signatures, otherwise omit.)
4. **Verify the published artifact** by downloading it and checking the
   SHA-256 again, and confirm `GET /download/beforetube-android.apk` on your
   hosted instance either serves your `dist/` copy or redirects to the release.
5. **Keep checksums in sync.** The checksum above matches the `v2.0.2` release
   APK. Every rebuild produces a new checksum (signing timestamps change);
   update this file, `/android`, and the release notes when you upload a
   rebuilt APK. Never replace assets under an existing tag.
6. **Record the signing certificate** in the release notes (optional but helps
   users and repositories verify continuity): `b0eaff5c…dd14e`.

### GitHub release notes template

```markdown
## BeforeTube 2.0.2 for Android

Media controls and background playback. Self-contained APK: bundles its own
Node.js server, runs entirely on the phone. No hosting, no account, no ads, no
trackers.

- Notification, lock-screen, headset and Bluetooth controls: play/pause, next,
  seek, and Close (via Android MediaSession + MediaStyle notification).
- Videos keep playing with the app in the background or the screen off. A
  mediaPlayback foreground service and partial wake lock keep playback alive
  and release the wake lock on pause/Close.
- The notification shows title, channel, thumbnail and a seek bar. The web/PWA
  player also uses the browser Media Session API where available.
- New permissions are normal permissions (WAKE_LOCK, FOREGROUND_SERVICE,
  FOREGROUND_SERVICE_MEDIA_PLAYBACK) granted at install; no runtime prompts.
- Still strict: only videos verified as published before Nov 30, 2022.
- arm64-v8a, Android 7.0+ (minSdk 24), targetSdk 35, ~25.1 MB
- SHA-256: `ede569fb97e66f5a8fd2e43442aff232d581ef0b5e05121d6b14c75f70bbbd45`
- Signing certificate SHA-256: `b0eaff5c5ab17ef066ef3eeb38353f7442b303b50f80c8979ebf053d8abdd14e`

Assets:
- `beforetube-android.apk`
- `beforetube-android.apk.sha256`

Upgrading from 2.0.1 or 2.0.0: install over the existing app; same signing key,
local accounts and libraries are preserved.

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
  releases, verifies the SHA-256 if configured, and shows updates.
- **Bubblewrap/TWA:** not needed because the bundled-server APK exists and a
  TWA requires a hosted HTTPS PWA plus `assetlinks.json`. The PWA itself is
  installable directly from Chrome with no warnings.
- **Play Protect / unknown sources:** unavoidable for any APK distributed
  outside Play. The mitigation is the PWA option, an open checksum, the
  in-app `/android` guide, and a consistent signing certificate.
