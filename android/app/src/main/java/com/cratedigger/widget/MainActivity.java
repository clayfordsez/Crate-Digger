package com.cratedigger.widget;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.TextView;

/**
 * Setup screen: pairs the widget with your Crate Digger backend (via the "Pair widget"
 * link in the web app's Settings, or by typing the URL and app key), and explains how
 * to add the widget.
 */
public class MainActivity extends Activity {
    private TextView statusView;
    private EditText urlField;
    private EditText keyField;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);
        statusView = findViewById(R.id.pair_status);
        urlField = findViewById(R.id.url_field);
        keyField = findViewById(R.id.key_field);
        Button save = findViewById(R.id.save_button);
        Button open = findViewById(R.id.open_button);
        Button unpair = findViewById(R.id.unpair_button);

        urlField.setText(Prefs.url(this));
        save.setOnClickListener(v -> {
            String url = Pairing.normalizeUrl(urlField.getText().toString());
            String key = keyField.getText().toString().trim();
            if (!Pairing.isValidUrl(url)) {
                statusView.setText(R.string.err_url);
                return;
            }
            if (key.length() < 16) {
                statusView.setText(R.string.err_key);
                return;
            }
            pair(url, key);
        });
        open.setOnClickListener(v -> {
            if (Prefs.isPaired(this)) startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(Prefs.appUrl(this))));
        });
        unpair.setOnClickListener(v -> {
            Prefs.clear(this);
            keyField.setText("");
            refresh();
            TagWidget.render(this, null, false);
        });

        refresh();
        handleLink(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleLink(intent);
    }

    private void handleLink(Intent intent) {
        if (intent == null || intent.getData() == null) return;
        final Pairing.Data d = Pairing.parse(intent.getData().toString());
        if (d == null) {
            statusView.setText(R.string.err_link);
            return;
        }
        // Always confirm: a pairing link replaces where your taps are sent.
        new AlertDialog.Builder(this)
                .setTitle(R.string.confirm_title)
                .setMessage(getString(R.string.confirm_message, Pairing.host(d.url)))
                .setPositiveButton(R.string.confirm_yes, (dlg, w) -> pair(d.url, d.key))
                .setNegativeButton(android.R.string.cancel, null)
                .show();
    }

    private void pair(String url, String key) {
        statusView.setText(R.string.checking);
        new Thread(() -> {
            Api.Result r = Api.check(url, key);
            runOnUiThread(() -> {
                if (r.kind == Api.Kind.ADDED) {
                    Prefs.save(this, url, key);
                    Prefs.setLastStatus(this, "");
                    keyField.setText("");
                    TagWidget.render(this, null, false);
                }
                statusView.setText(r.message);
                refresh();
            });
        }).start();
    }

    private void refresh() {
        boolean paired = Prefs.isPaired(this);
        findViewById(R.id.open_button).setVisibility(paired ? View.VISIBLE : View.GONE);
        findViewById(R.id.unpair_button).setVisibility(paired ? View.VISIBLE : View.GONE);
        TextView heading = findViewById(R.id.paired_heading);
        heading.setText(paired ? getString(R.string.paired_with, Pairing.host(Prefs.url(this))) : getString(R.string.not_paired));
    }
}
