package app.sijda.sijda

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build

/**
 * Receives offline AlarmManager schedules for daily prayer times and
 * posts a calm local notification when notification permission is granted.
 */
class PrayerReminderReceiver : BroadcastReceiver() {
    companion object {
        const val CHANNEL_ID = "sajdah_prayer_reminders"
        const val EXTRA_ID = "reminder_id"
        const val EXTRA_TITLE = "reminder_title"
        const val EXTRA_BODY = "reminder_body"
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            context.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            return
        }
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Prayer Time Reminders",
                NotificationManager.IMPORTANCE_DEFAULT
            ).apply {
                description = "Offline local reminders for scheduled daily prayers."
            }
            manager.createNotificationChannel(channel)
        }

        val id = intent.getIntExtra(EXTRA_ID, 201)
        val title = intent.getStringExtra(EXTRA_TITLE) ?: "Sajdah Prayer Reminder"
        val body = intent.getStringExtra(EXTRA_BODY) ?: "Quiet reminder for daily worship."

        val launchIntent = context.packageManager.getLaunchIntentForPackage(context.packageName)
        val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val contentIntent = launchIntent?.let {
            PendingIntent.getActivity(context, id, it, pendingFlags)
        }

        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(context, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(context)
        }
        builder
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle(title)
            .setContentText(body)
            .setAutoCancel(true)
        if (contentIntent != null) {
            builder.setContentIntent(contentIntent)
        }
        manager.notify(id, builder.build())
    }
}
