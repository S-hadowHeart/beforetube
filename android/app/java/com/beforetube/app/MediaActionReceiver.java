package com.beforetube.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Receives the explicit broadcasts behind the media notification's buttons
 * (play/pause, next, dismiss) and forwards them to the live Activity session.
 * Not exported — only this app's PendingIntents can reach it.
 */
public class MediaActionReceiver extends BroadcastReceiver {
  @Override
  public void onReceive(Context context, Intent intent) {
    AndroidMediaControls.handleBroadcast(context, intent);
  }
}
