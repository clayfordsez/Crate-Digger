package com.cratedigger.widget;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.window.OnBackInvokedDispatcher;

import org.json.JSONObject;

/**
 * Crate Digger as its own app: the web app in a full-screen window (the same engine as Chrome,
 * but separate from it, with its own icon and place in recent apps, and no address bar).
 * Links to anything else (Spotify, AllMusic, Wikipedia…) open in their own apps.
 */
public class AppActivity extends Activity {
    private static final int FILE_REQUEST = 7;
    private WebView web;
    private ValueCallback<Uri[]> pendingFiles;
    private boolean keySeeded;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (!Prefs.isPaired(this)) {
            // First run: pair with your backend, then come back here.
            startActivity(new Intent(this, MainActivity.class));
            finish();
            return;
        }

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(getColor(R.color.charcoal));
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.charcoal));
        root.addView(web, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);
        applyInsets(root);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setUserAgentString(s.getUserAgentString() + " CrateDiggerApp");

        final String appHost = Uri.parse(Prefs.url(this)).getHost();
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (staysInApp(u, appHost)) return false;
                openElsewhere(u);
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                seedAppKey(url, appHost);
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (pendingFiles != null) pendingFiles.onReceiveValue(null);
                pendingFiles = cb;
                try {
                    startActivityForResult(params.createIntent(), FILE_REQUEST);
                    return true;
                } catch (ActivityNotFoundException e) {
                    pendingFiles = null;
                    return false;
                }
            }
        });

        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::goBack);
        }

        if (savedInstanceState != null) web.restoreState(savedInstanceState);
        else web.loadUrl(Prefs.appUrl(this));
    }

    /** The app itself and Spotify's sign-in stay here; everything else opens in its own app. */
    static boolean staysInApp(Uri u, String appHost) {
        String scheme = u.getScheme();
        if (!"https".equals(scheme)) return false;
        String host = u.getHost();
        if (host == null) return false;
        if (host.equals(appHost)) {
            String path = u.getPath() == null ? "" : u.getPath();
            return path.startsWith("/app") || path.startsWith("/server/api/auth");
        }
        return host.equals("accounts.spotify.com");
    }

    private void openElsewhere(Uri u) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, u).addCategory(Intent.CATEGORY_BROWSABLE));
        } catch (ActivityNotFoundException e) {
            // Nothing can open it; ignore.
        }
    }

    /** Signs the web app in with the key you paired the widget with, the first time only. */
    private void seedAppKey(String url, String appHost) {
        if (keySeeded || url == null || !appHost.equals(Uri.parse(url).getHost())) return;
        keySeeded = true;
        String key = JSONObject.quote(Prefs.key(this));
        web.evaluateJavascript(
                "(function(){try{if(!localStorage.getItem('cd.appKey')){localStorage.setItem('cd.appKey'," + key + ");location.reload();}}catch(e){}})()",
                null);
    }

    private void goBack() {
        if (web != null && web.canGoBack()) web.goBack();
        else finish();
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        // Android 12 and older; newer versions use the callback registered in onCreate.
        if (keyCode == KeyEvent.KEYCODE_BACK && Build.VERSION.SDK_INT < 33) {
            goBack();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        // Opened again (e.g. from the widget): keep where you were.
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != FILE_REQUEST || pendingFiles == null) return;
        pendingFiles.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
        pendingFiles = null;
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        if (web != null) web.saveState(out);
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (web != null) web.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }

    @Override
    protected void onDestroy() {
        if (web != null) web.destroy();
        super.onDestroy();
    }

    /** Keep the page clear of the status bar, navigation bar and keyboard. */
    private static void applyInsets(View v) {
        if (Build.VERSION.SDK_INT < 30) return;
        v.setOnApplyWindowInsetsListener((view, insets) -> {
            Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime() | WindowInsets.Type.displayCutout());
            view.setPadding(i.left, i.top, i.right, i.bottom);
            return WindowInsets.CONSUMED;
        });
    }
}
