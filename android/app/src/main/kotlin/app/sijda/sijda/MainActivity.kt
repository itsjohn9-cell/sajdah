package app.sijda.sijda

import android.Manifest
import android.app.AlarmManager
import android.app.PendingIntent
import android.app.PictureInPictureParams
import android.app.RemoteAction
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.drawable.Icon
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.media.AudioAttributes
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.util.Rational
import android.view.WindowManager
import android.webkit.PermissionRequest
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    @Volatile
    var cameraForeground = false
        private set
    private val cameraViews = mutableSetOf<RakatCameraView>()
    private var pendingCamera: PermissionRequest? = null
    private var systemChannel: MethodChannel? = null
    private var compassChannel: EventChannel? = null
    private var compassStreamHandler: CompassStreamHandler? = null
    private var pipReceiverRegistered = false

    companion object {
        private const val SYSTEM_CHANNEL = "sijda/system"
        private const val COMPASS_CHANNEL = "sijda/compass"
        private const val ACTION_PIP_INCREMENT = "app.sijda.sijda.PIP_INCREMENT"
    }

    private class CompassStreamHandler(context: Context) :
        EventChannel.StreamHandler, SensorEventListener {
        private val sensorManager =
            context.getSystemService(Context.SENSOR_SERVICE) as? SensorManager
        private val rotationSensor =
            sensorManager?.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR)
        private val accelSensor =
            sensorManager?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
        private val magSensor =
            sensorManager?.getDefaultSensor(Sensor.TYPE_MAGNETIC_FIELD)
        private var sink: EventChannel.EventSink? = null
        private val accelValues = FloatArray(3)
        private val magValues = FloatArray(3)
        private var hasAccel = false
        private var hasMag = false
        private var magAccuracy = SensorManager.SENSOR_STATUS_ACCURACY_MEDIUM
        private var lastEmitMs = 0L

        fun hasCompass(): Boolean = rotationSensor != null || magSensor != null

        override fun onListen(arguments: Any?, events: EventChannel.EventSink?) {
            sink = events
            lastEmitMs = 0L
            if (rotationSensor != null) {
                sensorManager?.registerListener(
                    this,
                    rotationSensor,
                    SensorManager.SENSOR_DELAY_UI
                )
            } else if (accelSensor != null && magSensor != null) {
                sensorManager?.registerListener(this, accelSensor, SensorManager.SENSOR_DELAY_UI)
                sensorManager?.registerListener(this, magSensor, SensorManager.SENSOR_DELAY_UI)
            }
        }

        override fun onCancel(arguments: Any?) {
            stop()
        }

        fun stop() {
            sensorManager?.unregisterListener(this)
            sink = null
            hasAccel = false
            hasMag = false
        }

        override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {
            if (sensor?.type == Sensor.TYPE_MAGNETIC_FIELD ||
                sensor?.type == Sensor.TYPE_ROTATION_VECTOR) {
                magAccuracy = accuracy
            }
        }

        override fun onSensorChanged(event: SensorEvent?) {
            val activeSink = sink ?: return
            if (event == null) return
            val rotationMatrix = FloatArray(9)
            val orientation = FloatArray(3)
            var updated = false
            when (event.sensor.type) {
                Sensor.TYPE_ROTATION_VECTOR -> {
                    SensorManager.getRotationMatrixFromVector(rotationMatrix, event.values)
                    SensorManager.getOrientation(rotationMatrix, orientation)
                    updated = true
                }
                Sensor.TYPE_ACCELEROMETER -> {
                    System.arraycopy(event.values, 0, accelValues, 0, 3)
                    hasAccel = true
                }
                Sensor.TYPE_MAGNETIC_FIELD -> {
                    System.arraycopy(event.values, 0, magValues, 0, 3)
                    hasMag = true
                    magAccuracy = event.accuracy
                }
            }
            if (!updated && hasAccel && hasMag &&
                SensorManager.getRotationMatrix(rotationMatrix, null, accelValues, magValues)) {
                SensorManager.getOrientation(rotationMatrix, orientation)
                updated = true
            }
            if (!updated) return
            val now = SystemClock.elapsedRealtime()
            if (now - lastEmitMs < 75L) return
            lastEmitMs = now
            val headingDeg = ((Math.toDegrees(orientation[0].toDouble()) + 360.0) % 360.0)
            activeSink.success(mapOf("heading" to headingDeg, "accuracy" to magAccuracy))
        }
    }

    private val pipActionReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == ACTION_PIP_INCREMENT) {
                systemChannel?.invokeMethod("onPipIncrement", null)
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        registerPipReceiver()
    }

    private fun registerPipReceiver() {
        if (pipReceiverRegistered) return
        val filter = IntentFilter(ACTION_PIP_INCREMENT)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(pipActionReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            @Suppress("UnspecifiedRegisterReceiverFlag")
            registerReceiver(pipActionReceiver, filter)
        }
        pipReceiverRegistered = true
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        flutterEngine.platformViewsController.registry.registerViewFactory(
            "sijda/automatic-rakat",
            RakatCameraFactory(this, cameraViews)
        )
        systemChannel = MethodChannel(flutterEngine.dartExecutor.binaryMessenger, SYSTEM_CHANNEL).also { channel ->
            channel.setMethodCallHandler { call, result ->
                when (call.method) {
                    "isPipSupported" -> result.success(isPipSupported())
                    "hasCompass" -> result.success(compassStreamHandler?.hasCompass() == true)
                    "schedulePrayerReminders" -> {
                        val items = call.argument<List<Map<String, Any>>>("items") ?: emptyList()
                        result.success(schedulePrayerReminders(items))
                    }
                    "cancelPrayerReminders" -> {
                        cancelPrayerReminders()
                        result.success(true)
                    }
                    "enterPip" -> {
                        val width = call.argument<Int>("aspectWidth") ?: 4
                        val height = call.argument<Int>("aspectHeight") ?: 5
                        result.success(enterPipMode(width, height))
                    }
                    "vibrateAlert" -> {
                        val pattern = call.argument<String>("pattern") ?: "milestone"
                        result.success(triggerVibrationBeep(pattern))
                    }
                    "setKeepScreenOn" -> {
                        val enabled = call.argument<Boolean>("enabled") == true
                        runOnUiThread {
                            if (enabled) {
                                window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                            } else {
                                window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                            }
                        }
                        result.success(true)
                    }
                    else -> result.notImplemented()
                }
            }
        }
        compassStreamHandler = CompassStreamHandler(this).also { handler ->
            compassChannel = EventChannel(
                flutterEngine.dartExecutor.binaryMessenger,
                COMPASS_CHANNEL
            ).apply {
                setStreamHandler(handler)
            }
        }
    }

    private fun schedulePrayerReminders(items: List<Map<String, Any>>): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 7402)
        }
        val alarmManager = getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return false
        cancelPrayerReminders()
        val now = System.currentTimeMillis()
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        for (item in items) {
            val id = (item["id"] as? Number)?.toInt() ?: continue
            val triggerAtMs = (item["triggerAtMs"] as? Number)?.toLong() ?: continue
            if (triggerAtMs <= now) continue
            val title = item["title"] as? String ?: "Prayer Time"
            val body = item["body"] as? String ?: "Quiet reminder from Sajdah."
            val intent = Intent(this, PrayerReminderReceiver::class.java).apply {
                putExtra(PrayerReminderReceiver.EXTRA_ID, id)
                putExtra(PrayerReminderReceiver.EXTRA_TITLE, title)
                putExtra(PrayerReminderReceiver.EXTRA_BODY, body)
            }
            val pending = PendingIntent.getBroadcast(this, id, intent, flags)
            alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pending)
        }
        return true
    }

    private fun cancelPrayerReminders() {
        val alarmManager = getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        for (id in 201..210) {
            val intent = Intent(this, PrayerReminderReceiver::class.java)
            val pending = PendingIntent.getBroadcast(this, id, intent, flags)
            alarmManager.cancel(pending)
        }
    }

    private fun isPipSupported(): Boolean {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)
    }

    private fun enterPipMode(width: Int, height: Int): Boolean {
        if (!isPipSupported()) return false
        return try {
            val safeWidth = width.coerceAtLeast(1)
            val safeHeight = height.coerceAtLeast(1)
            val intent = Intent(ACTION_PIP_INCREMENT).setPackage(packageName)
            val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            val pendingIntent = PendingIntent.getBroadcast(this, 101, intent, pendingFlags)
            val action = RemoteAction(
                Icon.createWithResource(this, android.R.drawable.ic_input_add),
                "Count +1",
                "Increment tasbeeh counter",
                pendingIntent
            )
            val builder = PictureInPictureParams.Builder()
                .setAspectRatio(Rational(safeWidth, safeHeight))
                .setActions(listOf(action))
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                builder.setSeamlessResizeEnabled(true)
            }
            enterPictureInPictureMode(builder.build())
        } catch (_: Exception) {
            false
        }
    }

    private fun triggerVibrationBeep(pattern: String): Boolean {
        val vibrator: Vibrator? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val manager = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
            manager?.defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        }
        if (vibrator == null || !vibrator.hasVibrator()) return false

        val timings: LongArray
        val amplitudes: IntArray
        when (pattern) {
            "complete" -> {
                timings = longArrayOf(0, 180, 85, 180, 85, 340)
                amplitudes = intArrayOf(0, 255, 0, 255, 0, 255)
            }
            "milestone" -> {
                timings = longArrayOf(0, 170, 90, 260)
                amplitudes = intArrayOf(0, 255, 0, 255)
            }
            else -> {
                timings = longArrayOf(0, 40)
                amplitudes = intArrayOf(0, 190)
            }
        }

        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                val effect = VibrationEffect.createWaveform(timings, amplitudes, -1)
                val attrs = VibrationAttributes.Builder()
                    .setUsage(VibrationAttributes.USAGE_ALARM)
                    .build()
                vibrator.vibrate(effect, attrs)
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val effect = VibrationEffect.createWaveform(timings, amplitudes, -1)
                val attrs = AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build()
                @Suppress("DEPRECATION")
                vibrator.vibrate(effect, attrs)
            } else {
                @Suppress("DEPRECATION")
                vibrator.vibrate(timings, -1)
            }
            true
        } catch (_: Exception) {
            false
        }
    }

    override fun onPictureInPictureModeChanged(
        isInPictureInPictureMode: Boolean,
        newConfig: Configuration
    ) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        systemChannel?.invokeMethod("onPipChanged", isInPictureInPictureMode)
    }

    fun requestCamera(request: PermissionRequest) {
        if (request.origin.scheme != "https" ||
            request.origin.host != "appassets.androidplatform.net" ||
            request.origin.port != -1 ||
            !request.resources.contentEquals(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))) {
            request.deny()
            return
        }
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
        } else if (pendingCamera == null) {
            pendingCamera = request
            requestPermissions(arrayOf(Manifest.permission.CAMERA), 7401)
        } else {
            request.deny()
        }
    }

    fun cancelCameraRequest(request: PermissionRequest? = null) {
        if (request == null || request === pendingCamera) {
            pendingCamera?.deny()
            pendingCamera = null
        }
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<out String>, results: IntArray) {
        super.onRequestPermissionsResult(code, permissions, results)
        if (code == 7401) {
            val request = pendingCamera
            pendingCamera = null
            if (request != null) {
                if (results.isNotEmpty() && results[0] == PackageManager.PERMISSION_GRANTED) {
                    request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
                } else {
                    request.deny()
                }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        cameraForeground = true
    }

    override fun onPause() {
        cameraForeground = false
        cameraViews.toList().forEach { it.stopCamera() }
        cancelCameraRequest()
        super.onPause()
    }

    override fun onDestroy() {
        if (pipReceiverRegistered) {
            try {
                unregisterReceiver(pipActionReceiver)
            } catch (_: Exception) {}
            pipReceiverRegistered = false
        }
        compassStreamHandler?.stop()
        compassChannel?.setStreamHandler(null)
        systemChannel?.setMethodCallHandler(null)
        super.onDestroy()
    }
}
