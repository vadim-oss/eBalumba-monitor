package com.ebalumba.ebalumba_front

import android.content.Context
import android.content.Intent
import java.util.UUID

/** How the travel service requests location. Holds no coordinates. */
data class TravelConfig(
    val precise: Boolean,
    val intervalMs: Long,
) {
    fun putInto(intent: Intent): Intent =
        intent.putExtra(EXTRA_PRECISE, precise).putExtra(EXTRA_INTERVAL, intervalMs)

    companion object {
        private const val EXTRA_PRECISE = "travel_precise"
        private const val EXTRA_INTERVAL = "travel_interval_ms"
        const val DEFAULT_INTERVAL_MS = 120_000L
        private const val MIN_INTERVAL_MS = 60_000L

        /** Floor against a misconfigured interval; the policies ask for 2 min. */
        fun withFloor(precise: Boolean, intervalMs: Long): TravelConfig =
            TravelConfig(precise, intervalMs.coerceAtLeast(MIN_INTERVAL_MS))

        fun fromArgs(args: Map<*, *>?): TravelConfig {
            val precise = args?.get("precise") as? Boolean ?: true
            val interval = (args?.get("intervalMs") as? Number)?.toLong() ?: DEFAULT_INTERVAL_MS
            return withFloor(precise, interval)
        }

        fun fromIntent(intent: Intent?): TravelConfig? {
            if (intent == null || !intent.hasExtra(EXTRA_PRECISE)) {
                return null
            }
            return withFloor(
                intent.getBooleanExtra(EXTRA_PRECISE, true),
                intent.getLongExtra(EXTRA_INTERVAL, DEFAULT_INTERVAL_MS),
            )
        }
    }
}

/** Native travel-mode flags shared by the service, the watchdog and the activity. */
object TravelPrefs {
    private const val PREFS = "travel_location_native"
    private const val KEY_PRECISE = "precise"
    private const val KEY_INTERVAL = "interval_ms"
    private const val KEY_USER_STOPPED = "user_stopped"
    private const val KEY_STOPPED_NOTIFIED = "stopped_notified"
    private const val KEY_RESUME_TOKEN = "resume_token"
    /** Stores [setFollowEnabled]: whether the user wants travel mode on. */
    private const val KEY_FOLLOW_DESIRED = "follow_desired"

    private fun prefs(context: Context) =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun saveConfig(context: Context, config: TravelConfig) {
        prefs(context).edit()
            .putBoolean(KEY_PRECISE, config.precise)
            .putLong(KEY_INTERVAL, config.intervalMs)
            .apply()
    }

    fun loadConfig(context: Context): TravelConfig? {
        val prefs = prefs(context)
        if (!prefs.contains(KEY_PRECISE)) {
            return null
        }
        return TravelConfig.withFloor(
            prefs.getBoolean(KEY_PRECISE, true),
            prefs.getLong(KEY_INTERVAL, TravelConfig.DEFAULT_INTERVAL_MS),
        )
    }

    /** A new start clears the "stopped by user" and "already notified" flags. */
    fun markStarted(context: Context) {
        prefs(context).edit()
            .putBoolean(KEY_USER_STOPPED, false)
            .putBoolean(KEY_STOPPED_NOTIFIED, false)
            .apply()
    }

    fun setUserStopped(context: Context) {
        prefs(context).edit().putBoolean(KEY_USER_STOPPED, true).apply()
    }

    fun isUserStopped(context: Context): Boolean =
        prefs(context).getBoolean(KEY_USER_STOPPED, false)

    fun isStoppedNotified(context: Context): Boolean =
        prefs(context).getBoolean(KEY_STOPPED_NOTIFIED, false)

    fun setStoppedNotified(context: Context) {
        prefs(context).edit().putBoolean(KEY_STOPPED_NOTIFIED, true).apply()
    }

    /**
     * The user's saved choice, independent of whether the service runs. Set
     * by the `start` and `stop` calls of the travel MethodChannel and by the
     * notification's Stop action, so no plugin file is read.
     */
    fun setFollowEnabled(context: Context, enabled: Boolean) {
        prefs(context).edit().putBoolean(KEY_FOLLOW_DESIRED, enabled).apply()
    }

    fun isFollowEnabled(context: Context): Boolean =
        prefs(context).getBoolean(KEY_FOLLOW_DESIRED, false)

    /**
     * A fresh random token for the "stopped by the system" notification.
     * Kept in the app's private storage, so no other app can produce it.
     */
    fun newResumeToken(context: Context): String {
        val token = UUID.randomUUID().toString()
        prefs(context).edit().putString(KEY_RESUME_TOKEN, token).apply()
        return token
    }

    /** Whether [token] is the stored one; a matching token is used up. */
    fun takeResumeToken(context: Context, token: String?): Boolean {
        val prefs = prefs(context)
        val stored = prefs.getString(KEY_RESUME_TOKEN, null)
        if (token == null || stored == null || token != stored) {
            return false
        }
        prefs.edit().remove(KEY_RESUME_TOKEN).apply()
        return true
    }
}
