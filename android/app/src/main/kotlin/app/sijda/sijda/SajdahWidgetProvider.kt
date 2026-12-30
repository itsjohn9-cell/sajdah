package app.sijda.sijda

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews

/**
 * Home-screen Android widget for quick +1 Tasbeeh counting and launching Sajdah.
 */
class SajdahWidgetProvider : AppWidgetProvider() {
    companion object {
        private const val PREFS = "sajdah_widget_prefs"
        private const val KEY_COUNT = "widget_tasbeeh_count"
        private const val ACTION_INCREMENT = "app.sijda.sijda.WIDGET_TASBEEH_ADD"
        private const val ACTION_RESET = "app.sijda.sijda.WIDGET_TASBEEH_RESET"

        fun updateWidget(context: Context, manager: AppWidgetManager, widgetId: Int) {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val count = prefs.getInt(KEY_COUNT, 0)
            val views = RemoteViews(context.packageName, R.layout.sajdah_widget)
            views.setTextViewText(R.id.widget_count, count.toString())

            val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            val addIntent = Intent(context, SajdahWidgetProvider::class.java).apply {
                action = ACTION_INCREMENT
            }
            views.setOnClickPendingIntent(
                R.id.widget_add_button,
                PendingIntent.getBroadcast(context, 401, addIntent, flags)
            )

            val resetIntent = Intent(context, SajdahWidgetProvider::class.java).apply {
                action = ACTION_RESET
            }
            views.setOnClickPendingIntent(
                R.id.widget_reset_button,
                PendingIntent.getBroadcast(context, 402, resetIntent, flags)
            )

            val launchIntent = context.packageManager.getLaunchIntentForPackage(context.packageName)
            if (launchIntent != null) {
                views.setOnClickPendingIntent(
                    R.id.widget_title,
                    PendingIntent.getActivity(context, 403, launchIntent, flags)
                )
            }
            manager.updateAppWidget(widgetId, views)
        }
    }

    override fun onUpdate(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetIds: IntArray
    ) {
        for (id in appWidgetIds) {
            updateWidget(context, appWidgetManager, id)
        }
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        val action = intent.action ?: return
        if (action == ACTION_INCREMENT || action == ACTION_RESET) {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val current = prefs.getInt(KEY_COUNT, 0)
            val next = if (action == ACTION_RESET) 0 else (current + 1).coerceAtMost(1000000)
            prefs.edit().putInt(KEY_COUNT, next).apply()
            val manager = AppWidgetManager.getInstance(context)
            val ids = manager.getAppWidgetIds(ComponentName(context, SajdahWidgetProvider::class.java))
            for (id in ids) {
                updateWidget(context, manager, id)
            }
        }
    }
}
