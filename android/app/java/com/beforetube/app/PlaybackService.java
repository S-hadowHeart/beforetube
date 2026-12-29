package com.beforetube.app;

import android.app.Notification;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;

/**
 * Minimal foreground service for media playback.
 *
 * <p>It owns no player of its own; Chromium inside the WebView does the actual
 * decoding. Starting it with the existing MediaStyle notification keeps the
 * app process alive (and exempt from background freezing) while a video is
 * loaded, so lock-screen, headset and Bluetooth controls keep working. It is
 * stopped as soon as the player closes. The notification itself is built and
 * updated by {@link AndroidMediaControls}.
 */
public class PlaybackService extends Service {
  private static final String TAG = "BeforeTubeMedia";
  static final String ACTION_START = "com.beforetube.app.service.START";

  @Override
  public int onStartCommand(Intent intent, int flags, int startId) {
    Notification notification = AndroidMediaControls.latestNotification();
    if (notification == null) {
      stopSelf();
      return START_NOT_STICKY;
    }
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        startForeground(
            AndroidMediaControls.NOTIFICATION_ID,
            notification,
            ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
      } else {
        startForeground(AndroidMediaControls.NOTIFICATION_ID, notification);
      }
    } catch (Exception error) {
      Log.w(TAG, "Could not enter foreground for playback", error);
      stopSelf();
    }
    return START_NOT_STICKY;
  }

  @Override
  public void onDestroy() {
    try {
      stopForeground(STOP_FOREGROUND_REMOVE);
    } catch (Exception ignored) {
      // Already stopped.
    }
    super.onDestroy();
  }

  @Override
  public IBinder onBind(Intent intent) {
    return null;
  }
}
