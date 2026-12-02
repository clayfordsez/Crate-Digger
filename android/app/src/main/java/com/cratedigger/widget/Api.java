package com.cratedigger.widget;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/** Minimal client for the two backend calls the widget needs. */
final class Api {
    private Api() {}

    enum Kind { ADDED, EXISTS, NOTHING_PLAYING, NOT_PAIRED, BAD_KEY, RECONNECT_SPOTIFY, OFFLINE, ERROR }

    static final class Result {
        final Kind kind;
        final String message;

        Result(Kind kind, String message) {
            this.kind = kind;
            this.message = message;
        }
    }

    /** POST /server/api/tag — save the artist of whatever is playing on Spotify. */
    static Result tag(String baseUrl, String key) {
        if (baseUrl.isEmpty() || key.isEmpty()) return new Result(Kind.NOT_PAIRED, "Open the app to pair");
        try {
            Http r;
            try {
                r = request("POST", baseUrl + "/server/api/tag", key, FIRST_READ_TIMEOUT_MS);
            } catch (SocketTimeoutException slow) {
                // Usually a cold start. Tagging is idempotent (a repeat says "Already dug"), so retry once.
                r = request("POST", baseUrl + "/server/api/tag", key, RETRY_READ_TIMEOUT_MS);
            }
            return interpretTag(r.status, r.body);
        } catch (UnknownHostException | SocketTimeoutException e) {
            return new Result(Kind.OFFLINE, "Couldn't reach Crate Digger");
        } catch (IOException e) {
            return new Result(Kind.OFFLINE, "Network error");
        }
    }

    /** GET /server/api/status — used by the setup screen to verify pairing. */
    static Result check(String baseUrl, String key) {
        try {
            Http r = request("GET", baseUrl + "/server/api/status", key, RETRY_READ_TIMEOUT_MS);
            if (r.status == 401) return new Result(Kind.BAD_KEY, "App key rejected");
            if (r.status != 200) return new Result(Kind.ERROR, "Backend error " + r.status);
            JSONObject j = new JSONObject(r.body);
            boolean connected = j.optBoolean("connected");
            return new Result(Kind.ADDED, connected ? "Connected · Spotify linked" : "Connected · Spotify not linked yet");
        } catch (Exception e) {
            return new Result(Kind.OFFLINE, "Couldn't reach the backend");
        }
    }

    /** Pure mapping of the /tag response to widget text (unit-tested). */
    static Result interpretTag(int status, String body) {
        JSONObject j;
        try {
            j = new JSONObject(body == null || body.isEmpty() ? "{}" : body);
        } catch (Exception e) {
            j = new JSONObject();
        }
        if (status == 401) return new Result(Kind.BAD_KEY, "App key rejected — re-pair");
        if (status == 409 || "spotify_auth_required".equals(j.optString("code"))) {
            return new Result(Kind.RECONNECT_SPOTIFY, "Reconnect Spotify in the app");
        }
        if (status == 429) return new Result(Kind.ERROR, "Spotify is busy — try again");
        if (status != 200) {
            String err = j.optString("error", "");
            return new Result(Kind.ERROR, err.isEmpty() ? "Error " + status : err);
        }
        String result = j.optString("result");
        JSONObject artist = j.optJSONObject("artist");
        String name = artist == null ? "" : artist.optString("name");
        switch (result) {
            case "added":
                return new Result(Kind.ADDED, "Saved " + name);
            case "exists":
                return new Result(Kind.EXISTS, "Already dug: " + name);
            case "nothing_playing":
                return new Result(Kind.NOTHING_PLAYING, "Nothing playing");
            default:
                return new Result(Kind.ERROR, "Unexpected response");
        }
    }

    private static final class Http {
        final int status;
        final String body;

        Http(int status, String body) {
            this.status = status;
            this.body = body;
        }
    }

    // Two attempts must fit in the ~60 s a background broadcast gets (goAsync in TagWidget).
    private static final int CONNECT_TIMEOUT_MS = 6000;
    private static final int FIRST_READ_TIMEOUT_MS = 18000;
    private static final int RETRY_READ_TIMEOUT_MS = 25000;

    private static Http request(String method, String url, String key, int readTimeoutMs) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setRequestMethod(method);
            // Catalyst functions can cold-start, so allow a generous read timeout.
            c.setConnectTimeout(CONNECT_TIMEOUT_MS);
            c.setReadTimeout(readTimeoutMs);
            c.setRequestProperty("X-App-Key", key);
            c.setRequestProperty("Accept", "application/json");
            if ("POST".equals(method)) {
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json");
                try (OutputStream os = c.getOutputStream()) {
                    os.write("{}".getBytes(StandardCharsets.UTF_8));
                }
            }
            int status = c.getResponseCode();
            InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
            return new Http(status, read(in));
        } finally {
            c.disconnect();
        }
    }

    private static String read(InputStream in) throws IOException {
        if (in == null) return "";
        try (InputStream is = in; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[4096];
            int n;
            while ((n = is.read(buf)) > 0) out.write(buf, 0, n);
            return out.toString("UTF-8");
        }
    }
}
