import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { parseBackup } from '../src/lib/backup';
import { spotifyArtistUrl } from '../src/lib/crate';
import type { MusicSource } from '../src/lib/source';
import type { CrateEntry, Discovery, ReleaseProgress } from '../src/lib/types';
import { STATUSES } from '../src/lib/types';
import { AuthRequiredError, RateLimitError, SpotifyError } from '../src/spotify/errors';
import type { Kv } from './kv';
import { pollOnce } from './poll';
import { Repo } from './repo';
import { artistGenres, genrePage, makeSources, type Sources } from './discovery/genre';
import { buildListenNext, getListenNext, hidePick, similarArtists, withoutHidden, type ListenCtx } from './listen-next';
import { inviteCode, inviteOk, liteRepo, loadPayload } from './lite';
import { authorizeUrl, exchangeCode, spotifySource, type Deps, type SpotifyConfig } from './spotify';
import { artistKey } from '../src/lib/discover';

export interface ApiRequest {
  method: string;
  /** Path relative to the function, e.g. "/crate/abc" (a "/server/api" prefix is stripped). */
  path: string;
  query: URLSearchParams;
  headers: Record<string, string | undefined>;
  body?: unknown;
}

export interface ApiResponse {
  status: number;
  headers?: Record<string, string>;
  body?: unknown;
}

export interface Env {
  APP_KEY?: string;
  SPOTIFY_CLIENT_ID?: string;
  SPOTIFY_CLIENT_SECRET?: string;
  /** Public origin of the Catalyst project, e.g. https://crate-digger-123.development.catalystserverless.com */
  PUBLIC_URL?: string;
  /** Extra origins allowed to call the API cross-origin (local dev), comma-separated. */
  ALLOWED_ORIGINS?: string;
  /** Discogs personal access token (optional): adds collectors' data to genre pages. */
  DISCOGS_TOKEN?: string;
  /** Last.fm API key (optional): tags and similar artists for genre pages. */
  LASTFM_API_KEY?: string;
  /** Your Last.fm username (optional): for play counts. */
  LASTFM_USER?: string;
  /** Invite code for Crate Digger Lite (optional; otherwise derived from APP_KEY). */
  LITE_INVITE_CODE?: string;
}

export interface AppContext {
  kv: Kv;
  env: Env;
  deps: Deps;
  /** Override for tests. */
  source?: MusicSource | null;
  /** Override for tests: the open music sources behind genre discovery. */
  discovery?: Sources;
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}): ApiResponse => ({
  status,
  body,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
});
const redirect = (to: string): ApiResponse => ({ status: 302, headers: { Location: to, 'Cache-Control': 'no-store' } });

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function sign(key: string, payload: string) {
  return createHmac('sha256', key).update(payload).digest('base64url');
}

export function makeState(key: string, now: number) {
  const payload = `${now + 10 * 60_000}.${randomBytes(12).toString('base64url')}`;
  return `${payload}.${sign(key, payload)}`;
}

export function verifyState(key: string, state: string, now: number) {
  const i = state.lastIndexOf('.');
  if (i < 0) return false;
  const payload = state.slice(0, i);
  const exp = Number(payload.split('.')[0]);
  return safeEqual(sign(key, payload), state.slice(i + 1)) && exp > now;
}

function publicUrl(req: ApiRequest, env: Env) {
  if (env.PUBLIC_URL) return env.PUBLIC_URL.replace(/\/+$/, '');
  const host = req.headers['x-forwarded-host'] ?? req.headers.host;
  const proto = req.headers['x-forwarded-proto'] ?? 'https';
  return `${proto}://${host}`;
}

export const redirectUri = (req: ApiRequest, env: Env) => `${publicUrl(req, env)}/server/api/auth/callback`;
const appUrl = (req: ApiRequest, env: Env) => `${publicUrl(req, env)}/app/`;

function spotifyConfig(req: ApiRequest, env: Env): SpotifyConfig | null {
  if (!env.SPOTIFY_CLIENT_ID || !env.SPOTIFY_CLIENT_SECRET) return null;
  return { clientId: env.SPOTIFY_CLIENT_ID, clientSecret: env.SPOTIFY_CLIENT_SECRET, redirectUri: redirectUri(req, env) };
}

