package com.beforetube.app;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.MalformedURLException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * In-app updater for the self-contained Android APK.
 *
 * <p>Checks the official GitHub Releases feed for a newer version, downloads the
 * APK and its SHA-256 checksum inside the app, verifies the download, and hands
 * the verified file to Android's own package installer. Android always requires
 * the user to confirm the install in the system dialog; a normal app cannot
 * install silently. The first update also asks the user to allow "Install
 * unknown apps" for BeforeTube (the {@code REQUEST_INSTALL_PACKAGES} special
 * access). Accounts, playlists and the local database are untouched because the
 * update keeps the same package name and signing key.
 */
public final class AppUpdater {
  private static final String TAG = "BeforeTubeUpdate";

  static final String REPO = "S-hadowHeart/beforetube";
  static final String RELEASES_PAGE = "https://github.com/" + REPO + "/releases/latest";
  private static final String API_URL =
      "https://api.github.com/repos/" + REPO + "/releases/latest";
  private static final String APK_ASSET = "beforetube-android.apk";
  private static final String SHA_ASSET = "beforetube-android.apk.sha256";

  private static final int INSTALL_REQUEST_CODE = 39102;
  private static final int MAX_APK_BYTES = 100 * 1024 * 1024;
  private static final int MAX_SMALL_RESPONSE_BYTES = 1024 * 1024;
  private static final int MAX_SHA_BYTES = 8 * 1024;
  private static final long PROGRESS_INTERVAL_MS = 220L;
  private static final int CONNECT_TIMEOUT_MS = 15000;
  private static final int READ_TIMEOUT_MS = 30000;
  private static final Pattern SHA256_PATTERN = Pattern.compile("[0-9a-fA-F]{64}");

  /** The updater owned by the current Activity, used by UpdateInstallReceiver. */
  private static volatile AppUpdater active;

  private final MainActivity activity;
  private final Handler mainHandler = new Handler(Looper.getMainLooper());
  private final Object lock = new Object();

  private volatile boolean released = false;
  private volatile boolean cancelRequested = false;
  private volatile HttpURLConnection activeDownload = null;

  // Guarded by lock.
  private String state = "idle";
  private String message = "";
  private String currentVersion = "";
  private String latestVersion = "";
  private boolean updateAvailable = false;
  private String releaseUrl = RELEASES_PAGE;
  private String apkUrl = "";
  private String shaUrl = "";
  private long sizeBytes = 0;
  private long bytesDownloaded = 0;
  private int progress = 0;
  private boolean canInstall = false;
  private long checkedAt = 0;
  private Thread worker = null;

  // Written from the WebView bridge thread and Android Settings return; read
  // on the UI thread in onHostResume.
  private volatile boolean pendingAfterPermission = false;

  AppUpdater(MainActivity activity, String fallbackVersion) {
    this.activity = activity;
    this.currentVersion = readInstalledVersion(fallbackVersion);
    this.canInstall = canInstallNow();
    active = this;
  }

  // ---------------------------------------------------------------------------
  // Commands from the web UI
  // ---------------------------------------------------------------------------

  /** Reloads the changelog/version info from GitHub Releases. */
  void checkForUpdate() {
    if (released) return;
    synchronized (lock) {
      if (isBusyLocked()) return;
      state = "checking";
      message = "";
      progress = 0;
      bytesDownloaded = 0;
      latestVersion = "";
      updateAvailable = false;
      apkUrl = "";
      shaUrl = "";
      sizeBytes = 0;
      canInstall = canInstallNow();
      cancelRequested = false;
      startWorkerLocked(this::runCheck, "BeforeTubeUpdateCheck");
    }
    emit();
  }

