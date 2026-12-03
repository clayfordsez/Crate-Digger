// @vitest-environment node
import { handle, makeState, verifyState, type ApiRequest, type AppContext } from './app';
import { MemoryKv } from './kv';
import { pollOnce } from './poll';
import { Repo } from './repo';
import type { MusicSource } from '../src/lib/source';
import type { CrateEntry, NowPlaying, Play } from '../src/lib/types';

const KEY = 'k'.repeat(32);
const NOW = Date.parse('2026-11-30T12:00:00Z');

function play(iso: string, artistId = 'a1', trackId = iso): Play {
  return {
    playedAt: iso,
    context: null,
    track: {
      id: trackId,
      name: `T ${trackId}`,
      durationMs: 1,
      artists: [{ id: artistId, name: `Artist ${artistId}` }],
      album: { id: 'al', name: 'Album', imageUrl: 'img' },
    },
  };
}

function fakeSource(over: Partial<MusicSource> = {}): MusicSource {
  return {
    kind: 'spotify',
    getRecentlyPlayed: async () => [],
    getNowPlaying: async () => null,
    searchArtists: async () => [],
    getArtist: async (id) => ({ id, name: `Artist ${id}`, imageUrl: 'artist.jpg', spotifyUrl: `https://open.spotify.com/artist/${id}` }),
    getArtistReleases: async () => [],
    ...over,
  };
}

function setup(over: Partial<AppContext> = {}) {
  const kv = new MemoryKv();
  const ctx: AppContext = {
    kv,
    env: { APP_KEY: KEY, SPOTIFY_CLIENT_ID: 'cid', SPOTIFY_CLIENT_SECRET: 'sec', PUBLIC_URL: 'https://cd.example.com' },
    deps: { fetch: vi.fn() as unknown as typeof fetch, now: () => NOW, sleep: async () => {} },
    source: fakeSource(),
    ...over,
  };
  const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const url = new URL(path, 'https://cd.example.com');
    const req: ApiRequest = {
      method,
      path: url.pathname,
      query: url.searchParams,
      headers: { authorization: `Bearer ${KEY}`, ...headers },
      body,
    };
    return handle(req, ctx);
  };
  return { kv, ctx, call, repo: new Repo(kv) };
}

const connect = (repo: Repo) =>
  repo.saveTokens({ accessToken: 'a', refreshToken: 'r', expiresAt: NOW + 3600_000, scope: '', connectedAt: '' });