function cors(req: ApiRequest, env: Env): Record<string, string> {
  const origin = req.headers.origin;
  const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (origin && allowed.includes(origin)) {
    return {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Headers': 'X-App-Key, X-Invite-Code, Authorization, Content-Type',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      Vary: 'Origin',
    };
  }
  return {};
}

function requireAuth(req: ApiRequest, env: Env) {
  if (!env.APP_KEY || env.APP_KEY.length < 16) {
    throw new HttpError(500, 'Server misconfigured: APP_KEY is missing or shorter than 16 characters.');
  }
  // Clients send X-App-Key: Catalyst's gateway treats the Authorization header as its own
  // (Zoho) credentials. Bearer is still accepted for direct/local calls.
  const h = req.headers.authorization ?? '';
  const token = req.headers['x-app-key'] || (h.startsWith('Bearer ') ? h.slice(7) : '');
  if (!token || !safeEqual(token, env.APP_KEY)) throw new HttpError(401, 'Missing or wrong app key.');
}

function isCrateEntry(v: unknown): v is CrateEntry {
  const e = v as CrateEntry;
  return (
    !!e && typeof e.artistId === 'string' && typeof e.name === 'string' &&
    STATUSES.includes(e.status) && typeof e.updatedAt === 'string'
  );
}

function isRelease(v: unknown): v is ReleaseProgress {
  const r = v as ReleaseProgress;
  return !!r && typeof r.key === 'string' && typeof r.artistId === 'string' && typeof r.updatedAt === 'string';
}

/**
 * Save an artist server-side with the same duplicate rules as the app: if the artist is
 * already present (any status) the stored entry is returned untouched.
 */
export async function addArtist(
  repo: Repo,
  source: MusicSource | null,
  artist: { id: string; name: string },
  origin: CrateEntry['origin'],
  discovery: Discovery | undefined,
  now: Date,
  via?: string,
): Promise<{ result: 'added' | 'exists'; entry: CrateEntry }> {
  const existing = await repo.getCrate(artist.id);
  if (existing) return { result: 'exists', entry: existing };
  let info: { imageUrl?: string; spotifyUrl?: string; genres?: string[]; name?: string } = {};
  try {
    info = (await source?.getArtist(artist.id)) ?? {};
  } catch {
    /* image is optional */
  }
  const ts = now.toISOString();
  const entry: CrateEntry = {
    artistId: artist.id,
    name: info.name ?? artist.name,
    imageUrl: info.imageUrl ?? discovery?.albumImageUrl,
    spotifyUrl: info.spotifyUrl ?? spotifyArtistUrl(artist.id),
    genres: info.genres?.length ? info.genres : undefined,
    status: 'to_explore',
    notes: '',
    origin,
    discovery,
    ...(via ? { via } : {}),
    addedAt: ts,
    updatedAt: ts,
    statusChangedAt: ts,
  };
  await repo.putCrate(entry);
  return { result: 'added', entry };
}

/** Route a request. Never throws: errors become JSON responses. */
export async function handle(req: ApiRequest, ctx: AppContext): Promise<ApiResponse> {
  const corsHeaders = cors(req, ctx.env);
  try {
    const res = await route(req, ctx);
    return { ...res, headers: { ...corsHeaders, ...res.headers } };
  } catch (e) {
    const status =
      e instanceof HttpError ? e.status
      : e instanceof AuthRequiredError ? 409 // Spotify needs reconnecting; the app key itself was fine
      : e instanceof RateLimitError ? 429
      : e instanceof SpotifyError ? (e.status === 404 || e.status === 403 ? e.status : 502)
      : 500;
    const extra: Record<string, string> = e instanceof RateLimitError ? { 'Retry-After': String(e.retryAfterSec) } : {};
    const code = e instanceof AuthRequiredError ? 'spotify_auth_required' : e instanceof RateLimitError ? 'rate_limited' : undefined;
    if (status >= 500) console.error('[crate-digger]', e);
    return json(status, { error: describeError(e), code }, { ...corsHeaders, ...extra });
  }
}

/** A readable message for anything thrown, including the Catalyst SDK's plain-object errors. */
export function describeError(e: unknown): string {
  if (e instanceof Error) return e.message || e.name;
  if (typeof e === 'string') return e;
  if (e && typeof e === 'object') {
    const o = e as { message?: unknown; code?: unknown; status?: unknown };
    if (typeof o.message === 'string' && o.message) return `${o.message}${o.code ? ` (${String(o.code)})` : ''}`;
    try {
      const s = JSON.stringify(e);
      if (s && s !== '{}') return `Unexpected error: ${s.slice(0, 300)}`;
    } catch {
      /* fall through */
    }
  }
  return 'Unexpected error';
}