  /**
   * Starts (or retries) the verified download + package-install flow. If no
   * release has been checked yet it checks first and the UI asks the user to
   * tap again once the new version is shown.
   */
  void downloadAndInstallUpdate() {
    if (released) return;
    boolean needCheck;
    boolean needPermission;
    synchronized (lock) {
      if (isBusyLocked()) return;
      needCheck = !updateAvailable || latestVersion.isEmpty() || apkUrl.isEmpty() || shaUrl.isEmpty();
      needPermission = !needCheck && !canInstallNow();
    }
    if (needCheck) {
      checkForUpdate();
      return;
    }
    if (needPermission) {
      pendingAfterPermission = true;
      synchronized (lock) {
        state = "permission-required";
        message =
            "Allow BeforeTube to install updates, then come back — the update continues automatically.";
        canInstall = false;
      }
      emit();
      openInstallSettingsOnUiThread();
      return;
    }
    startDownload();
  }

  /** Cancels an in-progress download. The partial file is discarded. */
  void cancelAppUpdate() {
    synchronized (lock) {
      if (!"downloading".equals(state) && !"verifying".equals(state)) return;
    }
    cancelRequested = true;
    HttpURLConnection connection = activeDownload;
    if (connection != null) {
      try {
        connection.disconnect();
      } catch (Exception ignored) {
        // Already closed.
      }
    }
  }

  /** Opens Android's "Install unknown apps" screen for BeforeTube. */
  void openInstallPermissionSettings() {
    if (released) return;
    pendingAfterPermission = true;
    openInstallSettingsOnUiThread();
  }

  /** Called when the Activity resumes (for example back from Android Settings). */
  void onHostResume() {
    if (released) return;
    boolean can = canInstallNow();
    boolean changed = false;
    synchronized (lock) {
      if (canInstall != can) {
        canInstall = can;
        changed = true;
      }
      if (pendingAfterPermission) {
        pendingAfterPermission = false;
        changed = true;
        if (can && "permission-required".equals(state) && updateAvailable) {
          state = "downloading";
          message = "";
          progress = 0;
          bytesDownloaded = 0;
          cancelRequested = false;
          startWorkerLocked(this::runDownload, "BeforeTubeUpdateDownload");
        }
      }
    }
    if (changed) emit();
  }

  /** Returns the current state for the web UI to sync against on page load. */
  String snapshotJson() {
    synchronized (lock) {
      return snapshotLocked().toString();
    }
  }

  void release() {
    released = true;
    cancelRequested = true;
    HttpURLConnection connection = activeDownload;
    if (connection != null) {
      try {
        connection.disconnect();
      } catch (Exception ignored) {
        // Already closed.
      }
    }
    if (active == this) active = null;
  }

  // ---------------------------------------------------------------------------
  // Receiving the installer status (via UpdateInstallReceiver)
  // ---------------------------------------------------------------------------

  /** Called by UpdateInstallReceiver with the PackageInstaller status intent. */
  @SuppressWarnings("deprecation")
  static void handleInstallResult(Context context, Intent intent) {
    if (context == null || intent == null) return;
    int status =
        intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
    String statusMessage = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
    AppUpdater updater = active;

    if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
      Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
      if (confirm == null) {
        if (updater != null) {
          updater.onInstallStatus(
              PackageInstaller.STATUS_FAILURE,
              "Android didn't return an install confirmation screen.");
        }
        return;
      }
      // Prefer the live Activity: it is the visible task that asked for the
      // update, so Android's background-activity-launch rules allow the system
      // installer confirmation to appear on top of it.
      Context launcher = updater != null && !updater.released ? updater.activity : context;
      if (!(launcher instanceof Activity)) {
        confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      }
      try {
        launcher.startActivity(confirm);
      } catch (Exception error) {
        Log.w(TAG, "Could not start the package installer", error);
        if (updater != null) updater.onInstallLaunchFailed(error);
        return;
      }
    }

