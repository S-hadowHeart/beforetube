package com.beforetube.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.res.AssetManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * Single-activity shell for BeforeTube.
 *
 * <p>The app bundles Node.js (nodejs-mobile, libnode.so) and the exact same
 * zero-dependency web app that runs in a browser. On launch we extract the
 * bundled {server.js, src/, public/, package.json} into private app storage,
 * start Node on a background thread, wait for it to answer on loopback, and
 * then point a WebView at it. Nothing is ever downloaded except YouTube
 * metadata/thumbnails/players, and nothing is served to other devices.
 */
public class MainActivity extends Activity {
  private static final String TAG = "BeforeTube";

  // libnode binds IPv4 loopback only (HOST=127.0.0.1, set in native-lib.cpp),
  // but the WebView loads the app from http://localhost instead of the bare IP.
  // YouTube's embedded player rejects embeds whose page origin is a raw IP
  // address such as 127.0.0.1; "localhost" resolves to 127.0.0.1 in /etc/hosts
  // and is accepted as an embed origin.
  private static final String BIND_HOST = "127.0.0.1";
  private static final String APP_HOST = "localhost";
  private static final int NODE_PORT = 47821;
  private static final String BASE_URL = "http://" + APP_HOST + ":" + NODE_PORT + "/";

  private static final int PROBE_DELAY_MS = 250;
  private static final int STARTUP_PROBES = 110; // ~27 s for the first launch
  private static final int HEALTH_ATTEMPTS = 2;

  private static final int COLOR_BG = Color.parseColor("#0b0b0d");
  private static final int COLOR_TEXT = Color.parseColor("#f2f2f5");
  private static final int COLOR_MUTED = Color.parseColor("#9b9ba7");
  private static final int COLOR_ACCENT = Color.parseColor("#ff4d5e");
  private static final int COLOR_ACCENT_STRONG = Color.parseColor("#e6002e");

  static {
    // libnode.so (Node.js runtime) must be loaded before our tiny JNI bridge.
    System.loadLibrary("node");
    System.loadLibrary("native");
  }

  /**
   * Runs the bundled BeforeTube server inside libnode and blocks until Node exits.
   * Implemented in app/cpp/native-lib.cpp.
   */
  private native int startNode(String appDir, String entryScript, String dataDir, int port);

  private FrameLayout root;
  private MediaWebView webView;
  private AndroidMediaControls mediaControls;
  private AppUpdater appUpdater;
  private View loadingView;
  private TextView loadingStatus;
  private View errorView;
  private TextView errorDetail;

  private View fullscreenView;
  private WebChromeClient.CustomViewCallback fullscreenCallback;

  private String appVersion = "2.0.3";
  private volatile boolean destroyed = false;
  private volatile boolean nodeStarted = false;
  private volatile boolean nodeExited = false;
  private volatile int nodeExitCode = 0;
  private volatile boolean serverReady = false;

  private long lastBackPress = 0L;

