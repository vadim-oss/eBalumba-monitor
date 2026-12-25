package com.ebalumba.ebalumba_front

import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.location.Location
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Log
import com.google.android.gms.location.FusedLocationProviderClient
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import io.flutter.FlutterInjector
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.embedding.engine.dart.DartExecutor
import io.flutter.plugin.common.MethodChannel

/**
 * Travel-mode foreground service (type `location`). Receives fixes from the
 * fused provider and hands them to its own Flutter engine
 * (`travelLocationMain`), which resolves the region on device and saves it.
 * Coordinates are never logged or stored here.
 */
class TravelLocationService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private var client: FusedLocationProviderClient? = null
    private var callback: LocationCallback? = null
    private var config: TravelConfig? = null
    private var engine: FlutterEngine? = null
    private var channel: MethodChannel? = null
    private var engineReady = false
    private var pendingFix: Location? = null
    private var startedAt = 0L
    private var lastFixAt = 0L
    private var statusText = ""
    private var status = Status.WAITING
    private var stopping = false
    private var finished = false

    /** What the ongoing notification shows; [statusText] is its text. */
    private enum class Status { WAITING, RECEIVED, TERRITORY, STALE, NO_PERMISSION }

    /** Ends a stop whose Dart side did not answer in time. */
    private val stopTimeout = Runnable { finishStop() }

    private val staleCheck = object : Runnable {
        override fun run() {
            checkStale()
            handler.postDelayed(this, STALE_CHECK_MS)
        }
    }

    override fun onCreate() {
        super.onCreate()
        statusText = getString(R.string.travel_status_waiting)
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            requestStopByUser()
            return START_NOT_STICKY
        }
        // Started with startForegroundService: the service enters the
        // foreground before anything else, including stopping on the paths
        // below, as Android 8+ requires.
        if (!startInForeground()) {
            // The callers check the location permission before starting, so
            // this is limited to the system refusing the foreground start.
            running = false
            reportStart(false)
            stopSelf()
            return START_NOT_STICKY
        }
        val next = TravelConfig.fromIntent(intent) ?: TravelPrefs.loadConfig(this)
        if (next == null) {
            reportStart(false)
            running = false
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }
        TravelPrefs.saveConfig(this, next)
        if (stopping) {
            // Started again during a stop: the service keeps running, and the
            // engine that was told to stop is replaced.
            handler.removeCallbacks(stopTimeout)
            discardEngine()
        }
        running = true
        reportStart(true)
        stopping = false
        finished = false
        TravelPrefs.markStarted(this)
        TravelNotifications.cancelStopped(this)
        TravelWatchdogWorker.schedule(this)
        if (startedAt == 0L) {
            startedAt = System.currentTimeMillis()
        }
        ensureEngine()
        if (next != config || callback == null) {
            config = next
            startUpdates(next)
        }
        handler.removeCallbacks(staleCheck)
        handler.postDelayed(staleCheck, STALE_CHECK_MS)
        // Without "allow all the time" a restart from the background gets no
        // location, so the service is not sticky; the watchdog reports it.
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        running = false
        handler.removeCallbacksAndMessages(null)
        stopUpdates()
        discardEngine()
        super.onDestroy()
    }

    private fun discardEngine() {
        engine?.destroy()
        engine = null
        channel = null
        engineReady = false
        pendingFix = null
    }

    private fun reportStart(started: Boolean) {
        val listener = startListener ?: return
        startListener = null
        listener(started)
    }

    private fun startInForeground(): Boolean {
        val notification = TravelNotifications.ongoing(this, statusText)
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    TravelNotifications.ONGOING_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION,
                )
            } else {
                startForeground(TravelNotifications.ONGOING_ID, notification)
            }
            true
        } catch (error: Exception) {
            // Missing location permission or a start from the background.
            Log.w(TAG, "startForeground failed: ${error.javaClass.simpleName}")
            false
        }
    }

    private fun startUpdates(config: TravelConfig) {
        stopUpdates()
        val priority = if (config.precise) {
            Priority.PRIORITY_HIGH_ACCURACY
        } else {
            Priority.PRIORITY_BALANCED_POWER_ACCURACY
        }
        val request = LocationRequest.Builder(priority, config.intervalMs)
            .setMinUpdateIntervalMillis(config.intervalMs / 2)
            .build()
        val next = object : LocationCallback() {
            override fun onLocationResult(result: LocationResult) {
                result.lastLocation?.let { onFix(it) }
            }
        }
        val fused = client ?: LocationServices.getFusedLocationProviderClient(this)
        client = fused
        try {
            fused.requestLocationUpdates(request, next, Looper.getMainLooper())
            callback = next
        } catch (error: SecurityException) {
            Log.w(TAG, "location permission missing")
            updateStatus(getString(R.string.travel_status_no_permission), Status.NO_PERMISSION)
        }
    }

    private fun stopUpdates() {
        val current = callback ?: return
        client?.removeLocationUpdates(current)
        callback = null
    }

    private fun onFix(location: Location) {
        lastFixAt = System.currentTimeMillis()
        val ready = channel
        if (!engineReady || ready == null) {
            pendingFix = location
            return
        }
        sendFix(ready, location)
    }

    private fun sendFix(target: MethodChannel, location: Location) {
        val args = mapOf(
            "latitude" to location.latitude,
            "longitude" to location.longitude,
            "accuracy" to location.accuracy.toDouble(),
            "precise" to (config?.precise ?: true),
        )
        target.invokeMethod(
            "fix",
            args,
            object : MethodChannel.Result {
                override fun success(result: Any?) {
                    val reply = result as? Map<*, *>
                    if (reply?.get("published") == true) {
                        MainActivity.notifyRegionChanged()
                    }
                    val label = reply?.get("label") as? String
                    if (label != null) {
                        updateStatus(label, Status.TERRITORY)
                    } else if (status == Status.STALE || status == Status.WAITING) {
                        updateStatus(getString(R.string.travel_status_received), Status.RECEIVED)
                    }
                }

                override fun error(code: String, message: String?, details: Any?) {
                    Log.w(TAG, "fix handling failed: $code")
                }

                override fun notImplemented() {}
            },
        )
    }

    private fun ensureEngine() {
        if (engine != null) {
            return
        }
        val loader = FlutterInjector.instance().flutterLoader()
        loader.startInitialization(applicationContext)
        loader.ensureInitializationComplete(applicationContext, null)
        val created = FlutterEngine(applicationContext)
        val createdChannel = MethodChannel(created.dartExecutor.binaryMessenger, BACKGROUND_CHANNEL)
        createdChannel.setMethodCallHandler { call, result ->
            if (call.method == "ready") {
                engineReady = true
                result.success(null)
                pendingFix?.let {
                    pendingFix = null
                    sendFix(createdChannel, it)
                }
            } else {
                result.notImplemented()
            }
        }
        created.dartExecutor.executeDartEntrypoint(
            DartExecutor.DartEntrypoint(loader.findAppBundlePath(), ENTRYPOINT),
        )
        engine = created
        channel = createdChannel
    }

    /**
     * Stop in the notification: save MANUAL in Dart, tell the open app to
     * re-read the saved region, then stop.
     */
    private fun requestStopByUser() {
        if (stopping) {
            return
        }
        stopping = true
        TravelPrefs.setFollowEnabled(this, false)
        TravelPrefs.setUserStopped(this)
        TravelWatchdogWorker.cancel(this)
        stopUpdates()
        val ready = channel
        if (ready == null || !engineReady) {
            finishStop()
            return
        }
        ready.invokeMethod(
            "stopRequested",
            null,
            object : MethodChannel.Result {
                override fun success(result: Any?) = stopAnsweredBy(ready)

                override fun error(code: String, message: String?, details: Any?) =
                    stopAnsweredBy(ready)

                override fun notImplemented() = stopAnsweredBy(ready)
            },
        )
        handler.postDelayed(stopTimeout, STOP_TIMEOUT_MS)
    }

    /** The engine behind [stopped] answered the stop request. */
    private fun stopAnsweredBy(stopped: MethodChannel) {
        MainActivity.notifyRegionChanged()
        finishStopOf(stopped)
    }

    /** The engine behind [stopped] answered the stop; a newer start wins. */
    private fun finishStopOf(stopped: MethodChannel) {
        if (stopped === channel) {
            finishStop()
        }
    }

    private fun finishStop() {
        if (finished || !stopping) {
            return
        }
        handler.removeCallbacks(stopTimeout)
        finished = true
        running = false
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun checkStale() {
        val since = if (lastFixAt > 0) lastFixAt else startedAt
        if (since > 0 && System.currentTimeMillis() - since > STALE_MS) {
            updateStatus(getString(R.string.travel_status_stale), Status.STALE)
        }
    }

    private fun updateStatus(text: String, next: Status) {
        status = next
        if (text == statusText || !running) {
            statusText = text
            return
        }
        statusText = text
        TravelNotifications.update(this, text)
    }

    companion object {
        const val ACTION_STOP = "com.ebalumba.travel_location.STOP"
        private const val TAG = "TravelLocation"
        private const val BACKGROUND_CHANNEL = "com.ebalumba/travel_location_background"
        private const val ENTRYPOINT = "travelLocationMain"
        private const val STALE_MS = 20 * 60 * 1000L
        private const val STALE_CHECK_MS = 5 * 60 * 1000L
        private const val STOP_TIMEOUT_MS = 5_000L

        @Volatile
        var running: Boolean = false

        /**
         * Set by [MainActivity] for one `start` call: receives whether the
         * service entered the foreground.
         */
        @Volatile
        var startListener: ((Boolean) -> Unit)? = null
    }
}
