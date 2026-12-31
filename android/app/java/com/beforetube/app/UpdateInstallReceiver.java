package com.beforetube.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Receives the package installer's result for an in-app update session and
 * either shows Android's confirmation screen or reports the outcome to the
 * updater. Not exported — only the app's own session PendingIntent reaches it.
 */
public class UpdateInstallReceiver extends BroadcastReceiver {
  @Override
  public void onReceive(Context context, Intent intent) {
    AppUpdater.handleInstallResult(context, intent);
  }
}