  @Override
  protected void onCreate(Bundle savedInstanceState) {
    super.onCreate(savedInstanceState);
    appVersion = readVersionName();

    root = new FrameLayout(this);
    root.setBackgroundColor(COLOR_BG);

    webView = createWebView();
    mediaControls =
        new AndroidMediaControls(this, (action, valueMs) -> dispatchMediaAction(action, valueMs));
    appUpdater = new AppUpdater(this, appVersion);
    webView.addJavascriptInterface(new MediaBridge(), "BeforeTubeAndroid");
    root.addView(
        webView,
        new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

    loadingView = buildLoadingView();
    root.addView(
        loadingView,
        new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

    errorView = buildErrorView();
    errorView.setVisibility(View.GONE);
    root.addView(
        errorView,
        new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

    setContentView(root);
    startBoot();
  }

  private String readVersionName() {
    try {
      PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
      if (info.versionName != null && !info.versionName.isEmpty()) return info.versionName;
    } catch (Exception ignored) {
      // Fall through to the build-time default.
    }
    return "2.0.3";
  }

  @SuppressLint("SetJavaScriptEnabled")
  private MediaWebView createWebView() {
    MediaWebView view = new MediaWebView(this);
    view.setBackgroundColor(COLOR_BG);
    view.setOverScrollMode(View.OVER_SCROLL_NEVER);
    view.setVerticalScrollBarEnabled(false);

    WebSettings settings = view.getSettings();
    settings.setJavaScriptEnabled(true);
    settings.setDomStorageEnabled(true);
    settings.setDatabaseEnabled(true);
    // Playback is only ever started by a tap in the app, but the click reaches
    // the YouTube iframe through postMessage rather than a direct gesture.
    settings.setMediaPlaybackRequiresUserGesture(false);
    settings.setUserAgentString(settings.getUserAgentString() + " BeforeTubeAndroid/" + appVersion);
    settings.setAllowFileAccess(false);
    settings.setAllowContentAccess(false);
    settings.setSupportZoom(false);
    settings.setBuiltInZoomControls(false);
    settings.setDisplayZoomControls(false);
    settings.setUseWideViewPort(true);
    settings.setLoadWithOverviewMode(false);
    settings.setSupportMultipleWindows(false);
    settings.setJavaScriptCanOpenWindowsAutomatically(false);
    settings.setCacheMode(WebSettings.LOAD_DEFAULT);

    CookieManager cookies = CookieManager.getInstance();
    cookies.setAcceptCookie(true);
    cookies.setAcceptThirdPartyCookies(view, true);

    view.setWebViewClient(new BtWebViewClient());
    view.setWebChromeClient(new BtChromeClient());
    return view;
  }

  /**
   * WebView that can keep Chromium's page visibility at VISIBLE while a video is
   * loaded. When the Activity goes to the background, Android dispatches
   * onWindowVisibilityChanged(GONE); Chromium would then mark the page hidden
   * and the YouTube embed would pause itself. Skipping that one callback while
   * media is active lets audio continue behind the lock screen and other apps.
   * When playback is closed (or the Activity is destroyed) normal visibility is
   * restored so the WebView can pause and save battery.
   */
  private final class MediaWebView extends WebView {
    MediaWebView(Context context) {
      super(context);
    }

    @Override
    protected void onWindowVisibilityChanged(int visibility) {
      if (visibility == View.GONE && !destroyed && mediaControls != null
          && mediaControls.hasActiveMedia()) {
        return;
      }
      super.onWindowVisibilityChanged(visibility);
    }

    /** Re-applies the real window visibility after media becomes inactive. */
    void syncWindowVisibility() {
      if (!destroyed) super.onWindowVisibilityChanged(getWindowVisibility());
    }
  }

  // ---------------------------------------------------------------------------
  // Startup: extract bundled app, start Node, wait for health, load the WebView.
  // ---------------------------------------------------------------------------

  private void startBoot() {
    if (destroyed) return;
    if (nodeExited) {
      // Let "Try again" relaunch a Node process that failed during a previous attempt.
      nodeExited = false;
      nodeExitCode = 0;
      nodeStarted = false;
    }
    showLoading("Starting the archive\u2026");

    Thread boot =
        new Thread(
            () -> {
              boolean ok = probeHealth(HEALTH_ATTEMPTS);
              if (!ok) {
                synchronized (MainActivity.this) {
                  if (!nodeStarted) {
                    nodeStarted = true;
                    startNodeThread();
                  }
                }
                ok = waitForHealth(STARTUP_PROBES, PROBE_DELAY_MS);
              }
              final boolean ready = ok;
              final boolean exited = nodeExited;
              final int exitCode = nodeExitCode;
              runOnUiThread(
                  () -> {
                    if (destroyed) return;
                    if (ready) {
                      onServerReady();
                    } else {
                      String detail;
                      if (exited && exitCode != 0) {
                        detail =
                            "The bundled server stopped unexpectedly (exit code "
                                + exitCode
                                + "). Make sure local port "
                                + NODE_PORT
                                + " is free and try again.";
                      } else {
                        detail =
                            "The bundled server didn't answer on local port "
                                + NODE_PORT
                                + " in time.";
                      }
                      showError(detail);
                    }
                  });
            },
            "beforetube-boot");
    boot.start();
  }

  private void startNodeThread() {
    Thread nodeThread =
        new Thread(
            () -> {
              int code = -1;
              try {
                File appDir = new File(getFilesDir(), "app");
                File dataDir = new File(getFilesDir(), "data");
                new File(dataDir, "tmp").mkdirs();
                new File(dataDir, "home").mkdirs();
                prepareAppFiles(appDir, dataDir);
                String entry = new File(appDir, "server.js").getAbsolutePath();
                Log.i(TAG, "Launching bundled Node: " + entry + " (data " + dataDir + ")");
                code = startNode(appDir.getAbsolutePath(), entry, dataDir.getAbsolutePath(), NODE_PORT);
                Log.i(TAG, "Node exited with code " + code);
              } catch (Throwable error) {
                Log.e(TAG, "Failed to launch bundled Node", error);
              } finally {
                nodeExitCode = code;
                nodeExited = true;
              }
            },
            "beforetube-node");
    nodeThread.start();
  }

  private void prepareAppFiles(File appDir, File dataDir) throws IOException {
    if (!dataDir.exists() && !dataDir.mkdirs()) {
      throw new IOException("Cannot create " + dataDir);
    }
    File marker = new File(appDir, ".version");
    if (appVersion.equals(readSmallFile(marker)) && new File(appDir, "server.js").isFile()) {
      return;
    }

    // First run or app update: replace the extracted code. User data (SQLite DB,
    // caches, home feed) lives in filesDir/data, outside appDir, and is kept.
    deleteRecursively(appDir);
    if (!appDir.mkdirs()) throw new IOException("Cannot create " + appDir);
    copyAssetTree(getAssets(), "beforetube", appDir);

    // Optional home-feed seed captured at build time (only used if the user has
    // no home.json yet, so a first launch shows content before the network refresh).
    File seed = new File(appDir, "data-seed/home.json");
    File home = new File(dataDir, "home.json");
    if (seed.isFile() && !home.exists()) {
      copyFile(seed, home);
    }

    if (!marker.createNewFile()) throw new IOException("Cannot write " + marker);
    writeSmallFile(marker, appVersion);
    Log.i(TAG, "Extracted bundled web app version " + appVersion);
  }

  private static void copyAssetTree(AssetManager assets, String src, File dst)
      throws IOException {
    String[] children = assets.list(src);
    if (children != null && children.length > 0) {
      if (!dst.exists() && !dst.mkdirs()) throw new IOException("Cannot create " + dst);
      for (String child : children) {
        copyAssetTree(assets, src + "/" + child, new File(dst, child));
      }
    } else {
      copyAssetFile(assets, src, dst);
    }
  }

  private static void copyAssetFile(AssetManager assets, String src, File dst)
      throws IOException {
    File parent = dst.getParentFile();
    if (parent != null && !parent.exists() && !parent.mkdirs()) {
      throw new IOException("Cannot create " + parent);
    }
    try (InputStream in = assets.open(src); OutputStream out = new FileOutputStream(dst)) {
      byte[] buffer = new byte[64 * 1024];
      int read;
      while ((read = in.read(buffer)) > 0) {
        out.write(buffer, 0, read);
      }
    }
  }

  private static void copyFile(File src, File dst) throws IOException {
    File parent = dst.getParentFile();
    if (parent != null && !parent.exists() && !parent.mkdirs()) {
      throw new IOException("Cannot create " + parent);
    }
    try (InputStream in = new FileInputStream(src); OutputStream out = new FileOutputStream(dst)) {
      byte[] buffer = new byte[64 * 1024];
      int read;
      while ((read = in.read(buffer)) > 0) {
        out.write(buffer, 0, read);
      }
    }
  }

  private static void deleteRecursively(File file) {
    if (file == null || !file.exists()) return;
    File[] children = file.listFiles();
    if (children != null) {
      for (File child : children) deleteRecursively(child);
    }
    //noinspection ResultOfMethodCallIgnored
    file.delete();
  }

  private static String readSmallFile(File file) {
    if (file == null || !file.isFile()) return "";
    try (InputStream in = new FileInputStream(file)) {
      byte[] data = new byte[256];
      int read = in.read(data);
      return read <= 0 ? "" : new String(data, 0, read, StandardCharsets.UTF_8).trim();
    } catch (IOException ignored) {
      return "";
    }
  }

  private static void writeSmallFile(File file, String value) throws IOException {
    try (OutputStream out = new FileOutputStream(file)) {
      out.write(value.getBytes(StandardCharsets.UTF_8));
    }
  }

  private boolean probeHealth(int attempts) {
    for (int i = 0; i < attempts && !destroyed; i++) {
      if (healthOk()) return true;
      sleepQuietly(PROBE_DELAY_MS);
    }
    return false;
  }

  private boolean waitForHealth(int attempts, int delayMs) {
    for (int i = 0; i < attempts && !destroyed; i++) {
      if (healthOk()) return true;
      if (nodeExited && nodeExitCode != 0) return false;
      sleepQuietly(delayMs);
    }
    return false;
  }

  private boolean healthOk() {
    HttpURLConnection connection = null;
    try {
      connection = (HttpURLConnection) new URL(BASE_URL + "api/health").openConnection();
      connection.setConnectTimeout(700);
      connection.setReadTimeout(700);
      connection.setUseCaches(false);
      connection.setRequestProperty("Accept", "application/json");
      if (connection.getResponseCode() != HttpURLConnection.HTTP_OK) return false;
      String body = readStream(connection.getInputStream());
      return body.contains("\"ok\":true");
    } catch (Exception ignored) {
      return false;
    } finally {
      if (connection != null) connection.disconnect();
    }
  }

  private static String readStream(InputStream in) throws IOException {
    try (BufferedReader reader =
        new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
      StringBuilder out = new StringBuilder();
      String line;
      while ((line = reader.readLine()) != null) out.append(line);
      return out.toString();
    }
  }

  private static void sleepQuietly(long ms) {
    try {
      Thread.sleep(ms);
    } catch (InterruptedException ignored) {
      Thread.currentThread().interrupt();
    }
  }

  private void onServerReady() {
    if (destroyed) return;
    serverReady = true;
    showLoading("Loading BeforeTube\u2026");
    webView.loadUrl(BASE_URL + "#/");
  }

  // ---------------------------------------------------------------------------
  // Loading / error overlays
  // ---------------------------------------------------------------------------

  private void showLoading(String message) {
    if (destroyed) return;
    loadingStatus.setText(message);
    errorView.setVisibility(View.GONE);
    loadingView.setVisibility(View.VISIBLE);
  }

  private void showError(String detail) {
    if (destroyed) return;
    errorDetail.setText(
        detail
            + "\n\nBeforeTube runs its own server on this device, so the first launch can take a"
            + " few seconds. Tap Try again — if it keeps failing, force-stop and reopen the app.");
    loadingView.setVisibility(View.GONE);
    errorView.setVisibility(View.VISIBLE);
  }

  private View buildLoadingView() {
    LinearLayout box = new LinearLayout(this);
    box.setOrientation(LinearLayout.VERTICAL);
    box.setGravity(Gravity.CENTER_HORIZONTAL);
    int padding = dp(28);
    box.setPadding(padding, padding, padding, padding);

    TextView brand = new TextView(this);
    brand.setText("BeforeTube");
    brand.setTextColor(COLOR_TEXT);
    brand.setTextSize(TypedValue.COMPLEX_UNIT_SP, 32);
    brand.setTypeface(Typeface.DEFAULT_BOLD);
    brand.setGravity(Gravity.CENTER);
    box.addView(brand);

    TextView tagline = new TextView(this);
    tagline.setText("Only videos from before Nov 30, 2022");
    tagline.setTextColor(COLOR_MUTED);
    tagline.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
    tagline.setGravity(Gravity.CENTER);
    LinearLayout.LayoutParams taglineLp =
        new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
    taglineLp.topMargin = dp(6);
    box.addView(tagline, taglineLp);

    ProgressBar progress = new ProgressBar(this);
    LinearLayout.LayoutParams progressLp =
        new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
    progressLp.topMargin = dp(30);
    box.addView(progress, progressLp);

    loadingStatus = new TextView(this);
    loadingStatus.setText("Starting the archive\u2026");
    loadingStatus.setTextColor(COLOR_MUTED);
    loadingStatus.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
    loadingStatus.setGravity(Gravity.CENTER);
    LinearLayout.LayoutParams statusLp =
        new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
    statusLp.topMargin = dp(14);
    box.addView(loadingStatus, statusLp);

    FrameLayout wrap = new FrameLayout(this);
    wrap.setBackgroundColor(COLOR_BG);
    wrap.addView(
        box, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.CENTER));
    return wrap;
  }

  private View buildErrorView() {
    LinearLayout box = new LinearLayout(this);
    box.setOrientation(LinearLayout.VERTICAL);
    box.setGravity(Gravity.CENTER_HORIZONTAL);
    int padding = dp(28);
    box.setPadding(padding, padding, padding, padding);

    TextView title = new TextView(this);
    title.setText("BeforeTube couldn't start");
    title.setTextColor(COLOR_TEXT);
    title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 22);
    title.setTypeface(Typeface.DEFAULT_BOLD);
    title.setGravity(Gravity.CENTER);
    box.addView(title);

    errorDetail = new TextView(this);
    errorDetail.setTextColor(COLOR_MUTED);
    errorDetail.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
    errorDetail.setGravity(Gravity.CENTER);
    errorDetail.setLineSpacing(dp(3), 1f);
    LinearLayout.LayoutParams detailLp =
        new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
    detailLp.topMargin = dp(12);
    box.addView(errorDetail, detailLp);

    Button retry = new Button(this);
    retry.setText("Try again");
    retry.setAllCaps(false);
    retry.setTextColor(Color.WHITE);
    retry.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
    retry.setTypeface(Typeface.DEFAULT_BOLD);
    retry.setPadding(dp(28), dp(12), dp(28), dp(12));
    retry.setMinHeight(0);
    retry.setMinWidth(0);
    GradientDrawable bg = new GradientDrawable();
    bg.setCornerRadius(dp(22));
    bg.setColor(COLOR_ACCENT_STRONG);
    retry.setBackground(bg);
    retry.setStateListAnimator(null);
    retry.setOnClickListener(v -> startBoot());
    LinearLayout.LayoutParams retryLp =
        new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
    retryLp.topMargin = dp(24);
    box.addView(retry, retryLp);

    FrameLayout wrap = new FrameLayout(this);
    wrap.setBackgroundColor(COLOR_BG);
    wrap.addView(
        box, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.CENTER));
    return wrap;
  }

