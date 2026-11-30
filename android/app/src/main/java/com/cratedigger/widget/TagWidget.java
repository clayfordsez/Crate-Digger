package com.cratedigger.widget;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.widget.RemoteViews;

/**
 * Home-screen widget. Tap "+" to save the artist of whatever Spotify is playing to your
 * Crate; tap anywhere else to open the full app.
 */
public class TagWidget extends AppWidgetProvider {
    static final String ACTION_TAG = "com.cratedigger.widget.TAG";

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        render(context, null, false);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        if (!ACTION_TAG.equals(intent.getAction())) return;
        if (!Prefs.isPaired(context)) {
            render(context, context.getString(R.string.status_not_paired), false);
            return;
        }
        render(context, context.getString(R.string.status_tagging), true);
        // Network work off the main thread; goAsync keeps the receiver alive until done.
        final PendingResult pending = goAsync();
        final Context app = context.getApplicationContext();
        new Thread(() -> {
            try {
                Api.Result r = Api.tag(Prefs.url(app), Prefs.key(app));
                Prefs.setLastStatus(app, r.message);
                render(app, r.message, false);
            } finally {
                pending.finish();
            }
        }, "crate-digger-tag").start();
    }

    /** Redraw every instance of the widget. */
    static void render(Context context, String status, boolean busy) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(context);
        int[] ids = mgr.getAppWidgetIds(new ComponentName(context, TagWidget.class));
        if (ids.length == 0) return;

        RemoteViews v = new RemoteViews(context.getPackageName(), R.layout.widget_tag);
        String text = status;
        if (text == null) text = Prefs.lastStatus(context);
        if (text == null || text.isEmpty()) {
            text = context.getString(Prefs.isPaired(context) ? R.string.status_ready : R.string.status_not_paired);
        }
        v.setTextViewText(R.id.status, text);
        v.setTextViewText(R.id.tag_button, busy ? "…" : "+");
        v.setBoolean(R.id.tag_button, "setEnabled", !busy);

        // "+" → tag broadcast (explicit, immutable).
        Intent tag = new Intent(context, TagWidget.class).setAction(ACTION_TAG);
        PendingIntent tagPi = PendingIntent.getBroadcast(
                context, 1, tag, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        v.setOnClickPendingIntent(R.id.tag_button, tagPi);

        // Body → open the full app (the installed web app if paired, else setup screen).
        Intent open = Prefs.isPaired(context)
                ? new Intent(Intent.ACTION_VIEW, Uri.parse(Prefs.appUrl(context)))
                : new Intent(context, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent openPi = PendingIntent.getActivity(
                context, 2, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        v.setOnClickPendingIntent(R.id.body, openPi);

        mgr.updateAppWidget(ids, v);
    }
}
