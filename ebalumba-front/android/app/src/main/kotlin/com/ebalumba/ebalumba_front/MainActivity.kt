package com.ebalumba.ebalumba_front

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    private val mainHandler = Handler(Looper.getMainLooper())
    private var pendingResume = false
    private var pendingStart: StartReply? = null

    /** Answers one `start` call exactly once. */
    private inner class StartReply(private val result: MethodChannel.Result) {
        private var sent = false

        fun send(started: Boolean) {
            if (sent) {
                return
            }
            sent = true
            if (pendingStart === this) {
                pendingStart = null
                TravelLocationService.startListener = null
            }
            result.success(started)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        takeResumeRequest(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        takeResumeRequest(intent)
    }

    override fun onResume() {
        super.onResume()
        if (pendingResume) {
            pendingResume = false
            resumeTravel()
        }
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        val channel = MethodChannel(flutterEngine.dartExecutor.binaryMessenger, CHANNEL)
        uiChannel = channel
        channel
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "start" -> {
                        val config = TravelConfig.fromArgs(call.arguments as? Map<*, *>)
                        TravelPrefs.setFollowEnabled(this, true)
                        startForResult(
                            config.putInto(Intent(this, TravelLocationService::class.java)),
                            result,
                        )
                    }
                    "stop" -> {
                        TravelPrefs.setFollowEnabled(this, false)
                        TravelPrefs.setUserStopped(this)
                        TravelWatchdogWorker.cancel(this)
                        stopService(Intent(this, TravelLocationService::class.java))
                        result.success(null)
                    }
                    "isRunning" -> result.success(TravelLocationService.running)
                    "openBatterySettings" -> result.success(openBatterySettings())
                    else -> result.notImplemented()
                }
            }
    }

    override fun cleanUpFlutterEngine(flutterEngine: FlutterEngine) {
        uiChannel = null
        pendingStart?.send(false)
        super.cleanUpFlutterEngine(flutterEngine)
    }

    /**
     * The watchdog notification was tapped: restart from a visible screen.
     * The activity is exported as the launcher, so only an intent carrying
     * the token the app stored for its own notification is honoured.
     */
    private fun takeResumeRequest(intent: Intent?) {
        if (intent?.action != ACTION_RESUME_TRAVEL) {
            return
        }
        val token = intent.getStringExtra(EXTRA_RESUME_TOKEN)
        intent.removeExtra(EXTRA_RESUME_TOKEN)
        intent.action = null
        if (TravelPrefs.takeResumeToken(this, token)) {
            pendingResume = true
        }
    }

    private fun resumeTravel() {
        if (TravelLocationService.running || !TravelPrefs.isFollowEnabled(this)) {
            return
        }
        if (TravelPrefs.loadConfig(this) == null || !hasLocationPermission()) {
            return
        }
        startTravelService(Intent(this, TravelLocationService::class.java))
    }

    /**
     * Replies to the `start` call once the service reports whether it reached
     * the foreground, or with false when it cannot be started or does not
     * report within [START_TIMEOUT_MS].
     */
    private fun startForResult(intent: Intent, result: MethodChannel.Result) {
        pendingStart?.send(false)
        val reply = StartReply(result)
        pendingStart = reply
        if (!hasLocationPermission()) {
            reply.send(false)
            return
        }
        TravelLocationService.startListener = { started -> mainHandler.post { reply.send(started) } }
        mainHandler.postDelayed({ reply.send(TravelLocationService.running) }, START_TIMEOUT_MS)
        if (!startTravelService(intent)) {
            reply.send(false)
        }
    }

    /**
     * Starts the service with startForegroundService; callers check the
     * location permission first, so the service can always enter the
     * foreground. Returns false when the system refuses the start.
     */
    private fun startTravelService(intent: Intent): Boolean =
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                startForegroundService(intent)
            } else {
                startService(intent)
            }
            true
        } catch (error: IllegalStateException) {
            // Android 12+: a foreground service start from the background.
            false
        } catch (error: SecurityException) {
            false
        }

    private fun hasLocationPermission(): Boolean =
        checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED ||
            checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED

    /** Opens the system list; no REQUEST_IGNORE_BATTERY_OPTIMIZATIONS needed. */
    private fun openBatterySettings(): Boolean =
        try {
            startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
            true
        } catch (error: ActivityNotFoundException) {
            false
        }

    companion object {
        const val CHANNEL = "com.ebalumba/travel_location"
        const val ACTION_RESUME_TRAVEL = "com.ebalumba.travel_location.RESUME"
        const val EXTRA_RESUME_TOKEN = "resume_token"
        private const val START_TIMEOUT_MS = 5_000L

        /** Channel of the UI engine while the activity is alive. */
        @Volatile
        private var uiChannel: MethodChannel? = null

        /** Travel service saved a new region: let the open app re-read it. */
        fun notifyRegionChanged() {
            val channel = uiChannel ?: return
            Handler(Looper.getMainLooper()).post {
                channel.invokeMethod("regionChanged", null)
            }
        }
    }
}
