# BeforeTube Android shell

A deliberately small native shell that runs the **exact same zero-dependency
BeforeTube server and web app** on an Android phone, with no hosting required.

```
WebView (http://localhost:47821)  ──HTTP──▶  127.0.0.1:47821  ──▶  Node.js 24 (libnode.so, nodejs-mobile)
                                                                     └─ server.js + src/ + public/  (extracted to filesDir/app)
```

- **No Gradle, no Android Studio, no androidx.** The APK is assembled from the
  command line by [`scripts/build-android.mjs`](../scripts/build-android.mjs),
  so the build is reproducible in a terminal or CI.
- **No Java dependencies** other than the Android framework
  (`android.jar`) and the JDK's own tools.
- **Same code as the web app.** The build script copies `server.js`,
  `package.json`, `src/`, and `public/` into the APK's assets; the Activity
  extracts them on first launch (or after an app update) and runs
  `server.js` with `libnode.so`.
- **Loopback only.** The bundled server binds `127.0.0.1:47821`; the WebView
  loads `http://localhost:47821/` (localhost resolves to the same loopback
  server and works as a YouTube embed origin, unlike the bare `127.0.0.1` IP).
  The network-security config blocks cleartext everywhere else. The manifest
  requests `INTERNET`, `ACCESS_NETWORK_STATE`, plus the normal media-playback
  permissions `WAKE_LOCK`, `FOREGROUND_SERVICE`, and
  `FOREGROUND_SERVICE_MEDIA_PLAYBACK`; none of them triggers a runtime prompt.
  `REQUEST_INSTALL_PACKAGES` is declared only for the in-app updater: it is
  Android's special "Install unknown apps" access, granted once by the user in
  system settings, and Android still shows its own install confirmation every
  time.
- **In-app updates.** From 2.0.3, `AppUpdater` checks the latest published
  GitHub release (`S-hadowHeart/beforetube`, assets `beforetube-android.apk` +
  `beforetube-android.apk.sha256`, download URLs restricted to the repo's
  `releases/download/` path, drafts/prereleases skipped), downloads into
  `cacheDir/updates/`, verifies SHA-256 while streaming and on disk, then
  commits a `PackageInstaller` session. `UpdateInstallReceiver` (not exported)
  shows Android's confirmation screen and reports the result. The web UI is
  shared `public/js/android-update.js`: the account-menu **Update app** entry,
  the sidebar version button, the update modal, and the `/android` page card
  when opened inside the APK. The bridge exposes `getUpdateState`,
  `checkForAppUpdate`, `downloadAppUpdate`, `cancelAppUpdate`, and
  `openInstallPermission`; state is pushed back with
  `window.__beforetubeUpdateEvent(json)`. Auto-check runs at most every 12
  hours and a new version notifies once. Same signing key + higher
  `versionCode` keeps accounts and the library.
- **System media controls.** The web player reports its state through the
  `BeforeTubeAndroid.updateMediaState(json)` JavaScript bridge. The shell
  publishes a native `MediaSession` and `MediaStyle` notification (title,
  channel, artwork, seek bar, play/pause, next, Close) and sends notification
  buttons, media-session commands and headset/Bluetooth key events back to the
  player. Android 13+ System UI builds its buttons from `PlaybackState`; the
  Close button is a custom action there (and a regular notification action for
  older releases).
- **Background + screen-off playback.** A non-exported `PlaybackService`
  (foreground service type `mediaPlayback`) reuses the media notification to
  keep the process alive while a video is loaded, and a partial wake lock
  (`BeforeTube:playback`) is held only while playing/buffering. `MainActivity`
  suppresses the WebView's `GONE` window visibility while media is active and
  restores it when the player closes. Pausing releases the wake lock but keeps
  the service and notification so playback can resume from the lock screen;
  Close stops the service, cancels the notification and clears the session.

## Layout

| Path | Purpose |
| --- | --- |
| `app/AndroidManifest.xml` | Package `com.beforetube.app`, launcher activity, permissions, `extractNativeLibs=true`, API 24–35 |
| `app/java/com/beforetube/app/MainActivity.java` | WebView host, asset extraction, Node startup + health poll, loading/error UI, external links, fullscreen video, back handling, `MediaBridge` JS interface (media + updater), visibility sync |
| `app/java/com/beforetube/app/AppUpdater.java` | In-app updater: GitHub release check, SHA-256-verified download into app cache, `PackageInstaller` session, permission + resume handling, state snapshots |
| `app/java/com/beforetube/app/UpdateInstallReceiver.java` | Non-exported receiver for the installer session result; launches Android's confirmation screen |
| `app/java/com/beforetube/app/AndroidMediaControls.java` | `MediaSession`, `MediaStyle` notification, artwork loader, notification/session/media-button action handling, foreground-service + wake-lock lifecycle |
| `app/java/com/beforetube/app/PlaybackService.java` | Non-exported `mediaPlayback` foreground service reusing the media notification (notification ID `47821`) |
| `app/java/com/beforetube/app/MediaActionReceiver.java` | Non-exported receiver for notification action broadcasts (play, pause, next, dismiss/close) |
| `app/res/drawable/ic_media_*.xml` | Notification and media-control vector icons |
| `app/cpp/native-lib.cpp` | JNI entry `Java_com_beforetube_app_MainActivity_startNode` → sets env → `node::Start()` |
| `app/res/` | App name, dark theme (with edge-to-edge opt-out on API 35), launcher icons (legacy + adaptive), network security config |
| `app/src/main/assets/beforetube/` | **Generated by the build script** — the bundled web app (gitignored) |
| `build/` | **Generated** intermediates (APK staging, classes, dex, native libs; gitignored) |
| `keystore/` | **Generated** release keystore + `keystore.properties` (gitignored — back it up, never commit it) |

