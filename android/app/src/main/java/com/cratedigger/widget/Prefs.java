package com.cratedigger.widget;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

/** Backend URL + app key, stored privately on the device. */
final class Prefs {
    private static final String FILE = "crate_digger";
    private static final String KEY_URL = "backend_url";
    private static final String KEY_APP_KEY = "app_key";
    private static final String KEY_LAST = "last_status";

    private Prefs() {}

    private static SharedPreferences sp(Context c) {
        return c.getSharedPreferences(FILE, Context.MODE_PRIVATE);
    }

    static String url(Context c) {
        return sp(c).getString(KEY_URL, "");
    }

    static String key(Context c) {
        return sp(c).getString(KEY_APP_KEY, "");
    }

    static boolean isPaired(Context c) {
        return !url(c).isEmpty() && !key(c).isEmpty();
    }

    static void save(Context c, String url, String key) {
        sp(c).edit().putString(KEY_URL, Pairing.normalizeUrl(url)).putString(KEY_APP_KEY, key.trim()).apply();
    }

    static void clear(Context c) {
        sp(c).edit().clear().apply();
    }

    /** Last line shown on the widget, so it survives widget re-renders. */
    static String lastStatus(Context c) {
        return sp(c).getString(KEY_LAST, "");
    }

    static void setLastStatus(Context c, String s) {
        sp(c).edit().putString(KEY_LAST, s).apply();
    }

    /** Where tapping the widget body goes: the installed web app (opens in its PWA window if installed). */
    static String appUrl(Context c) {
        return url(c) + "/app/";
    }

    /** Opens Crate Digger in its own app window (not a browser tab). */
    static Intent openAppIntent(Context c) {
        return new Intent(c, AppActivity.class);
    }
}
