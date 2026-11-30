package com.cratedigger.widget;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class WidgetLogicTest {
    private static final String KEY = "abcdefghijklmnopqrstuvwxyz012345";

    @Test
    public void parsesPairingLink() {
        Pairing.Data d = Pairing.parse("cratedigger://pair?url=https%3A%2F%2Fcd-1.catalystserverless.com%2F&key=" + KEY);
        assertNotNull(d);
        assertEquals("https://cd-1.catalystserverless.com", d.url);
        assertEquals(KEY, d.key);
    }

    @Test
    public void rejectsBadPairingLinks() {
        assertNull(Pairing.parse(null));
        assertNull(Pairing.parse("https://evil.example/pair?url=https://x.com&key=" + KEY));
        assertNull(Pairing.parse("cratedigger://pair?url=http%3A%2F%2Fplain.example&key=" + KEY)); // no HTTPS
        assertNull(Pairing.parse("cratedigger://pair?url=https%3A%2F%2Fx.example&key=short"));
        assertNull(Pairing.parse("cratedigger://other?url=https%3A%2F%2Fx.example&key=" + KEY));
    }

    @Test
    public void requiresHttps() {
        assertTrue(Pairing.isValidUrl("https://x.example"));
        assertFalse(Pairing.isValidUrl("http://x.example"));
        assertFalse(Pairing.isValidUrl("not a url"));
    }

    @Test
    public void mapsTagResponsesToWidgetText() {
        assertEquals("Saved Hollow Coast",
                Api.interpretTag(200, "{\"result\":\"added\",\"artist\":{\"name\":\"Hollow Coast\"}}").message);
        Api.Result exists = Api.interpretTag(200, "{\"result\":\"exists\",\"artist\":{\"name\":\"Dust Ballroom\"}}");
        assertEquals(Api.Kind.EXISTS, exists.kind);
        assertEquals("Already dug: Dust Ballroom", exists.message);
        assertEquals(Api.Kind.NOTHING_PLAYING, Api.interpretTag(200, "{\"result\":\"nothing_playing\"}").kind);
        assertEquals(Api.Kind.BAD_KEY, Api.interpretTag(401, "{\"error\":\"no\"}").kind);
        assertEquals(Api.Kind.RECONNECT_SPOTIFY, Api.interpretTag(409, "{\"code\":\"spotify_auth_required\"}").kind);
        assertEquals("Spotify down", Api.interpretTag(502, "{\"error\":\"Spotify down\"}").message);
        assertEquals("Error 500", Api.interpretTag(500, "not json").message);
    }
}