describe('auth', () => {
  it('rejects requests without the app key but leaves /health public', async () => {
    const { call } = setup();
    expect((await call('GET', '/server/api/crate', undefined, { authorization: '' })).status).toBe(401);
    expect((await call('GET', '/server/api/crate', undefined, { authorization: 'Bearer nope' })).status).toBe(401);
    expect((await call('GET', '/server/api/health', undefined, { authorization: '' })).status).toBe(200);
  });

  it('accepts the app key in X-App-Key (what the apps send through Catalyst)', async () => {
    const { call } = setup();
    expect((await call('GET', '/server/api/crate', undefined, { authorization: '', 'x-app-key': KEY })).status).toBe(200);
    expect((await call('GET', '/server/api/crate', undefined, { authorization: '', 'x-app-key': 'nope' })).status).toBe(401);
  });

  it('refuses to run with a weak or missing APP_KEY', async () => {
    const { call, ctx } = setup();
    ctx.env.APP_KEY = 'short';
    const r = await call('GET', '/crate', undefined, { authorization: 'Bearer short' });
    expect(r.status).toBe(500);
  });

  it('signs OAuth state and rejects tampering or expiry', () => {
    const s = makeState(KEY, NOW);
    expect(verifyState(KEY, s, NOW)).toBe(true);
    expect(verifyState(KEY, s + 'x', NOW)).toBe(false);
    expect(verifyState('other'.repeat(8), s, NOW)).toBe(false);
    expect(verifyState(KEY, s, NOW + 11 * 60_000)).toBe(false);
  });

  it('runs the Spotify authorization-code flow with the client secret server-side', async () => {
    const fetch = vi.fn(async (_u: string, init: RequestInit) => {
      expect((init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from('cid:sec').toString('base64')}`);
      return new Response(JSON.stringify({ access_token: 'at', refresh_token: 'rt', expires_in: 3600, scope: 'user-read-recently-played' }), { status: 200 });
    });
    const { call, ctx, repo } = setup();
    ctx.deps.fetch = fetch as unknown as typeof globalThis.fetch;

    const start = await call('POST', '/server/api/auth/start');
    const url = new URL((start.body as { url: string }).url);
    expect(url.searchParams.get('redirect_uri')).toBe('https://cd.example.com/server/api/auth/callback');
    expect(url.searchParams.get('scope')).toBe('user-read-recently-played user-read-currently-playing');

    const cb = await call('GET', `/server/api/auth/callback?code=abc&state=${encodeURIComponent(url.searchParams.get('state')!)}`, undefined, { authorization: '' });
    expect(cb.status).toBe(302);
    expect(cb.headers!.Location).toBe('https://cd.example.com/app/#/settings?spotify=connected');
    expect(await repo.getTokens()).toMatchObject({ accessToken: 'at', refreshToken: 'rt' });
  });

  it('redirects back with an error for a forged state', async () => {
    const { call, repo } = setup();
    const cb = await call('GET', '/auth/callback?code=abc&state=forged.1.sig', undefined, { authorization: '' });
    expect(cb.headers!.Location).toMatch(/spotify_error=/);
    expect(await repo.getTokens()).toBeNull();
  });
});

describe('polling', () => {
  it('stores only new plays and advances the cursor', async () => {
    const { repo } = setup();
    await connect(repo);
    let batch = [play('2026-11-30T10:00:00Z'), play('2026-11-30T09:00:00Z')];
    const src = fakeSource({ getRecentlyPlayed: async () => batch });
    expect((await pollOnce(repo, src)).added).toBe(2);
    batch = [play('2026-11-30T11:00:00Z'), ...batch];
    expect((await pollOnce(repo, src)).added).toBe(1);
    const stats = await repo.getStats();
    expect(stats).toMatchObject({ lastPlayedAt: '2026-11-30T11:00:00Z', totalPlays: 3, lastPollOk: true, firstPlayMonth: '2026-11' });
  });

  it('flags a possible gap when a full page of 50 is entirely new', async () => {
    const { repo } = setup();
    await connect(repo);
    await repo.saveStats({ lastPlayedAt: '2026-11-01T00:00:00Z' });
    const plays = Array.from({ length: 50 }, (_, i) => play(new Date(Date.UTC(2026, 10, 20, 0, i)).toISOString()));
    const r = await pollOnce(repo, fakeSource({ getRecentlyPlayed: async () => plays }));
    expect(r.gap).toBe(true);
    expect((await repo.getStats()).gaps).toHaveLength(1);
  });

  it('skips quietly when Spotify is not connected, and records errors', async () => {
    const { repo } = setup();
    expect((await pollOnce(repo, fakeSource())).skipped).toBe('not_connected');
    await connect(repo);
    const r = await pollOnce(repo, fakeSource({ getRecentlyPlayed: async () => { throw new Error('boom'); } }));
    expect(r).toMatchObject({ ok: false, error: 'boom' });
    expect((await repo.getStats()).lastPollOk).toBe(false);
  });
});

describe('plays API', () => {
  it('pages newest-first across month partitions', async () => {
    const { call, repo } = setup();
    await repo.putPlays([
      play('2026-09-15T00:00:00Z'),
      play('2026-10-01T00:00:00Z'),
      play('2026-10-20T00:00:00Z'),
      play('2026-11-29T00:00:00Z'),
    ]);
    await repo.saveStats({ firstPlayMonth: '2026-09' });
    const first = (await call('GET', '/plays?limit=3')).body as { plays: Play[] };
    expect(first.plays.map((p) => p.playedAt.slice(0, 10))).toEqual(['2026-11-29', '2026-10-20', '2026-10-01']);
    const next = (await call('GET', `/plays?limit=3&before=${first.plays[2].playedAt}`)).body as { plays: Play[] };
    expect(next.plays.map((p) => p.playedAt.slice(0, 10))).toEqual(['2026-09-15']);
  });
});

describe('widget tag', () => {
  const np = (artistId: string): NowPlaying => ({ isPlaying: true, progressMs: 0, context: null, track: play('x', artistId, 't1').track });

  it('saves the primary artist of the current track once', async () => {
    const { call, repo, ctx } = setup();
    ctx.source = fakeSource({ getNowPlaying: async () => np('z9') });
    const r1 = await call('POST', '/server/api/tag');
    expect(r1.body).toMatchObject({ result: 'added', artist: { id: 'z9', name: 'Artist z9', status: 'to_explore' } });
    expect(await repo.getCrate('z9')).toMatchObject({ origin: 'widget', imageUrl: 'artist.jpg', discovery: { trackName: 'T t1' } });
    const r2 = await call('POST', '/server/api/tag');
    expect(r2.body).toMatchObject({ result: 'exists' });
    expect((await repo.listCrate()).length).toBe(1);
  });

  it('reports when nothing is playing', async () => {
    const { call } = setup();
    expect((await call('POST', '/tag')).body).toMatchObject({ result: 'nothing_playing' });
  });

  it('maps a Spotify session problem to a reconnect code', async () => {
    const { call, ctx } = setup();
    const { AuthRequiredError } = await import('../src/spotify/errors');
    ctx.source = fakeSource({ getNowPlaying: async () => { throw new AuthRequiredError(); } });
    const r = await call('POST', '/tag');
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ code: 'spotify_auth_required' });
  });
});

describe('crate sync', () => {
  const entry = (updatedAt: string, notes = ''): CrateEntry => ({
    artistId: 'a1', name: 'A', status: 'exploring', notes, origin: 'search', spotifyUrl: '',
    addedAt: '2026-01-01', updatedAt, statusChangedAt: updatedAt,
  });

  it('applies newer edits and ignores stale ones', async () => {
    const { call } = setup();
    expect((await call('PUT', '/crate/a1', entry('2026-02-01', 'new'))).body).toMatchObject({ applied: true });
    const stale = await call('PUT', '/crate/a1', entry('2026-01-15', 'old'));
    expect(stale.body).toMatchObject({ applied: false, entry: { notes: 'new' } });
    const all = (await call('GET', '/crate')).body as { crate: CrateEntry[] };
    expect(all.crate[0].notes).toBe('new');
  });

  it('validates bodies and cascades deletes to release progress', async () => {
    const { call, repo } = setup();
    expect((await call('PUT', '/crate/a1', { nope: 1 })).status).toBe(400);
    await call('PUT', '/crate/a1', entry('2026-02-01'));
    await call('PUT', '/releases/a1:r1', { key: 'a1:r1', artistId: 'a1', releaseId: 'r1', name: 'R', kind: 'album', releaseDate: '2020', explored: true, notes: '', updatedAt: '2026-02-01' });
    expect(await repo.listReleases('a1')).toHaveLength(1);
    await call('DELETE', '/crate/a1');
    expect(await repo.listCrate()).toHaveLength(0);
    expect(await repo.listReleases()).toHaveLength(0);
  });

  it('imports an app backup', async () => {
    const { call, repo } = setup();
    const r = await call('POST', '/import', { app: 'crate-digger', version: 1, exportedAt: '', crate: [entry('2026-03-01')], releases: [] });
    expect(r.body).toEqual({ artists: 1, releases: 0 });
    expect(await repo.getCrate('a1')).not.toBeNull();
    expect((await call('POST', '/import', { junk: true })).status).toBe(400);
  });
});

describe('misc', () => {
  it('passes the storage self-test on the in-memory store', async () => {
    const { call } = setup();
    const r = await call('GET', '/health/deep');
    expect(r.body).toMatchObject({ ok: true });
  });

  it('adds CORS headers only for allowed origins', async () => {
    const { call, ctx } = setup();
    ctx.env.ALLOWED_ORIGINS = 'http://127.0.0.1:5173';
    expect((await call('GET', '/health', undefined, { origin: 'http://127.0.0.1:5173' })).headers!['Access-Control-Allow-Origin']).toBe('http://127.0.0.1:5173');
    expect((await call('GET', '/health', undefined, { origin: 'https://evil.example' })).headers!['Access-Control-Allow-Origin']).toBeUndefined();
  });

  it('404s unknown routes', async () => {
    const { call } = setup();
    expect((await call('GET', '/nope')).status).toBe(404);
  });
});

describe('genre discovery API', () => {
  const discovery = (spotifyId?: string) =>
    ({
      mb: {
        artist: vi.fn(async () => ({ id: 'mb1', name: 'Jah Shaka', spotifyId })),
        artistBySpotifyId: vi.fn(async () => null),
        artistByName: vi.fn(async () => ({ id: 'mb1', name: 'Jah Shaka', country: 'GB', tags: [{ name: 'dub', count: 3 }, { name: 'british', count: 2 }] })),
      },
    }) as unknown as AppContext['discovery'];

  it('adds a discovered artist via its MusicBrainz Spotify link, noting how it was found', async () => {
    const { call, repo } = setup({ discovery: discovery('sp-shaka') });
    const r = await call('POST', '/discover/add', { name: 'Jah Shaka', mbid: 'mb1', via: 'via dub → essentials' });
    expect(r.status).toBe(200);
    const e = await repo.getCrate('sp-shaka');
    expect(e?.origin).toBe('genre');
    expect(e?.via).toBe('via dub → essentials');
  });

  it('falls back to an exact-name Spotify search, and says when nothing matches', async () => {
    const search = vi.fn(async () => [
      { id: 'wrong', name: 'Jah Shaka Tribute', spotifyUrl: '' },
      { id: 'sp-ok', name: 'Jah  shaka', spotifyUrl: '' },
    ]);
    const { call, repo } = setup({ discovery: discovery(undefined), source: fakeSource({ searchArtists: search }) });
    expect((await call('POST', '/discover/add', { name: 'Jah Shaka', mbid: 'mb1' })).status).toBe(200);
    expect(await repo.getCrate('sp-ok')).not.toBeNull();
    const miss = await call('POST', '/discover/add', { name: 'Nobody Known' });
    expect(miss.status).toBe(404);
    expect((miss.body as { error: string }).error).toContain('Nobody Known');
  });

  it("lists an artist's genres, keeping real genres and adding Spotify's", async () => {
    const { call, repo } = setup({ discovery: discovery() });
    await repo.putCrate({ artistId: 'sp1', name: 'Jah Shaka', spotifyUrl: '', genres: ['UK Dub'], status: 'to_explore', notes: '', origin: 'search', addedAt: '', updatedAt: '', statusChangedAt: '' });
    const r = await call('GET', '/discover/artist-genres?name=Jah%20Shaka&spotifyId=sp1');
    expect(r.body).toEqual({
      artist: { mbid: 'mb1', name: 'Jah Shaka', country: 'GB' },
      genres: [{ name: 'dub', score: 1, sources: ['musicbrainz'] }, { name: 'uk dub', score: 0, sources: ['spotify'] }],
    });
    expect((await call('GET', '/discover/genre')).status).toBe(400);
  });
});

describe('Crate Digger Lite (friends, by invite)', () => {
  const discovery = () =>
    ({
      mb: {
        artist: vi.fn(async () => ({ id: 'mb1', name: 'Jah Shaka', spotifyId: 'sp-shaka' })),
        artistBySpotifyId: vi.fn(async () => null),
        artistByName: vi.fn(async () => ({ id: 'mb1', name: 'Jah Shaka', country: 'GB', tags: [{ name: 'dub', count: 3 }] })),
        newReleaseGroups: vi.fn(async () => []),
        tagArtists: vi.fn(async () => []),
      },
    }) as unknown as AppContext['discovery'];
  const friend = { authorization: '' };

  it('derives a stable invite from APP_KEY and shows it only to the owner', async () => {
    const { call } = setup();
    const r = await call('GET', '/lite/invite');
    const code = (r.body as { code: string }).code;
    expect(code).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect(code).not.toContain(KEY.slice(0, 8));
    expect((await call('GET', '/lite/invite')).body).toEqual({ code });
    expect((await call('GET', '/lite/invite', undefined, friend)).status).toBe(401);
  });

  it('answers config publicly but gates discovery behind the invite', async () => {
    const { call } = setup({ discovery: discovery() });
    const code = ((await call('GET', '/lite/invite')).body as { code: string }).code;
    expect((await call('GET', '/lite/config', undefined, friend)).body).toEqual({ enabled: true, lastfm: false });
    expect((await call('GET', '/lite/artist-genres?name=Jah%20Shaka', undefined, friend)).status).toBe(403);
    expect((await call('GET', '/lite/artist-genres?name=Jah%20Shaka', undefined, { ...friend, 'x-invite-code': 'wrong-code-12345' })).status).toBe(403);
    const ok = await call('GET', '/lite/artist-genres?name=Jah%20Shaka&known=uk%20dub', undefined, { ...friend, 'x-invite-code': code });
    expect(ok.status).toBe(200);
    expect((ok.body as { genres: { name: string }[] }).genres.map((g) => g.name)).toEqual(['dub', 'uk dub']);
    expect((await call('GET', '/lite/spotify-id?mbid=mb1', undefined, { ...friend, 'x-invite-code': code })).body).toEqual({ spotifyId: 'sp-shaka' });
  });

  it('uses LITE_INVITE_CODE when set', async () => {
    const { call, ctx } = setup({ discovery: discovery() });
    ctx.env.LITE_INVITE_CODE = 'friends-only-2026';
    expect((await call('GET', '/lite/invite')).body).toEqual({ code: 'friends-only-2026' });
    expect((await call('GET', '/lite/spotify-id?mbid=mb1', undefined, { ...friend, 'x-invite-code': 'friends-only-2026' })).status).toBe(200);
  });

  it("builds Listen next from the friend's own data without storing it", async () => {
    const { call, kv } = setup({ discovery: discovery() });
    const code = ((await call('GET', '/lite/invite')).body as { code: string }).code;
    const crate: CrateEntry[] = [
      { artistId: 'f1', name: 'Friend Band', spotifyUrl: '', status: 'exploring', notes: '', origin: 'search', addedAt: '2026-11-01T00:00:00Z', updatedAt: '', statusChangedAt: '2026-11-02T00:00:00Z' },
    ];
    const r = await call(
      'POST',
      '/lite/listen-next',
      {
        plays: [play('2026-11-29T10:00:00Z', 'f1')],
        crate,
        releases: [],
        discographies: { f1: [{ id: 'alb1', name: 'First LP', kind: 'album', releaseDate: '2020-01-01', totalTracks: 9, spotifyUrl: '' }] },
        hidden: [],
      },
      { ...friend, 'x-invite-code': code },
    );
    expect(r.status).toBe(200);
    const model = r.body as { sections: { id: string; picks: { title?: string }[] }[] };
    expect(model.sections.find((s) => s.id === 'pickup')?.picks[0]?.title).toBe('First LP');
    // Nothing personal was written to the owner's store.
    expect(await new Repo(kv).getCrate('f1')).toBeNull();
    const stored = JSON.stringify([...kv.data].map(([pk, m]) => [pk, [...m]]));
    expect(stored).not.toContain('Friend Band');
    expect(stored).not.toContain('releases:f1');
    expect(stored).not.toContain('2026-11-29T10:00:00Z');
  });
});

describe('error messages', () => {
  it('describes plain-object errors instead of saying "Unexpected error"', async () => {
    const { describeError } = await import('./app');
    expect(describeError(new Error('boom'))).toBe('boom');
    expect(describeError({ message: 'Table not found', code: 'INVALID_ID' })).toBe('Table not found (INVALID_ID)');
    expect(describeError({ status: 'failure', data: { error_code: 'X' } })).toContain('error_code');
    expect(describeError(undefined)).toBe('Unexpected error');
  });
});
