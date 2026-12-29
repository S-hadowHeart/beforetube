package com.beforetube.app;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.drawable.Icon;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;
import android.view.KeyEvent;

import org.json.JSONObject;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Bridges the web player to Android's system media controls.
 *
 * <p>The page reports what is playing through {@code BeforeTubeAndroid} (see
 * MainActivity). This class publishes a {@link MediaSession} and a MediaStyle
 * notification, so play/pause/seek/next work from the notification shade, lock
 * screen, headset buttons, Bluetooth and Wear OS. Media button and notification
 * actions are sent back to the page as player commands.
 */
final class AndroidMediaControls {
  private static final String TAG = "BeforeTubeMedia";

  static final String ACTION_PLAY = "com.beforetube.app.media.PLAY";
  static final String ACTION_PAUSE = "com.beforetube.app.media.PAUSE";
  static final String ACTION_NEXT = "com.beforetube.app.media.NEXT";
  static final String ACTION_DISMISS = "com.beforetube.app.media.DISMISS";
  // Android 13+ builds System UI media buttons from PlaybackState (standard
  // actions + custom actions), not from Notification.Action. "Close" must be
  // a PlaybackState custom action to appear on those releases.
  private static final String CUSTOM_ACTION_CLOSE = "com.beforetube.app.media.CLOSE";

  private static final String CHANNEL_ID = "beforetube_playback";
  static final int NOTIFICATION_ID = 47821;
  private static final int COLOR_ACCENT = Color.parseColor("#e6002e");
  private static final long MAX_ARTWORK_BYTES = 2L * 1024 * 1024;
  private static final long SEEK_STEP_MS = 10_000L;

  private static AndroidMediaControls activeInstance;
  private static volatile Notification latestNotification;

  interface ActionListener {
    void onMediaAction(String action, long valueMs);
  }

  private final Activity activity;
  private final ActionListener listener;
  private final Handler handler;
  private final NotificationManager notificationManager;
  private final MediaSession session;
  private final ExecutorService artworkExecutor;
  private final PowerManager.WakeLock wakeLock;

  private volatile boolean active = false;
  private boolean released = false;
  private boolean foregroundStarted = false;
  private boolean foregroundStartDeferred = false;

  private String videoId = "";
  private String title = "";
  private String author = "";
  private String playbackState = "paused";
  private long durationMs = 0L;
  private long positionMs = 0L;
  private float rate = 1f;
  private boolean hasNext = false;
  private String notificationSignature = "";

  private Bitmap artwork = null;
  private String artworkFor = "";
  private String artworkRequestedFor = "";

  AndroidMediaControls(Activity activity, ActionListener listener) {
    this.activity = activity;
    this.listener = listener;
    this.handler = new Handler(Looper.getMainLooper());
    this.notificationManager =
        (NotificationManager) activity.getSystemService(Context.NOTIFICATION_SERVICE);
    PowerManager powerManager =
        (PowerManager) activity.getSystemService(Context.POWER_SERVICE);
    this.wakeLock =
        powerManager == null
            ? null
            : powerManager.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "BeforeTube:playback");
    if (this.wakeLock != null) this.wakeLock.setReferenceCounted(false);
    this.artworkExecutor =
        Executors.newSingleThreadExecutor(
            runnable -> {
              Thread thread = new Thread(runnable, "beforetube-artwork");
              thread.setDaemon(true);
              return thread;
            });