    if (updater != null) updater.onInstallStatus(status, statusMessage);
  }

  private void onInstallLaunchFailed(Exception error) {
    synchronized (lock) {
      state = "error";
      message = "Couldn't open the Android installer. Try again in a moment.";
      progress = 0;
      bytesDownloaded = 0;
    }
    emit();
  }

  private void onInstallStatus(int status, String statusMessage) {
    if (released) return;
    String detail = statusMessage == null ? "" : statusMessage.trim();
    if (detail.length() > 240) detail = detail.substring(0, 240);
    synchronized (lock) {
      canInstall = canInstallNow();
      switch (status) {
        case PackageInstaller.STATUS_PENDING_USER_ACTION:
          state = "confirming";
          message = "Finish in the Android installer.";
          break;
        case PackageInstaller.STATUS_SUCCESS:
          state = "installed";
          message = "Update installed — reopen BeforeTube to use the new version.";
          updateAvailable = false;
          progress = 0;
          bytesDownloaded = 0;
          break;
        case PackageInstaller.STATUS_FAILURE_ABORTED:
          state = updateAvailable ? "available" : "idle";
          message = "Update cancelled. You can try again whenever you like.";
          progress = 0;
          bytesDownloaded = 0;
          break;
        case PackageInstaller.STATUS_FAILURE_BLOCKED:
          state = "error";
          message =
              "Android blocked the install. Allow \u201CInstall unknown apps\u201D for BeforeTube, then try again.";
          progress = 0;
          bytesDownloaded = 0;
          break;
        case PackageInstaller.STATUS_FAILURE_CONFLICT:
          state = "error";
          message =
              "Android reported a package conflict. Updates must use the same signing key and a higher version.";
          progress = 0;
          bytesDownloaded = 0;
          break;
        case PackageInstaller.STATUS_FAILURE_STORAGE:
          state = "error";
          message = "Not enough free storage to install the update.";
          progress = 0;
          bytesDownloaded = 0;
          break;
        case PackageInstaller.STATUS_FAILURE_INCOMPATIBLE:
          state = "error";
          message = "This update isn't compatible with this device.";
          progress = 0;
          bytesDownloaded = 0;
          break;
        default:
          state = "error";
          message =
              detail.isEmpty()
                  ? "Android couldn't install the update. Try again."
                  : "Android couldn't install the update: " + detail;
          progress = 0;
          bytesDownloaded = 0;
          break;
      }
    }
    emit();
  }

  // ---------------------------------------------------------------------------
  // Checking GitHub Releases
  // ---------------------------------------------------------------------------

  private void runCheck() {
    try {
      JSONObject release = fetchJson(API_URL);
      if (released) return;
      if (release.optBoolean("draft", false) || release.optBoolean("prerelease", false)) {
        throw new UpdateException("The latest GitHub release isn't published yet. Try again soon.");
      }
      String version = normalizeVersion(release.optString("tag_name", ""));
      if (version.isEmpty()) {
        throw new UpdateException("GitHub returned an unexpected release version.");
      }

      String foundApk = "";
      String foundSha = "";
      long foundSize = 0;
      JSONArray assets = release.optJSONArray("assets");
      for (int i = 0; assets != null && i < assets.length(); i++) {
        JSONObject asset = assets.optJSONObject(i);
        if (asset == null) continue;
        String name = asset.optString("name", "");
        if (APK_ASSET.equals(name)) {
          foundApk = asset.optString("browser_download_url", "");
          foundSize = asset.optLong("size", 0);
        } else if (SHA_ASSET.equals(name)) {
          foundSha = asset.optString("browser_download_url", "");
        }
      }
      if (!isAllowedDownloadUrl(foundApk) || !isAllowedDownloadUrl(foundSha)) {
        throw new UpdateException(
            "The latest release doesn't include the expected APK and checksum yet. Try again soon.");
      }
      if (foundSize <= 0 || foundSize > MAX_APK_BYTES) {
        throw new UpdateException("The latest release's APK size looks wrong. Try again soon.");
      }

      String htmlUrl = release.optString("html_url", "");
      if (!htmlUrl.startsWith("https://github.com/")) htmlUrl = RELEASES_PAGE;

      // The newest release's file can be kept for a retry, but stale APKs from
      // older versions only take up space in the cache.
      File dir = updatesDir();
      if (dir.isDirectory()) {
        cleanupOldFiles(dir, new File(dir, "beforetube-" + version + ".apk"));
      }

      boolean newer;
      long now = System.currentTimeMillis();
      synchronized (lock) {
        currentVersion = readInstalledVersion(currentVersion);
        newer = compareVersions(version, currentVersion) > 0;
        latestVersion = version;
        updateAvailable = newer;
        apkUrl = foundApk;
        shaUrl = foundSha;
        sizeBytes = foundSize;
        releaseUrl = htmlUrl;
        checkedAt = now;
        progress = 0;
        bytesDownloaded = 0;
        message = "";
        canInstall = canInstallNow();
        state = newer ? "available" : "up-to-date";
      }
      emit();
    } catch (UpdateException error) {
      failCheck(error.getMessage());
    } catch (IOException error) {
      Log.w(TAG, "Update check failed", error);
      if (released) return;
      failCheck("Couldn't reach GitHub Releases. Check your internet connection and try again.");
    } catch (Exception error) {
      Log.w(TAG, "Unexpected update check failure", error);
      if (released) return;
      failCheck("GitHub sent an unexpected response while checking for updates.");
    }
  }

  private void failCheck(String errorMessage) {
    if (released) return;
    synchronized (lock) {
      state = "error";
      message = errorMessage == null || errorMessage.isEmpty()
          ? "Couldn't check for updates. Try again."
          : errorMessage;
      updateAvailable = false;
      progress = 0;
      bytesDownloaded = 0;
      canInstall = canInstallNow();
    }
    emit();
  }

  private JSONObject fetchJson(String url) throws IOException, UpdateException {
    HttpURLConnection connection = openConnection(url, "application/vnd.github+json");
    try {
      int code = connection.getResponseCode();
      if (code == 403 || code == 429) {
        throw new UpdateException(
            "GitHub's update service is busy (API rate limit). Try again in a few minutes.");
      }
      if (code == 404) {
        throw new UpdateException("No published release was found on GitHub yet.");
      }
      if (code != 200) {
        throw new UpdateException("GitHub returned HTTP " + code + " while checking for updates.");
      }
      try (InputStream in = connection.getInputStream()) {
        String body = readText(in, MAX_SMALL_RESPONSE_BYTES);
        return new JSONObject(body);
      }
    } catch (org.json.JSONException error) {
      throw new UpdateException("GitHub sent an unexpected response while checking for updates.");
    } finally {
      connection.disconnect();
    }
  }

  // ---------------------------------------------------------------------------
  // Downloading, verifying and installing
  // ---------------------------------------------------------------------------

  private void startDownload() {
    synchronized (lock) {
      if (released || isBusyLocked()) return;
      if (!updateAvailable || latestVersion.isEmpty() || apkUrl.isEmpty() || shaUrl.isEmpty()) {
        return;
      }
      state = "downloading";
      message = "";
      progress = 0;
      bytesDownloaded = 0;
      canInstall = canInstallNow();
      cancelRequested = false;
      startWorkerLocked(this::runDownload, "BeforeTubeUpdateDownload");
    }
    emit();
  }

  private void runDownload() {
    String version;
    String downloadUrl;
    String checksumUrl;
    synchronized (lock) {
      version = latestVersion;
      downloadUrl = apkUrl;
      checksumUrl = shaUrl;
    }

    File partFile = null;
    boolean installing = false;
    try {
      if (!canInstallNow()) {
        pendingAfterPermission = true;
        synchronized (lock) {
          state = "permission-required";
          message =
              "Allow BeforeTube to install updates, then come back — the update continues automatically.";
          canInstall = false;
        }
        emit();
        openInstallSettingsOnUiThread();
        return;
      }

      File dir = updatesDir();
      if (!dir.isDirectory() && !dir.mkdirs()) {
        throw new UpdateException("Couldn't create the update folder on this device.");
      }
      File target = new File(dir, "beforetube-" + version + ".apk");
      cleanupOldFiles(dir, target);

      String expectedSha = fetchChecksum(checksumUrl);
      if (cancelRequested) {
        handleCancelled(null);
        return;
      }

      File cached = validCachedFile(target, expectedSha);
      if (cached != null) {
        synchronized (lock) {
          bytesDownloaded = cached.length();
          progress = 100;
        }
      } else {
        if (target.exists() && !target.delete()) {
          Log.w(TAG, "Could not remove stale update file " + target.getName());
        }
        partFile = new File(dir, target.getName() + ".part");
        if (partFile.exists() && !partFile.delete()) {
          throw new UpdateException("Couldn't replace an older partial download.");
        }
        downloadApk(downloadUrl, partFile, expectedSha, target);
        partFile = null;
        if (cancelRequested) {
          handleCancelled(target);
          return;
        }
      }

      // Verify the on-disk file again before handing it to Android.
      setState("verifying", "Checking the update's SHA-256 checksum…");
      String actualSha = sha256(target);
      if (!expectedSha.equalsIgnoreCase(actualSha)) {
        deleteQuietly(target);
        throw new UpdateException(
            "Checksum mismatch — the downloaded update was discarded. Nothing was installed.");
      }
      if (target.length() <= 0 || target.length() > MAX_APK_BYTES) {
        deleteQuietly(target);
        throw new UpdateException("The downloaded update file looks wrong. Please try again.");
      }
      if (cancelRequested) {
        handleCancelled(target);
        return;
      }

      installing = true;
      installApk(target);
      installing = false;
    } catch (UpdateException error) {
      if (cancelRequested) {
        handleCancelled(partFile != null ? partFile : null);
      } else {
        failDownload(error.getMessage());
      }
    } catch (IOException error) {
      if (cancelRequested) {
        handleCancelled(partFile != null ? partFile : null);
      } else {
        Log.w(TAG, "Update download failed", error);
        if (!released) {
          failDownload("The update download was interrupted. Check your connection and try again.");
        }
      }
    } catch (Exception error) {
      Log.w(TAG, "Unexpected update install failure", error);
      if (!released) {
        if (error instanceof SecurityException) {
          failDownload(
              "Android blocked the installer. Allow \u201CInstall unknown apps\u201D for BeforeTube and try again.");
        } else {
          failDownload("The update couldn't be installed. Please try again.");
        }
      }
    } finally {
      if (partFile != null) deleteQuietly(partFile);
      if (installing) {
        // installApk failed after creating a session; it already abandoned it.
        Log.w(TAG, "Install did not complete");
      }
    }
  }

  private void downloadApk(String url, File partFile, String expectedSha, File target)
      throws IOException, UpdateException {
    HttpURLConnection connection = openConnection(url, "application/octet-stream");
    activeDownload = connection;
    try {
      if (cancelRequested) throw new CancelledException();
      int code = connection.getResponseCode();
      if (code != 200) {
        throw new UpdateException("The update download returned HTTP " + code + ".");
      }
      long total = connection.getContentLengthLong();
      if (total > MAX_APK_BYTES) {
        throw new UpdateException("The update file is larger than expected.");
      }
      MessageDigest digest = MessageDigest.getInstance("SHA-256");
      long downloaded = 0;
      long lastEmit = 0;
      byte[] buffer = new byte[64 * 1024];
      try (InputStream in = connection.getInputStream();
          OutputStream out = new FileOutputStream(partFile)) {
        int read;
        while ((read = in.read(buffer)) != -1) {
          if (cancelRequested) throw new CancelledException();
          if (read == 0) continue;
          downloaded += read;
          if (downloaded > MAX_APK_BYTES) {
            throw new UpdateException("The update file is larger than expected.");
          }
          out.write(buffer, 0, read);
          digest.update(buffer, 0, read);
          long now = System.currentTimeMillis();
          if (now - lastEmit >= PROGRESS_INTERVAL_MS) {
            lastEmit = now;
            int pct = total > 0 ? (int) Math.min(99L, downloaded * 100L / total) : -1;
            setProgress(pct, downloaded);
          }
        }
        out.flush();
      }
      if (cancelRequested) throw new CancelledException();
      if (downloaded <= 0) {
        throw new UpdateException("The update download was empty. Please try again.");
      }
      if (total > 0 && downloaded != total) {
        throw new UpdateException("The update download was incomplete. Please try again.");
      }
      String actualSha = hex(digest.digest());
      if (!expectedSha.equalsIgnoreCase(actualSha)) {
        throw new UpdateException(
            "Checksum mismatch — the downloaded update was discarded. Nothing was installed.");
      }
      if (target.exists() && !target.delete()) {
        throw new UpdateException("Couldn't replace the old update file.");
      }
      if (!partFile.renameTo(target)) {
        throw new UpdateException("Couldn't save the verified update file.");
      }
      synchronized (lock) {
        bytesDownloaded = downloaded;
        progress = 100;
      }
    } catch (java.security.NoSuchAlgorithmException impossible) {
      throw new UpdateException("SHA-256 isn't available on this device.");
    } catch (CancelledException cancelled) {
      // Caller sees cancelRequested and turns this into the cancelled state.
      throw new IOException("cancelled");
    } finally {
      activeDownload = null;
      connection.disconnect();
    }
  }

  private String fetchChecksum(String url) throws IOException, UpdateException {
    HttpURLConnection connection = openConnection(url, "text/plain");
    try {
      int code = connection.getResponseCode();
      if (code != 200) {
        throw new UpdateException(
            "Couldn't read the release's SHA-256 checksum, so the update wasn't downloaded.");
      }
      String body;
      try (InputStream in = connection.getInputStream()) {
        body = readText(in, MAX_SHA_BYTES);
      }
      Matcher matcher = SHA256_PATTERN.matcher(body);
      if (!matcher.find()) {
        throw new UpdateException(
            "The release's SHA-256 checksum is missing or malformed, so the update wasn't downloaded.");
      }
      return matcher.group().toLowerCase(Locale.ROOT);
    } finally {
      connection.disconnect();
    }
  }

  private File validCachedFile(File target, String expectedSha) {
    if (target == null || !target.isFile()) return null;
    long length = target.length();
    if (length <= 0 || length > MAX_APK_BYTES) return null;
    try {
      if (expectedSha.equalsIgnoreCase(sha256(target))) return target;
    } catch (Exception ignored) {
      // Re-download below.
    }
    deleteQuietly(target);
    return null;
  }

  private void installApk(File apk) throws IOException, UpdateException {
    PackageInstaller installer = activity.getPackageManager().getPackageInstaller();
    PackageInstaller.SessionParams params =
        new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
    params.setSize(apk.length());
    int sessionId;
    try {
      sessionId = installer.createSession(params);
    } catch (SecurityException denied) {
      throw new UpdateException(
          "Android blocked the installer. Allow \u201CInstall unknown apps\u201D for BeforeTube and try again.");
    }
    PackageInstaller.Session session = null;
    boolean committed = false;
    try {
      session = installer.openSession(sessionId);
      try (InputStream in = new FileInputStream(apk);
          OutputStream out = session.openWrite("base.apk", 0, apk.length())) {
        byte[] buffer = new byte[64 * 1024];
        int read;
        while ((read = in.read(buffer)) != -1) {
          if (cancelRequested) throw new CancelledException();
          if (read > 0) out.write(buffer, 0, read);
        }
        session.fsync(out);
      }
      if (cancelRequested) throw new CancelledException();
      PendingIntent statusIntent = installPendingIntent();
      session.commit(statusIntent.getIntentSender());
      committed = true;
    } catch (CancelledException cancelled) {
      throw new IOException("cancelled");
    } catch (SecurityException denied) {
      throw new UpdateException(
          "Android blocked the installer. Allow \u201CInstall unknown apps\u201D for BeforeTube and try again.");
    } finally {
      if (session != null) {
        try {
          session.close();
        } catch (Exception ignored) {
          // Session was already abandoned.
        }
      }
      if (!committed) {
        try {
          installer.abandonSession(sessionId);
        } catch (Exception ignored) {
          // Already gone.
        }
      }
    }
    synchronized (lock) {
      state = "confirming";
      message = "Finish in the Android installer.";
      canInstall = canInstallNow();
    }
    emit();
  }

  private PendingIntent installPendingIntent() {
    Intent intent = new Intent(activity, UpdateInstallReceiver.class);
    intent.setAction("com.beforetube.app.update.INSTALL_STATUS");
    int flags = PendingIntent.FLAG_UPDATE_CURRENT;
    if (Build.VERSION.SDK_INT >= 31) flags |= PendingIntent.FLAG_MUTABLE;
    return PendingIntent.getBroadcast(activity, INSTALL_REQUEST_CODE, intent, flags);
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  private void openInstallSettingsOnUiThread() {
    mainHandler.post(
        () -> {
          if (released) return;
          try {
            Intent intent;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
              intent =
                  new Intent(
                      Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                      Uri.parse("package:" + activity.getPackageName()));
            } else {
              intent = new Intent(Settings.ACTION_SECURITY_SETTINGS);
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(intent);
          } catch (Exception error) {
            Log.w(TAG, "Could not open install permission settings", error);
            synchronized (lock) {
              state = "error";
              message =
                  "Couldn't open Android settings. Allow \u201CInstall unknown apps\u201D for BeforeTube in Settings, then try again.";
            }
            emit();
          }
        });
  }

  private void handleCancelled(File partial) {
    if (partial != null) deleteQuietly(partial);
    if (released) return;
    synchronized (lock) {
      if (updateAvailable) {
        state = "available";
        message = "Update cancelled. You can try again whenever you like.";
      } else {
        state = "idle";
        message = "";
      }
      progress = 0;
      bytesDownloaded = 0;
      canInstall = canInstallNow();
    }
    emit();
  }

  private void failDownload(String errorMessage) {
    if (released) return;
    synchronized (lock) {
      state = "error";
      message =
          errorMessage == null || errorMessage.isEmpty()
              ? "The update couldn't be installed. Please try again."
              : errorMessage;
      progress = 0;
      bytesDownloaded = 0;
      canInstall = canInstallNow();
    }
    emit();
  }

  private void setState(String newState, String newMessage) {
    synchronized (lock) {
      state = newState;
      message = newMessage == null ? "" : newMessage;
      canInstall = canInstallNow();
    }
    emit();
  }

  private void setProgress(int pct, long downloaded) {
    synchronized (lock) {
      progress = pct;
      bytesDownloaded = downloaded;
    }
    emit();
  }

  private boolean isBusyLocked() {
    return "checking".equals(state)
        || "downloading".equals(state)
        || "verifying".equals(state)
        || "confirming".equals(state);
  }

  private void startWorkerLocked(Runnable task, String name) {
    Thread thread = new Thread(task, name);
    thread.setDaemon(true);
    worker = thread;
    thread.start();
  }

  private JSONObject snapshotLocked() {
    JSONObject out = new JSONObject();
    try {
      out.put("state", state);
      out.put("message", message);
      out.put("currentVersion", currentVersion);
      out.put("latestVersion", latestVersion);
      out.put("updateAvailable", updateAvailable);
      out.put("releaseUrl", releaseUrl);
      out.put("sizeBytes", sizeBytes);
      out.put("bytesDownloaded", bytesDownloaded);
      out.put("progress", progress);
      out.put("canInstall", canInstall);
      out.put("checkedAt", checkedAt);
    } catch (Exception ignored) {
      // JSONObject only rejects NaN/Infinity; every value above is a string,
      // boolean or long.
    }
    return out;
  }

  private void emit() {
    if (released) return;
    final String json = snapshotJson();
    mainHandler.post(
        () -> {
          if (!released) activity.dispatchUpdateEvent(json);
        });
  }

  private HttpURLConnection openConnection(String url, String accept) throws IOException {
    HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
    connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
    connection.setReadTimeout(READ_TIMEOUT_MS);
    connection.setInstanceFollowRedirects(true);
    connection.setUseCaches(false);
    connection.setRequestProperty("User-Agent", "BeforeTube-Android/" + currentVersion);
    connection.setRequestProperty("Accept", accept);
    return connection;
  }

  private File updatesDir() {
    return new File(activity.getCacheDir(), "updates");
  }

  private void cleanupOldFiles(File dir, File keep) {
    File[] files = dir.listFiles();
    if (files == null) return;
    String keepName = keep == null ? "" : keep.getName();
    for (File file : files) {
      String name = file.getName();
      if (name.equals(keepName) || name.equals(keepName + ".part")) continue;
      if (name.startsWith("beforetube-") && (name.endsWith(".apk") || name.endsWith(".part"))) {
        deleteQuietly(file);
      }
    }
  }

  private boolean canInstallNow() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      try {
        return activity.getPackageManager().canRequestPackageInstalls();
      } catch (Exception ignored) {
        return false;
      }
    }
    return true;
  }

  private String readInstalledVersion(String fallback) {
    try {
      String version =
          activity.getPackageManager().getPackageInfo(activity.getPackageName(), 0).versionName;
      if (version != null && !version.isEmpty()) return version;
    } catch (Exception ignored) {
      // Fall back to the bundled version.
    }
    return fallback;
  }

  static boolean isAllowedDownloadUrl(String url) {
    if (url == null) return false;
    try {
      URL parsed = new URL(url);
      if (!"https".equalsIgnoreCase(parsed.getProtocol())) return false;
      if (!"github.com".equalsIgnoreCase(parsed.getHost())) return false;
      String path = parsed.getPath();
      String expected = "/" + REPO + "/releases/download/";
      return path != null
          && path.startsWith(expected)
          && path.length() > expected.length()
          && parsed.getUserInfo() == null
          && (parsed.getPort() == -1 || parsed.getPort() == 443);
    } catch (MalformedURLException error) {
      return false;
    }
  }

  static String normalizeVersion(String tag) {
    if (tag == null) return "";
    String value = tag.trim();
    if (value.startsWith("v") || value.startsWith("V")) value = value.substring(1);
    return value.matches("\\d+(\\.\\d+){1,3}") ? value : "";
  }

  static int compareVersions(String a, String b) {
    String[] left = a.split("\\.");
    String[] right = b.split("\\.");
    int count = Math.max(left.length, right.length);
    for (int i = 0; i < count; i++) {
      int x = i < left.length ? parseInt(left[i]) : 0;
      int y = i < right.length ? parseInt(right[i]) : 0;
      if (x != y) return x < y ? -1 : 1;
    }
    return 0;
  }

  private static int parseInt(String value) {
    try {
      return Integer.parseInt(value);
    } catch (Exception ignored) {
      return 0;
    }
  }

  private static String readText(InputStream in, int maxBytes) throws IOException {
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    byte[] buffer = new byte[8 * 1024];
    int total = 0;
    int read;
    while ((read = in.read(buffer)) != -1) {
      total += read;
      if (total > maxBytes) throw new IOException("Response too large");
      out.write(buffer, 0, read);
    }
    return new String(out.toByteArray(), StandardCharsets.UTF_8);
  }

  private static String sha256(File file) throws IOException {
    try {
      MessageDigest digest = MessageDigest.getInstance("SHA-256");
      try (InputStream in = new FileInputStream(file)) {
        byte[] buffer = new byte[64 * 1024];
        int read;
        while ((read = in.read(buffer)) != -1) {
          if (read > 0) digest.update(buffer, 0, read);
        }
      }
      return hex(digest.digest());
    } catch (java.security.NoSuchAlgorithmException impossible) {
      throw new IOException("SHA-256 unavailable", impossible);
    }
  }

  private static String hex(byte[] bytes) {
    StringBuilder out = new StringBuilder(bytes.length * 2);
    for (byte value : bytes) {
      out.append(String.format(Locale.ROOT, "%02x", value & 0xff));
    }
    return out.toString();
  }

  private static void deleteQuietly(File file) {
    if (file != null && file.exists()) {
      //noinspection ResultOfMethodCallIgnored
      file.delete();
    }
  }

  private static final class UpdateException extends Exception {
    UpdateException(String message) {
      super(message);
    }
  }

  /** Marker exception so cancels aren't reported as network failures. */
  private static final class CancelledException extends Exception {
    CancelledException() {
      super("cancelled");
    }
  }
}