async function route(req: ApiRequest, ctx: AppContext): Promise<ApiResponse> {
  const { env, deps } = ctx;
  const method = req.method.toUpperCase();
  const path = req.path.replace(/^\/server\/[^/]+/, '').replace(/\/+$/, '') || '/';
  const repo = new Repo(ctx.kv);
  const cfg = spotifyConfig(req, env);
  const source = ctx.source !== undefined ? ctx.source : cfg ? spotifySource(cfg, repo, deps) : null;
  const now = new Date(deps.now());
  const seg = path.split('/').filter(Boolean).map(decodeURIComponent);
  const discoverySources = () =>
    ctx.discovery ??
    makeSources(
      { fetch: (u, i) => deps.fetch(u, i), sleep: deps.sleep, now: deps.now },
      { discogsToken: env.DISCOGS_TOKEN, lastfmKey: env.LASTFM_API_KEY },
    );

  if (method === 'OPTIONS') return { status: 204 };

  // ---------- public ----------
  if (method === 'GET' && path === '/health') {
    return json(200, { ok: true, service: 'crate-digger', configured: !!env.APP_KEY && !!cfg });
  }

  if (method === 'GET' && path === '/auth/callback') {
    const fail = (msg: string) => redirect(`${appUrl(req, env)}#/settings?spotify_error=${encodeURIComponent(msg)}`);
    if (!cfg || !env.APP_KEY) return fail('Server is missing Spotify or app-key configuration.');
    const state = req.query.get('state') ?? '';
    if (!verifyState(env.APP_KEY, state, deps.now())) return fail('Sign-in link expired or was tampered with. Try again.');
    const error = req.query.get('error');
    if (error) return fail(error === 'access_denied' ? 'Spotify access was declined.' : `Spotify error: ${error}`);
    const code = req.query.get('code');
    if (!code) return fail('Spotify did not return an authorization code.');
    try {
      await exchangeCode(cfg, code, repo, deps);
    } catch (e) {
      return fail(e instanceof Error ? e.message : 'Token exchange failed.');
    }
    // Grab history straight away so the app isn't empty on first open.
    await pollOnce(repo, source, now).catch(() => undefined);
    return redirect(`${appUrl(req, env)}#/settings?spotify=connected`);
  }

  // ---------- Lite: friends' copies, by invite (their data comes with each request) ----------
  if (seg[0] === 'lite' && seg[1] !== 'invite') {
    const expected = inviteCode(env);
    if (method === 'GET' && seg[1] === 'config') return json(200, { enabled: !!expected, lastfm: !!env.LASTFM_API_KEY });
    if (!inviteOk(req.headers['x-invite-code'], expected)) {
      throw new HttpError(403, 'This invite isn’t valid. Ask whoever shared Crate Digger with you for a new link.');
    }
    const lrepo = liteRepo(ctx.kv);
    const src = discoverySources();
    const q = (k: string) => req.query.get(k)?.trim() || undefined;
    if (method === 'GET' && seg[1] === 'artist-genres') {
      const name = q('name');
      if (!name) throw new HttpError(400, 'name is required');
      const known = q('known')?.split('|').slice(0, 20);
      return json(200, await artistGenres(src, lrepo, { spotifyId: q('spotifyId'), name, knownGenres: known }, deps.now()));
    }
    if (method === 'GET' && seg[1] === 'genre') {
      const genre = q('name');
      if (!genre) throw new HttpError(400, 'name is required');
      const page = await genrePage(
        src,
        lrepo,
        { genre, country: q('country'), fromMbid: q('fromMbid'), fromName: q('fromName'), refresh: q('refresh') === '1' },
        deps.now(),
      );
      return json(200, page);
    }
    if (method === 'GET' && seg[1] === 'similar') {
      const name = q('name');
      if (!name) throw new HttpError(400, 'name is required');
      if (!src.lastfm) return json(200, { configured: false, artists: [] });
      return json(200, { configured: true, artists: await similarArtists({ src, repo: lrepo, spotify: null, now: deps.now() }, name) });
    }
    if (method === 'GET' && seg[1] === 'spotify-id') {
      const mbid = q('mbid');
      if (!mbid) throw new HttpError(400, 'mbid is required');
      return json(200, { spotifyId: (await src.mb.artist(mbid).catch(() => null))?.spotifyId ?? null });
    }
    if (method === 'POST' && seg[1] === 'listen-next') {
      const { spotify, hidden } = await loadPayload(lrepo, req.body);
      const model = await buildListenNext({ src, repo: lrepo, spotify, now: deps.now() }, 22_000);
      return json(200, withoutHidden(model, hidden));
    }
    throw new HttpError(404, 'Not found');
  }

  // ---------- everything else needs the app key ----------
  requireAuth(req, env);

  if (method === 'GET' && path === '/lite/invite') {
    return json(200, { code: inviteCode(env) });
  }

  if (method === 'GET' && path === '/status') {
    const tokens = await repo.getTokens();
    const stats = await repo.getStats();
    return json(200, {
      spotifyConfigured: !!cfg,
      connected: !!tokens,
      connectedAt: tokens?.connectedAt,
      scopes: tokens?.scope,
      redirectUri: redirectUri(req, env),
      stats,
    });
  }

  if (method === 'GET' && path === '/health/deep') {
    const checks: Record<string, string> = {};
    // The same two rows every time: the second run onwards exercises update-in-place, and
    // nothing piles up. Deletes are tested only on a missing key (Catalyst meters deletes).
    const key = 'selftest';
    const stamp = String(deps.now());
    const step = async (name: string, fn: () => Promise<unknown>) => {
      try {
        const r = await fn();
        checks[name] = r === false ? 'FAILED' : 'ok';
      } catch (e) {
        const msg = describeError(e);
        checks[name] = /FREE_USAGE_LIMIT_REACHED/.test(msg) ? `skipped: ${msg}` : `ERROR: ${msg}`;
      }
    };
    await step('put', () => ctx.kv.put('selftest', `${key}-a`, JSON.stringify({ v: 1, stamp })));
    await step('put-overwrite', () => ctx.kv.put('selftest', `${key}-a`, JSON.stringify({ v: 2, stamp })));
    await step('put-second', () => ctx.kv.put('selftest', `${key}-b`, JSON.stringify({ v: 3, stamp })));
    await step('get', async () => (await ctx.kv.get('selftest', `${key}-a`)) === JSON.stringify({ v: 2, stamp }));
    await step('get-missing', async () => (await ctx.kv.get('selftest', `${key}-zzz`)) === null);
    await step('query-prefix', async () => (await ctx.kv.query('selftest', { prefix: `${key}-` })).length >= 2);
    await step('query-desc-limit', async () => {
      const r = await ctx.kv.query('selftest', { prefix: `${key}-`, desc: true, limit: 1 });
      return r.length === 1 && r[0].sk >= `${key}-b`;
    });
    await step('query-before', async () => {
      const r = await ctx.kv.query('selftest', { before: `${key}-b`, desc: true, limit: 1 });
      return r[0]?.sk === `${key}-a`;
    });
    await step('delete-missing', () => ctx.kv.delete('selftest', `${key}-never-existed`));
    const ok = Object.values(checks).every((v) => v === 'ok' || v.startsWith('skipped'));
    return json(ok ? 200 : 500, { ok, checks });
  }

  if (method === 'POST' && path === '/auth/start') {
    if (!cfg) throw new HttpError(500, 'Server is missing SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET.');
    return json(200, { url: authorizeUrl(cfg, makeState(env.APP_KEY!, deps.now())), redirectUri: cfg.redirectUri });
  }

  if (method === 'POST' && path === '/auth/disconnect') {
    await repo.clearTokens();
    return json(200, { ok: true });
  }

  if (method === 'POST' && path === '/sync') {
    const r = await pollOnce(repo, source, now);
    if (r.skipped) throw new AuthRequiredError('Spotify is not connected. Open Settings → Connect Spotify.');
    if (!r.ok) throw new SpotifyError(r.error ?? 'Sync failed', 502);
    return json(200, r);
  }

  if (method === 'GET' && path === '/plays') {
    const limit = Math.min(Math.max(Number(req.query.get('limit')) || 100, 1), 500);
    const before = req.query.get('before') ?? undefined;
    const stats = await repo.getStats();
    const plays = await repo.listPlays(limit, before, stats.firstPlayMonth);
    return json(200, { plays, gaps: stats.gaps ?? [], total: stats.totalPlays ?? 0 });
  }

  if (method === 'GET' && path === '/now-playing') {
    if (!source) throw new HttpError(500, 'Spotify is not configured on the server.');
    return json(200, { nowPlaying: await source.getNowPlaying() });
  }

  // One-tap tag from the widget: save the primary artist of whatever is playing now.
  if (method === 'POST' && path === '/tag') {
    if (!source) throw new HttpError(500, 'Spotify is not configured on the server.');
    const np = await source.getNowPlaying();
    if (!np) return json(200, { result: 'nothing_playing', message: 'Nothing is playing on Spotify.' });
    const artist = np.track.artists[0];
    if (!artist) return json(200, { result: 'nothing_playing', message: 'This track has no artist to save.' });
    const { result, entry } = await addArtist(
      repo,
      source,
      artist,
      'widget',
      {
        trackId: np.track.id,
        trackName: np.track.name,
        albumId: np.track.album.id,
        albumName: np.track.album.name,
        albumImageUrl: np.track.album.imageUrl,
        playedAt: now.toISOString(),
      },
      now,
    );
    return json(200, {
      result,
      artist: { id: entry.artistId, name: entry.name, status: entry.status },
      track: { name: np.track.name, album: np.track.album.name },
      message: result === 'added' ? `Saved ${entry.name}` : `${entry.name} is already in your crate`,
    });
  }

  // ---------- crate ----------
  if (method === 'GET' && path === '/crate') {
    const [crate, releases] = await Promise.all([repo.listCrate(), repo.listReleases()]);
    return json(200, { crate, releases });
  }

  if (method === 'POST' && path === '/crate/add') {
    const b = req.body as { artist?: { id?: string; name?: string }; origin?: CrateEntry['origin']; discovery?: Discovery };
    if (!b?.artist?.id || !b.artist.name) throw new HttpError(400, 'artist.id and artist.name are required');
    const r = await addArtist(repo, source, { id: b.artist.id, name: b.artist.name }, b.origin ?? 'search', b.discovery, now);
    return json(200, r);
  }

  if (seg[0] === 'crate' && seg.length === 2) {
    if (method === 'PUT') {
      if (!isCrateEntry(req.body) || req.body.artistId !== seg[1]) throw new HttpError(400, 'Invalid crate entry');
      const cur = await repo.getCrate(seg[1]);
      // Newest edit wins, so a stale offline change can't clobber a newer one.
      if (cur && cur.updatedAt > req.body.updatedAt) return json(200, { applied: false, entry: cur });
      await repo.putCrate(req.body);
      return json(200, { applied: true, entry: req.body });
    }
    if (method === 'DELETE') {
      await repo.deleteCrate(seg[1]);
      return json(200, { ok: true });
    }
  }

  if (seg[0] === 'releases' && seg.length === 2 && method === 'PUT') {
    if (!isRelease(req.body) || req.body.key !== seg[1]) throw new HttpError(400, 'Invalid release progress');
    const cur = await repo.getRelease(seg[1]);
    if (cur && cur.updatedAt > req.body.updatedAt) return json(200, { applied: false, release: cur });
    await repo.putRelease(req.body);
    return json(200, { applied: true, release: req.body });
  }

  if (method === 'POST' && path === '/import') {
    let backup;
    try {
      backup = parseBackup(req.body);
    } catch (e) {
      throw new HttpError(400, e instanceof Error ? e.message : 'Invalid backup');
    }
    let artists = 0;
    let releases = 0;
    for (const e of backup.crate) {
      const cur = await repo.getCrate(e.artistId);
      if (!cur || e.updatedAt > cur.updatedAt) {
        await repo.putCrate(e);
        artists++;
      }
    }
    for (const r of backup.releases) {
      const cur = await repo.getRelease(r.key);
      if (!cur || r.updatedAt > cur.updatedAt) {
        await repo.putRelease(r);
        releases++;
      }
    }
    return json(200, { artists, releases });
  }

  // ---------- listen next ----------
  const listenCtx = (): ListenCtx => ({ src: discoverySources(), repo, spotify: source, now: deps.now() });
  if (method === 'GET' && path === '/listen-next') {
    return json(200, await getListenNext(listenCtx(), { refresh: req.query.get('refresh') === '1' }));
  }
  if (method === 'POST' && path === '/listen-next/hide') {
    const key = (req.body as { key?: string })?.key;
    if (!key || typeof key !== 'string') throw new HttpError(400, 'key is required');
    await hidePick(repo, key.slice(0, 300));
    return json(200, { ok: true });
  }

  // ---------- genre discovery ----------
  if (method === 'GET' && seg[0] === 'discover') {
    const src = discoverySources();
    if (seg[1] === 'similar') {
      const name = req.query.get('name')?.trim();
      if (!name) throw new HttpError(400, 'name is required');
      if (!src.lastfm) return json(200, { configured: false, artists: [] });
      return json(200, { configured: true, artists: await similarArtists(listenCtx(), name) });
    }
    if (seg[1] === 'lastfm-user') {
      // Is Last.fm set up, and is it receiving your plays? (No key material is returned.)
      if (!src.lastfm) return json(200, { configured: false });
      if (!env.LASTFM_USER) return json(200, { configured: true, user: null });
      const u = await src.lastfm.user(env.LASTFM_USER).catch((e: Error) => ({ error: e.message }));
      if (!u || 'error' in u) return json(200, { configured: true, user: env.LASTFM_USER, found: false, error: u?.error });
      return json(200, {
        configured: true,
        user: u.name,
        found: true,
        playcount: Number(u.playcount) || 0,
        registered: u.registered?.unixtime ? new Date(Number(u.registered.unixtime) * 1000).toISOString() : undefined,
      });
    }
    if (seg[1] === 'artist-genres') {
      const name = req.query.get('name')?.trim();
      if (!name) throw new HttpError(400, 'name is required');
      const spotifyId = req.query.get('spotifyId') || undefined;
      const known = spotifyId ? (await repo.getCrate(spotifyId))?.genres : undefined;
      return json(200, await artistGenres(src, repo, { spotifyId, name, knownGenres: known }, deps.now()));
    }
    if (seg[1] === 'genre') {
      const genre = req.query.get('name')?.trim();
      if (!genre) throw new HttpError(400, 'name is required');
      const page = await genrePage(
        src,
        repo,
        {
          genre,
          country: req.query.get('country') || undefined,
          fromMbid: req.query.get('fromMbid') || undefined,
          fromName: req.query.get('fromName') || undefined,
          refresh: req.query.get('refresh') === '1',
        },
        deps.now(),
      );
      return json(200, page);
    }
  }

  if (method === 'POST' && path === '/discover/add') {
    if (!source) throw new HttpError(500, 'Spotify is not configured on the server.');
    const b = req.body as { name?: string; mbid?: string; spotifyId?: string; via?: string };
    const name = b?.name?.trim();
    if (!name) throw new HttpError(400, 'name is required');
    let spotifyId = b.spotifyId;
    if (!spotifyId && b.mbid) {
      const src = ctx.discovery ?? makeSources({ fetch: (u, i) => deps.fetch(u, i), sleep: deps.sleep, now: deps.now }, {});
      spotifyId = (await src.mb.artist(b.mbid).catch(() => null))?.spotifyId;
    }
    if (!spotifyId) {
      const hits = await source.searchArtists(name);
      spotifyId = hits.find((a) => artistKey(a.name) === artistKey(name))?.id;
    }
    if (!spotifyId) throw new HttpError(404, `Couldn't find ${name} on Spotify.`);
    const r = await addArtist(repo, source, { id: spotifyId, name }, 'genre', undefined, now, b.via?.slice(0, 200));
    return json(200, r);
  }

  // ---------- Spotify catalogue proxies ----------
  if (method === 'GET' && path === '/search') {
    if (!source) throw new HttpError(500, 'Spotify is not configured on the server.');
    return json(200, { artists: await source.searchArtists(req.query.get('q') ?? '') });
  }
  if (method === 'GET' && seg[0] === 'artists' && seg.length === 2) {
    if (!source) throw new HttpError(500, 'Spotify is not configured on the server.');
    return json(200, { artist: await source.getArtist(seg[1]) });
  }
  if (method === 'GET' && seg[0] === 'artists' && seg[2] === 'releases' && seg.length === 3) {
    if (!source) throw new HttpError(500, 'Spotify is not configured on the server.');
    return json(200, { releases: await source.getArtistReleases(seg[1]) });
  }

  throw new HttpError(404, `No route for ${method} ${path}`);
}