    ensureChannel();
    this.session = new MediaSession(activity, "BeforeTube");
    this.session.setFlags(
        MediaSession.FLAG_HANDLES_MEDIA_BUTTONS
            | MediaSession.FLAG_HANDLES_TRANSPORT_CONTROLS);
    this.session.setSessionActivity(contentPendingIntent());
    this.session.setCallback(new SessionCallback(), handler);
    activeInstance = this;
  }

  boolean hasActiveMedia() {
    return active;
  }

  static Notification latestNotification() {
    return latestNotification;
  }

  /** Called when the Activity returns to the foreground. */
  void onHostResume() {
    handler.post(
        () -> {
          if (released || !active) return;
          foregroundStartDeferred = false;
          ensureForegroundService();
        });
  }

  /** Called from the WebView's JavaBridge thread. */
  void updateFromJson(String json) {
    if (released || json == null || json.isEmpty()) return;
    handler.post(
        () -> {
          if (released) return;
          try {
            applyState(new JSONObject(json));
          } catch (Exception error) {
            Log.w(TAG, "Ignoring malformed media state", error);
          }
        });
  }

  static void handleBroadcast(Context context, Intent intent) {
    AndroidMediaControls controls = activeInstance;
    if (controls != null && intent != null) {
      controls.onBroadcastAction(intent.getAction());
    }
  }

  void release() {
    if (released) return;
    released = true;
    handler.removeCallbacksAndMessages(null);
    stopForegroundService();
    releaseWakeLock();
    cancelNotification();
    try {
      session.setActive(false);
      session.release();
    } catch (Exception ignored) {
      // Session may already be gone during process teardown.
    }
    artworkExecutor.shutdownNow();
    if (activeInstance == this) activeInstance = null;
    active = false;
  }

  // ---------------------------------------------------------------------------
  // State coming from the page
  // ---------------------------------------------------------------------------

  private void applyState(JSONObject data) {
    String nextState = data.optString("state", "closed");
    String nextId = data.optString("videoId", "");
    boolean live =
        "playing".equals(nextState)
            || "paused".equals(nextState)
            || "buffering".equals(nextState)
            || "ended".equals(nextState);
    if (!live || !isVideoId(nextId)) {
      clearState();
      return;
    }

    String nextTitle = cleanText(data.optString("title", ""), "Untitled video", 140);
    String nextAuthor = cleanText(data.optString("author", ""), "Unknown channel", 90);
    long nextDurationMs = Math.max(0L, data.optLong("durationMs", 0L));
    long nextPositionMs = Math.max(0L, data.optLong("positionMs", 0L));
    if (nextDurationMs > 0L) nextPositionMs = Math.min(nextPositionMs, nextDurationMs);
    float nextRate = (float) clamp(data.optDouble("rate", 1d), 0.25d, 2d);
    boolean nextHasNext = data.optBoolean("hasNext", false);

    boolean idChanged = !nextId.equals(videoId);
    boolean metadataChanged =
        idChanged
            || !nextTitle.equals(title)
            || !nextAuthor.equals(author)
            || nextDurationMs != durationMs;

    if (idChanged) {
      artwork = null;
      artworkFor = "";
    }
    videoId = nextId;
    title = nextTitle;
    author = nextAuthor;
    playbackState = nextState;
    durationMs = nextDurationMs;
    positionMs = nextPositionMs;
    rate = nextRate;
    hasNext = nextHasNext;

    active = true;
    if (metadataChanged) updateMetadata();
    updatePlaybackState();
    if (!session.isActive()) session.setActive(true);
    publishNotification();
    ensureForegroundService();
    updateWakeLock(isActivePlaybackState(nextState));

    // Fetch the thumbnail once per video; the notification appears immediately
    // and gains artwork a moment later.
    if (idChanged || (!nextId.equals(artworkFor) && !nextId.equals(artworkRequestedFor))) {
      requestArtwork(nextId);
    }
  }

  private void clearState() {
    active = false;
    videoId = "";
    title = "";
    author = "";
    playbackState = "paused";
    durationMs = 0L;
    positionMs = 0L;
    hasNext = false;
    artwork = null;
    artworkFor = "";
    artworkRequestedFor = "";
    stopForegroundService();
    releaseWakeLock();
    cancelNotification();
    try {
      session.setPlaybackState(
          new PlaybackState.Builder().setState(PlaybackState.STATE_NONE, 0L, 0f).build());
      session.setMetadata(null);
      session.setActive(false);
    } catch (Exception ignored) {
      // Session may already be released.
    }
  }

  private void updateMetadata() {
    MediaMetadata.Builder builder =
        new MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_MEDIA_ID, videoId)
            .putString(MediaMetadata.METADATA_KEY_TITLE, title)
            .putString(MediaMetadata.METADATA_KEY_DISPLAY_TITLE, title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, author)
            .putString(MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE, author)
            .putString(MediaMetadata.METADATA_KEY_ALBUM, "BeforeTube")
            .putLong(MediaMetadata.METADATA_KEY_DURATION, durationMs);
    if (artwork != null) {
      builder.putBitmap(MediaMetadata.METADATA_KEY_ART, artwork);
      builder.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, artwork);
    }
    session.setMetadata(builder.build());
  }

  private void updatePlaybackState() {
    boolean playing = "playing".equals(playbackState);
    boolean buffering = "buffering".equals(playbackState);
    int systemState =
        playing
            ? PlaybackState.STATE_PLAYING
            : buffering ? PlaybackState.STATE_BUFFERING : PlaybackState.STATE_PAUSED;
    long actions =
        PlaybackState.ACTION_PLAY
            | PlaybackState.ACTION_PAUSE
            | PlaybackState.ACTION_PLAY_PAUSE
            | PlaybackState.ACTION_SEEK_TO
            | PlaybackState.ACTION_STOP;
    if (hasNext) actions |= PlaybackState.ACTION_SKIP_TO_NEXT;

    long safePosition =
        durationMs > 0L ? Math.min(positionMs, durationMs) : Math.max(0L, positionMs);
    PlaybackState.Builder builder =
        new PlaybackState.Builder()
            .setActions(actions)
            .setState(
                systemState,
                safePosition,
                playing ? rate : 0f,
                SystemClock.elapsedRealtime());
    if (buffering || !playing) {
      // Keep the known duration visible while buffering and on the lock screen.
      builder.setBufferedPosition(durationMs > 0L ? durationMs : safePosition);
    }
    builder.addCustomAction(
        new PlaybackState.CustomAction.Builder(
                CUSTOM_ACTION_CLOSE, "Close", R.drawable.ic_media_close)
            .build());
    session.setPlaybackState(builder.build());
  }

  // ---------------------------------------------------------------------------
  // MediaStyle notification
  // ---------------------------------------------------------------------------

  private void publishNotification() {
    if (videoId.isEmpty() || notificationManager == null) return;
    // Position updates arrive every few seconds; they live in the MediaSession
    // PlaybackState, not the notification. Only re-post when something visible
    // changed, so a notification the user swiped away isn't revived every 5 s.
    String signature =
        videoId
            + "|"
            + title
            + "|"
            + author
            + "|"
            + playbackState
            + "|"
            + hasNext
            + "|"
            + (artwork != null ? artworkFor : "");
    if (signature.equals(notificationSignature)) return;
    boolean showingPause = "playing".equals(playbackState) || "buffering".equals(playbackState);

    Notification.Builder builder =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(activity, CHANNEL_ID)
            : new Notification.Builder(activity);

    List<Notification.Action> actions = new ArrayList<>();
    actions.add(
        notificationAction(
            showingPause ? R.drawable.ic_media_pause : R.drawable.ic_media_play,
            showingPause ? "Pause" : "Play",
            showingPause ? ACTION_PAUSE : ACTION_PLAY,
            showingPause ? 2 : 1));
    if (hasNext) {
      actions.add(
          notificationAction(R.drawable.ic_media_next, "Next", ACTION_NEXT, 3));
    }
    actions.add(
        notificationAction(R.drawable.ic_media_close, "Close", ACTION_DISMISS, 4));

    Notification.MediaStyle style =
        new Notification.MediaStyle().setMediaSession(session.getSessionToken());
    // Compact view: Play/Pause + Next when available. "Close" is one pull-down
    // away in the expanded view so a stray swipe can't orphan the service.
    if (hasNext) {
      style.setShowActionsInCompactView(0, 1);
    } else {
      style.setShowActionsInCompactView(0);
    }

    builder
        .setSmallIcon(R.drawable.ic_bt_notification)
        .setContentTitle(title)
        .setContentText(author)
        .setSubText("BeforeTube")
        .setContentIntent(contentPendingIntent())
        .setDeleteIntent(actionPendingIntent(ACTION_DISMISS, 4))
        .setVisibility(Notification.VISIBILITY_PUBLIC)
        .setCategory(Notification.CATEGORY_TRANSPORT)
        .setColor(COLOR_ACCENT)
        .setOnlyAlertOnce(true)
        .setShowWhen(false)
        // Ongoing while the player is loaded so a stray swipe cannot hide the
        // foreground-service notification and strand the session. Dismiss with
        // the Close button, which closes the player and stops the service.
        .setOngoing(true)
        .setStyle(style);
    if (artwork != null) builder.setLargeIcon(artwork);
    for (Notification.Action action : actions) builder.addAction(action);

    try {
      Notification notification = builder.build();
      latestNotification = notification;
      notificationSignature = signature;
      notificationManager.notify(NOTIFICATION_ID, notification);
    } catch (Exception error) {
      Log.w(TAG, "Could not post media notification", error);
    }
  }

  private Notification.Action notificationAction(
      int iconRes, String label, String action, int requestCode) {
    return new Notification.Action.Builder(
            Icon.createWithResource(activity, iconRes),
            label,
            actionPendingIntent(action, requestCode))
        .build();
  }

  private PendingIntent contentPendingIntent() {
    Intent intent = new Intent(activity, MainActivity.class);
    intent.setAction(Intent.ACTION_MAIN);
    intent.addCategory(Intent.CATEGORY_LAUNCHER);
    intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
    return PendingIntent.getActivity(
        activity,
        0,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
  }

  private PendingIntent actionPendingIntent(String action, int requestCode) {
    Intent intent = new Intent(activity, MediaActionReceiver.class);
    intent.setAction(action);
    return PendingIntent.getBroadcast(
        activity,
        requestCode,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
  }

  private void cancelNotification() {
    latestNotification = null;
    notificationSignature = "";
    if (notificationManager == null) return;
    try {
      notificationManager.cancel(NOTIFICATION_ID);
    } catch (Exception ignored) {
      // Nothing to cancel.
    }
  }

  // ---------------------------------------------------------------------------
  // Foreground service + wake lock (keeps background/screen-off playback alive)
  // ---------------------------------------------------------------------------

  private void ensureForegroundService() {
    if (foregroundStarted || foregroundStartDeferred || released || latestNotification == null) {
      return;
    }
    Intent intent = new Intent(activity, PlaybackService.class).setAction(PlaybackService.ACTION_START);
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        activity.startForegroundService(intent);
      } else {
        activity.startService(intent);
      }
      foregroundStarted = true;
    } catch (Exception error) {
      // Android 12+ can refuse a background start; playback in the WebView
      // still continues, and the next foreground resume retries.
      foregroundStartDeferred = true;
      Log.w(TAG, "Could not start playback service", error);
    }
  }

  private void stopForegroundService() {
    if (!foregroundStarted) return;
    foregroundStarted = false;
    try {
      activity.stopService(new Intent(activity, PlaybackService.class));
    } catch (Exception ignored) {
      // Service already gone.
    }
  }

  private void updateWakeLock(boolean keepAwake) {
    if (wakeLock == null) return;
    try {
      if (keepAwake) {
        if (!wakeLock.isHeld()) wakeLock.acquire();
      } else if (wakeLock.isHeld()) {
        wakeLock.release();
      }
    } catch (Exception error) {
      Log.w(TAG, "Could not update playback wake lock", error);
    }
  }

  private void releaseWakeLock() {
    updateWakeLock(false);
  }

  private void ensureChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || notificationManager == null) return;
    NotificationChannel channel =
        new NotificationChannel(
            CHANNEL_ID, "Playback controls", NotificationManager.IMPORTANCE_LOW);
    channel.setDescription("Play, pause, seek, and skip videos playing in BeforeTube.");
    channel.setShowBadge(false);
    channel.setSound(null, null);
    channel.enableVibration(false);
    channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
    notificationManager.createNotificationChannel(channel);
  }

  // ---------------------------------------------------------------------------
  // Artwork
  // ---------------------------------------------------------------------------

  private void requestArtwork(String id) {
    if (id.isEmpty() || id.equals(artworkRequestedFor)) return;
    artworkRequestedFor = id;
    artworkExecutor.execute(
        () -> {
          Bitmap bitmap = fetchArtwork(id);
          handler.post(
              () -> {
                if (released || !id.equals(videoId)) return;
                if (!id.equals(artworkRequestedFor)) return;
                if (bitmap == null) return;
                artwork = bitmap;
                artworkFor = id;
                updateMetadata();
                publishNotification();
              });
        });
  }

  private static Bitmap fetchArtwork(String id) {
    HttpURLConnection connection = null;
    try {
      URL url = new URL("https://i.ytimg.com/vi/" + id + "/hqdefault.jpg");
      connection = (HttpURLConnection) url.openConnection();
      connection.setConnectTimeout(5000);
      connection.setReadTimeout(5000);
      connection.setInstanceFollowRedirects(true);
      connection.setRequestProperty("Accept", "image/jpeg,image/*");
      if (connection.getResponseCode() != HttpURLConnection.HTTP_OK) return null;
      long declared = connection.getContentLengthLong();
      if (declared > MAX_ARTWORK_BYTES) return null;
      try (InputStream in = connection.getInputStream()) {
        Bitmap bitmap = BitmapFactory.decodeStream(in);
        if (bitmap == null) return null;
        if (bitmap.getWidth() > 1024 || bitmap.getHeight() > 1024) {
          bitmap.recycle();
          return null;
        }
        return bitmap;
      }
    } catch (Exception error) {
      Log.d(TAG, "Artwork unavailable for " + id + ": " + error.getMessage());
      return null;
    } finally {
      if (connection != null) connection.disconnect();
    }
  }

  // ---------------------------------------------------------------------------
  // Commands from system controls
  // ---------------------------------------------------------------------------

  private void emit(String action, long valueMs) {
    if (released) return;
    handler.post(
        () -> {
          if (!released) listener.onMediaAction(action, valueMs);
        });
  }

  private void onBroadcastAction(String action) {
    if (released || action == null) return;
    if (ACTION_PLAY.equals(action)) {
      emit("play", 0L);
    } else if (ACTION_PAUSE.equals(action)) {
      emit("pause", 0L);
    } else if (ACTION_NEXT.equals(action)) {
      emit("next", 0L);
    } else if (ACTION_DISMISS.equals(action)) {
      listener.onMediaAction("close", 0L);
      clearState();
    }
  }

  private final class SessionCallback extends MediaSession.Callback {
    @Override
    public void onPlay() {
      emit("play", 0L);
    }

    @Override
    public void onPause() {
      emit("pause", 0L);
    }

    @Override
    public void onStop() {
      emit("pause", 0L);
    }

    @Override
    public void onSkipToNext() {
      emit("next", 0L);
    }

    @Override
    public void onSkipToPrevious() {
      emit("restart", 0L);
    }

    @Override
    public void onCustomAction(String action, Bundle extras) {
      if (CUSTOM_ACTION_CLOSE.equals(action)) {
        emit("close", 0L);
        clearState();
      }
    }

    @Override
    public void onSeekTo(long positionMs) {
      emit("seek", Math.max(0L, positionMs));
    }

    @Override
    public void onFastForward() {
      emit("seekBy", SEEK_STEP_MS);
    }

    @Override
    public void onRewind() {
      emit("seekBy", -SEEK_STEP_MS);
    }

    @Override
    public boolean onMediaButtonEvent(Intent mediaButtonIntent) {
      if (mediaButtonIntent == null) return super.onMediaButtonEvent(null);
      KeyEvent event = mediaButtonIntent.getParcelableExtra(Intent.EXTRA_KEY_EVENT);
      if (event == null) return super.onMediaButtonEvent(mediaButtonIntent);

      boolean ours = false;
      String action = null;
      long value = 0L;
      int code = event.getKeyCode();
      switch (code) {
        case KeyEvent.KEYCODE_MEDIA_PLAY:
          ours = true;
          action = "play";
          break;
        case KeyEvent.KEYCODE_MEDIA_PAUSE:
          ours = true;
          action = "pause";
          break;
        case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
        case KeyEvent.KEYCODE_HEADSETHOOK:
          ours = true;
          action = "toggle";
          break;
        case KeyEvent.KEYCODE_MEDIA_NEXT:
          ours = true;
          action = "next";
          break;
        case KeyEvent.KEYCODE_MEDIA_PREVIOUS:
          ours = true;
          action = "restart";
          break;
        case KeyEvent.KEYCODE_MEDIA_STOP:
          ours = true;
          action = "pause";
          break;
        case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD:
          ours = true;
          action = "seekBy";
          value = SEEK_STEP_MS;
          break;
        case KeyEvent.KEYCODE_MEDIA_REWIND:
          ours = true;
          action = "seekBy";
          value = -SEEK_STEP_MS;
          break;
        default:
          break;
      }
      if (!ours) return super.onMediaButtonEvent(mediaButtonIntent);

      // Headset and Bluetooth buttons deliver DOWN + UP; act once on DOWN and
      // consume the matching UP so the default handler can't double-toggle.
      if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
        emit(action, value);
      }
      return true;
    }
  }

  // ---------------------------------------------------------------------------
  // Small pure helpers
  // ---------------------------------------------------------------------------

  private static boolean isActivePlaybackState(String state) {
    return "playing".equals(state) || "buffering".equals(state);
  }

  private static boolean isVideoId(String value) {
    if (value == null || value.length() != 11) return false;
    for (int i = 0; i < value.length(); i++) {
      char c = value.charAt(i);
      boolean allowed =
          (c >= 'a' && c <= 'z')
              || (c >= 'A' && c <= 'Z')
              || (c >= '0' && c <= '9')
              || c == '_'
              || c == '-';
      if (!allowed) return false;
    }
    return true;
  }

  private static String cleanText(String raw, String fallback, int maxLength) {
    String text = raw == null ? "" : raw.replaceAll("[\\r\\n\\t]+", " ").trim();
    if (text.isEmpty()) return fallback;
    if (text.length() > maxLength) return text.substring(0, maxLength - 1) + "…";
    return text;
  }

  private static double clamp(double value, double min, double max) {
    if (Double.isNaN(value) || Double.isInfinite(value)) return 1d;
    return Math.min(max, Math.max(min, value));
  }
}
