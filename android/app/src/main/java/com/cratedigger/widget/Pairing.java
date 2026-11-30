package com.cratedigger.widget;

import java.io.UnsupportedEncodingException;
import java.net.URI;
import java.net.URLDecoder;
import java.util.HashMap;
import java.util.Map;

/** Pure helpers for pairing links (unit-tested without Android). */
final class Pairing {
    private Pairing() {}

    static final class Data {
        final String url;
        final String key;

        Data(String url, String key) {
            this.url = url;
            this.key = key;
        }
    }

    /** Parse cratedigger://pair?url=…&key=… ; returns null when invalid. */
    static Data parse(String link) {
        if (link == null) return null;
        try {
            URI u = new URI(link);
            if (!"cratedigger".equals(u.getScheme()) || !"pair".equals(u.getHost())) return null;
            Map<String, String> q = query(u.getRawQuery());
            String url = normalizeUrl(q.get("url"));
            String key = q.get("key") == null ? "" : q.get("key").trim();
            if (!isValidUrl(url) || key.length() < 16) return null;
            return new Data(url, key);
        } catch (Exception e) {
            return null;
        }
    }

    static Map<String, String> query(String raw) throws UnsupportedEncodingException {
        Map<String, String> out = new HashMap<>();
        if (raw == null || raw.isEmpty()) return out;
        for (String part : raw.split("&")) {
            int i = part.indexOf('=');
            String k = URLDecoder.decode(i < 0 ? part : part.substring(0, i), "UTF-8");
            String v = i < 0 ? "" : URLDecoder.decode(part.substring(i + 1), "UTF-8");
            out.put(k, v);
        }
        return out;
    }

    static String normalizeUrl(String url) {
        if (url == null) return "";
        String u = url.trim();
        while (u.endsWith("/")) u = u.substring(0, u.length() - 1);
        return u;
    }

    /** The backend must be HTTPS (Catalyst always is); the app key must never go over plain HTTP. */
    static boolean isValidUrl(String url) {
        try {
            URI u = new URI(url);
            return "https".equals(u.getScheme()) && u.getHost() != null;
        } catch (Exception e) {
            return false;
        }
    }

    static String host(String url) {
        try {
            return new URI(url).getHost();
        } catch (Exception e) {
            return url;
        }
    }
}
