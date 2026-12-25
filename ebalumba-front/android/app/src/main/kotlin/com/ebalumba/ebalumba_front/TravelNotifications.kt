package com.ebalumba.ebalumba_front

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build

object TravelNotifications {
    const val ONGOING_ID = 42
    private const val STOPPED_ID = 43
    private const val CHANNEL_ONGOING = "travel_location"
    private const val CHANNEL_ALERTS = "travel_location_alerts"

    // addAction(int, CharSequence, PendingIntent) is deprecated but is the
    // form available on every supported API level.
    @Suppress("DEPRECATION")
    fun ongoing(context: Context, text: String): Notification {
        ensureChannels(context)
        val stop = PendingIntent.getService(
            context,
            0,
            Intent(context, TravelLocationService::class.java)
                .setAction(TravelLocationService.ACTION_STOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return builder(context, CHANNEL_ONGOING)
            .setContentTitle(context.getString(R.string.travel_notification_title_active))
            .setContentText(text)
            .setStyle(Notification.BigTextStyle().bigText(text))
            .setSmallIcon(R.drawable.ic_stat_travel)
            .setContentIntent(openApp(context, resume = false))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .addAction(0, context.getString(R.string.travel_notification_action_stop), stop)
            .build()
    }

    fun update(context: Context, text: String) {
        manager(context).notify(ONGOING_ID, ongoing(context, text))
    }

    /** Shown by the watchdog when the system stopped travel mode. */
    fun showStopped(context: Context) {
        ensureChannels(context)
        val text = context.getString(R.string.travel_notification_text_stopped)
        val notification = builder(context, CHANNEL_ALERTS)
            .setContentTitle(context.getString(R.string.travel_notification_title_stopped))
            .setContentText(text)
            .setStyle(Notification.BigTextStyle().bigText(text))
            .setSmallIcon(R.drawable.ic_stat_travel)
            .setContentIntent(openApp(context, resume = true))
            .setAutoCancel(true)
            .build()
        manager(context).notify(STOPPED_ID, notification)
    }

    fun cancelStopped(context: Context) {
        manager(context).cancel(STOPPED_ID)
    }

    /**
     * Opens the app; with [resume] it also restarts travel mode, proven by a
     * token only this notification carries (see [TravelPrefs.newResumeToken]).
     */
    private fun openApp(context: Context, resume: Boolean): PendingIntent {
        val intent = Intent(context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        if (resume) {
            intent.setAction(MainActivity.ACTION_RESUME_TRAVEL)
                .putExtra(MainActivity.EXTRA_RESUME_TOKEN, TravelPrefs.newResumeToken(context))
        }
        return PendingIntent.getActivity(
            context,
            if (resume) 2 else 1,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    private fun builder(context: Context, channel: String): Notification.Builder =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(context, channel)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(context)
        }

    private fun manager(context: Context) =
        context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

    private fun ensureChannels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return
        }
        val manager = manager(context)
        manager.createNotificationChannel(
            NotificationChannel(
                CHANNEL_ONGOING,
                context.getString(R.string.travel_channel_ongoing),
                NotificationManager.IMPORTANCE_LOW,
            ),
        )
        manager.createNotificationChannel(
            NotificationChannel(
                CHANNEL_ALERTS,
                context.getString(R.string.travel_channel_alerts),
                NotificationManager.IMPORTANCE_HIGH,
            ),
        )
    }
}