## Build

Requirements: JDK 17+, Android SDK command-line tools, `unzip` and `zip`.

```bash
# One-time SDK install (paths are examples; any SDK root works)
export ANDROID_HOME="$HOME/Android/Sdk"          # macOS default: ~/Library/Android/sdk
"$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" \
  "platforms;android-35" "build-tools;35.0.1" "ndk;27.2.12479018" "platform-tools"

# Build the release APK
JAVA_HOME=/path/to/jdk17 ANDROID_HOME="$ANDROID_HOME" npm run android:build
```

The script:

1. Downloads `nodejs-mobile-android-24.24.0-0.zip` (Node.js 24.24.0 runtime from
   [`digidem/nodejs-mobile`](https://github.com/digidem/nodejs-mobile/releases/tag/v24.24.0-0))
   into `.cache/` and verifies its SHA-256
   (`8d563b4b51c3308a5ae97553294c890725b0bd71d7a2d24a2ba77d74115dbbc7`).
2. Copies the web app into `app/src/main/assets/beforetube/`.
3. Runs `aapt2 compile` + `aapt2 link`, `javac --release 8`, `d8`, then compiles
   `native-lib.cpp` with the NDK's `aarch64-linux-android24-clang++` against
   the bundled `libnode.so` headers.
4. Packages `libnode.so` (stripped), `libc++_shared.so`, and `libnative.so`
   into the APK along with the assets and `classes.dex`.
5. Generates a release keystore on first build (or uses your own), aligns with
   `zipalign -P 16`, signs with `apksigner`, verifies the signature, and writes
   `dist/beforetube-android.apk` + `dist/beforetube-android.apk.sha256`.

Output is ~25 MB (the compressed Node runtime dominates). The release APK
contains only the `arm64-v8a` ABI — every Android phone from the last several
years.

Useful environment overrides:

| Variable | Effect |
| --- | --- |
| `ANDROID_HOME` / `ANDROID_SDK_ROOT` | Android SDK root |
| `JAVA_HOME` | JDK 17+ (keytool, javac, d8, apksigner) |
| `BT_BUILD_TOOLS`, `BT_PLATFORM_JAR`, `BT_NDK` | Pin specific SDK components instead of auto-detecting the newest |
| `BT_NODE_RUNTIME_DIR` | Use an already-extracted nodejs-mobile directory (skips download) |
| `BT_CACHE_DIR` | Where downloads/caches live (default `.cache`) |
| `BT_ABI=x86_64` | Experimental emulator test build (not for phones); combine with `BT_OUTPUT=/tmp/bt-x86_64.apk` |
| `BT_OUTPUT` | Write the APK somewhere other than `dist/beforetube-android.apk` |
| `BT_SKIP_STRIP=1` | Keep debug symbols in `libnode.so` |
| `BT_KEYSTORE`, `BT_KEYSTORE_PASS`, `BT_KEY_ALIAS`, `BT_KEY_PASS`, `BT_KEY_DN` | Sign with an existing keystore or choose the new key's subject |

### Signing

On first run the build generates `keystore/release.keystore` (RSA 3072, PKCS12)
and `keystore/keystore.properties` with a random password. Both are gitignored.

> **Back up `android/keystore/` now.** Android only installs an update over an
> existing app when both APKs are signed with the same key. Losing the keystore
> means you cannot update installed copies (users must uninstall/reinstall), and
> you cannot publish that build to repositories keyed to its signature.

For CI, create your own keystore once and pass it via secrets/env (`BT_KEYSTORE`,
`BT_KEYSTORE_PASS`, `BT_KEY_ALIAS`, `BT_KEY_PASS`); never commit it.

### Version bumps

- `android:versionCode` / `android:versionName` in `app/AndroidManifest.xml`
  (currently `20003` / `2.0.3`) must increase for every published update.
- Keep `MainActivity`'s `appVersion` default (`2.0.3`), the JSON-LD versions and
  `public/sw.js` `VERSION` in sync, and add a
  `fastlane/metadata/android/en-US/changelogs/<versionCode>.txt` file.
- In-app updates compare the release tag's `X.Y.Z` numerically with the
  installed `versionName`, so always bump the version and `versionCode` for a
  new release; never re-upload assets under an existing tag.
- The extraction logic keys off `versionName`: when it changes, the Activity
  replaces `filesDir/app/` with the freshly bundled web app while keeping the
  user's `filesDir/data/` (accounts, playlists, history, subscriptions).
- `project.version` in `package.json` must match `versionName` in the manifest
  (the build script checks this) and is bundled into the web app metadata.

## Emulator test build

The release ABI is `arm64-v8a`. For a quick local test on an x86_64 host you
can build an emulator-only variant signed with the same key:

```bash
JAVA_HOME=... ANDROID_HOME=... BT_ABI=x86_64 BT_OUTPUT=/tmp/beforetube-x86_64.apk npm run android:build
"$ANDROID_HOME/platform-tools/adb" install -r /tmp/beforetube-x86_64.apk
```

To exercise the updater against GitHub, build a lower-version test variant
from a copy of the source (for example `2.0.1` / `versionCode 20001`), install
it, and run the check. The release assets are arm64-only, but the Android 15
x86_64 emulator can install the arm64 release over the test build; the
installer always stops for its own confirmation.

See [docs/ANDROID.md](../docs/ANDROID.md) for the full emulator, in-app updater,
media-control, release, and store-publishing walkthrough.