  private int dp(int value) {
    return Math.round(
        TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()));
  }

  // ---------------------------------------------------------------------------
  // Media controls bridge: page -> system notification, system buttons -> page.
  // ---------------------------------------------------------------------------

  /** Receives player state updates and update commands from the bundled local page. */
  public final class MediaBridge {
    @JavascriptInterface
    public void updateMediaState(String json) {
      AndroidMediaControls controls = mediaControls;
      if (controls == null || destroyed) return;
      controls.updateFromJson(json);
      MediaWebView view = webView;
      if (view != null) {
        view.post(
            () -> {
              if (!destroyed && mediaControls != null && !mediaControls.hasActiveMedia()) {
                MediaWebView current = webView;
                if (current != null) current.syncWindowVisibility();
              }
            });
      }
    }

    @JavascriptInterface
    public String getUpdateState() {
      AppUpdater updater = appUpdater;
      if (updater == null || destroyed) return "{}";
      return updater.snapshotJson();
    }

    @JavascriptInterface
    public void checkForAppUpdate() {
      AppUpdater updater = appUpdater;
      if (updater != null && !destroyed) updater.checkForUpdate();
    }

    @JavascriptInterface
    public void downloadAppUpdate() {
      AppUpdater updater = appUpdater;
      if (updater != null && !destroyed) updater.downloadAndInstallUpdate();
    }

    @JavascriptInterface
    public void cancelAppUpdate() {
      AppUpdater updater = appUpdater;
      if (updater != null && !destroyed) updater.cancelAppUpdate();
    }

    @JavascriptInterface
    public void openInstallPermission() {
      AppUpdater updater = appUpdater;
      if (updater != null && !destroyed) updater.openInstallPermissionSettings();
    }
  }

  /** Pushes updater state to the page as a JSON object argument. */
  void dispatchUpdateEvent(String json) {
    if (destroyed || webView == null || json == null) return;
    final String argument = json;
    runOnUiThread(
        () -> {
          MediaWebView view = webView;
          if (destroyed || view == null) return;
          view.evaluateJavascript(
              "window.__beforetubeUpdateEvent&&window.__beforetubeUpdateEvent(" + argument + ");",
              null);
        });
  }

  private void dispatchMediaAction(String action, long valueMs) {
    if (destroyed || webView == null || action == null) return;
    String js;
    switch (action) {
      case "seek":
      case "seekBy":
        js =
            "window.__beforetubeMediaControl&&window.__beforetubeMediaControl('"
                + action
                + "',"
                + valueMs
                + ");";
        break;
      case "play":
      case "pause":
      case "toggle":
      case "next":
      case "restart":
      case "close":
        js =
            "window.__beforetubeMediaControl&&window.__beforetubeMediaControl('"
                + action
                + "');";
        break;
      default:
        return;
    }
    webView.evaluateJavascript(js, null);
  }

  // ---------------------------------------------------------------------------
  // WebView glue: local-only navigation, fullscreen video, back button.
  // ---------------------------------------------------------------------------

  private static boolean isLocal(Uri uri) {
    if (uri == null) return false;
    String host = uri.getHost();
    return ("http".equals(uri.getScheme()) || "https".equals(uri.getScheme()))
        && (APP_HOST.equals(host) || BIND_HOST.equals(host))
        && uri.getPort() == NODE_PORT;
  }

  private class BtWebViewClient extends WebViewClient {
    @Override
    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
      Uri uri = request.getUrl();
      if (isLocal(uri)) return false;
      String scheme = uri == null ? null : uri.getScheme();
      if ("http".equals(scheme) || "https".equals(scheme)) {
        try {
          startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (ActivityNotFoundException error) {
          Toast.makeText(MainActivity.this, "No browser available for this link", Toast.LENGTH_SHORT)
              .show();
        }
      }
      // Never navigate the WebView away from the bundled local app.
      return true;
    }

    @Override
    public void onPageFinished(WebView view, String url) {
      super.onPageFinished(view, url);
      if (!destroyed && serverReady && fullscreenView == null) {
        loadingView.setVisibility(View.GONE);
        errorView.setVisibility(View.GONE);
      }
    }

    @Override
    public void onReceivedError(
        WebView view, WebResourceRequest request, WebResourceError error) {
      super.onReceivedError(view, request, error);
      if (request != null && request.isForMainFrame() && isLocal(request.getUrl())) {
        Log.w(TAG, "Local page failed to load: " + error.getDescription());
        showError("The app's local page failed to load (" + error.getDescription() + ").");
      }
    }

    @Override
    public void onReceivedHttpError(
        WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {
      super.onReceivedHttpError(view, request, errorResponse);
      if (request != null
          && request.isForMainFrame()
          && isLocal(request.getUrl())
          && errorResponse != null
          && errorResponse.getStatusCode() >= 500) {
        Log.w(TAG, "Local page returned HTTP " + errorResponse.getStatusCode());
        showError("The app's local server returned HTTP " + errorResponse.getStatusCode() + ".");
      }
    }
  }

  private class BtChromeClient extends WebChromeClient {
    @Override
    public void onShowCustomView(View view, CustomViewCallback callback) {
      if (fullscreenView != null || destroyed) {
        callback.onCustomViewHidden();
        return;
      }
      fullscreenView = view;
      fullscreenCallback = callback;
      root.addView(
          view,
          new FrameLayout.LayoutParams(
              ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
      webView.setVisibility(View.GONE);
      loadingView.setVisibility(View.GONE);
      errorView.setVisibility(View.GONE);
      getWindow()
          .addFlags(
              WindowManager.LayoutParams.FLAG_FULLSCREEN
                  | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    @Override
    public void onHideCustomView() {
      exitFullscreen();
    }

    @Override
    public boolean onConsoleMessage(ConsoleMessage message) {
      if (message != null && message.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
        Log.w(TAG, "Console: " + message.message() + " (" + message.sourceId() + ":" + message.lineNumber() + ")");
      }
      return true;
    }
  }

  private void exitFullscreen() {
    if (fullscreenView == null) return;
    root.removeView(fullscreenView);
    fullscreenView = null;
    getWindow()
        .clearFlags(
            WindowManager.LayoutParams.FLAG_FULLSCREEN
                | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    if (webView != null && !destroyed) webView.setVisibility(View.VISIBLE);
    if (fullscreenCallback != null) {
      fullscreenCallback.onCustomViewHidden();
      fullscreenCallback = null;
    }
  }

  @Override
  @SuppressWarnings("deprecation")
  public void onBackPressed() {
    if (fullscreenView != null) {
      exitFullscreen();
      return;
    }
    if (webView != null && webView.canGoBack()) {
      webView.goBack();
      return;
    }
    long now = System.currentTimeMillis();
    if (now - lastBackPress < 2000) {
      super.onBackPressed();
      return;
    }
    lastBackPress = now;
    Toast.makeText(this, "Press back again to exit", Toast.LENGTH_SHORT).show();
  }

  @Override
  protected void onPause() {
    // Keep the WebView running while a video is active so audio and the media
    // notification controls keep working with the app in the background or the
    // screen off. With no active player, pause it to save battery.
    if (webView != null && (mediaControls == null || !mediaControls.hasActiveMedia())) {
      webView.onPause();
    }
    super.onPause();
  }

  @Override
  protected void onResume() {
    super.onResume();
    if (webView != null) webView.onResume();
    if (mediaControls != null) mediaControls.onHostResume();
    if (appUpdater != null) appUpdater.onHostResume();
  }

  @Override
  protected void onDestroy() {
    destroyed = true;
    if (appUpdater != null) {
      appUpdater.release();
      appUpdater = null;
    }
    if (mediaControls != null) {
      mediaControls.release();
      mediaControls = null;
    }
    if (webView != null) {
      if (root != null) root.removeView(webView);
      webView.stopLoading();
      webView.destroy();
      webView = null;
    }
    super.onDestroy();
    if (isFinishing()) {
      // Node runs in a background thread inside this process; once the user exits
      // there is nothing left to serve, so take the process (and local server) down.
      new Handler(Looper.getMainLooper())
          .postDelayed(() -> Process.killProcess(Process.myPid()), 350);
    }
  }
}
