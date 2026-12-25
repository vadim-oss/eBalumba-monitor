package com.ebalumba.ebalumba_front

import android.content.Context
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

/**
 * Tells the user when travel mode is on but the system stopped the service.
 * It never restarts the service itself: without "allow all the time" a
 * service started from the background gets no location.
 */
class TravelWatchdogWorker(
    context: Context,
    params: WorkerParameters,
) : Worker(context, params) {
    override fun doWork(): Result {
        val context = applicationContext
        if (TravelPrefs.isUserStopped(context) || !TravelPrefs.isFollowEnabled(context)) {
            return Result.success()
        }
        if (TravelLocationService.running || TravelPrefs.isStoppedNotified(context)) {
            return Result.success()
        }
        TravelNotifications.showStopped(context)
        TravelPrefs.setStoppedNotified(context)
        return Result.success()
    }

    companion object {
        private const val NAME = "travel_location_watchdog"

        fun schedule(context: Context) {
            val request = PeriodicWorkRequestBuilder<TravelWatchdogWorker>(
                15,
                TimeUnit.MINUTES,
            ).build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                NAME,
                ExistingPeriodicWorkPolicy.KEEP,
                request,
            )
        }

        fun cancel(context: Context) {
            WorkManager.getInstance(context).cancelUniqueWork(NAME)
        }
    }
}
