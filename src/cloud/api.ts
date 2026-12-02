import type { ArtistGenres, GenrePage } from '../lib/discover';
import type { ListenNext, Pick } from '../lib/listen';
import type { Backup } from '../lib/backup';
import type { ArtistInfo, CrateEntry, NowPlaying, Play, Release, ReleaseProgress } from '../lib/types';
import { AuthRequiredError, NetworkError, RateLimitError, SpotifyError } from '../spotify/errors';

/** The app key was rejected — the user needs to re-enter it in Settings. */
export class BadKeyError extends SpotifyError {
  constructor() {
    super('The backend rejected your app key. Re-enter it in Settings.', 401);
    this.name = 'BadKeyError';
  }
}

export interface Gap {
  from: string;
  to: string;
  detectedAt: string;
}

export interface BackendStatus {
  spotifyConfigured: boolean;
  connected: boolean;
  connectedAt?: string;
  scopes?: string;
  redirectUri: string;
  stats: {
    lastPollAt?: string;
    lastPollOk?: boolean;
    lastPollError?: string;
    lastPlayedAt?: string;
    totalPlays?: number;
    gaps?: Gap[];
  };
}

export interface TagResult {
  result: 'added' | 'exists' | 'nothing_playing';
  message: string;
  artist?: { id: string; name: string; status: string };
}

const REQUEST_TIMEOUT_MS = 30_000;
/** Genre discovery talks to several outside sources and can take ~15 s on a first visit. */
const DISCOVERY_TIMEOUT_MS = 75_000;
/** First try is short: a cold Catalyst function often answers a retry faster than it finishes waking. */
const FIRST_TRY_TIMEOUT_MS = 12_000;
/** Requests that are safe to send twice. */
const RETRYABLE = (method: string, path: string) => method === 'GET' || path === '/sync';

/** Thin client for the Crate Digger backend (Catalyst function at /server/api). */
export class CloudApi {
  readonly base: string;
  private readonly key: string;
  private readonly fetchFn: typeof fetch;

  constructor(baseUrl: string, key: string, fetchFn: typeof fetch = (...a) => globalThis.fetch(...a)) {
    this.base = `${baseUrl.replace(/\/+$/, '')}/server/api`;
    this.key = key;
    this.fetchFn = fetchFn;
  }

  private async req<T>(method: string, path: string, body?: unknown, timeoutMs?: number): Promise<T> {
    if (timeoutMs) return this.attempt<T>(method, path, body, timeoutMs);
    if (!RETRYABLE(method, path)) return this.attempt<T>(method, path, body, REQUEST_TIMEOUT_MS);
    try {
      return await this.attempt<T>(method, path, body, FIRST_TRY_TIMEOUT_MS);
    } catch (e) {
      if (!(e instanceof NetworkError)) throw e;
      return this.attempt<T>(method, path, body, REQUEST_TIMEOUT_MS);
    }
  }

  private async attempt<T>(method: string, path: string, body: unknown, timeoutMs: number): Promise<T> {
    let res: Response;
    // Without a limit, a request that Catalyst never answers (e.g. a stuck cold start) leaves
    // the UI spinning forever. Give up after timeoutMs and surface a NetworkError.
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      res = await this.fetchFn(`${this.base}${path}`, {
        method,
        signal: ctrl.signal,
        headers: {
          'X-App-Key': this.key,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new NetworkError("Couldn't reach your Crate Digger server. Check your connection and try again.");
    } finally {
      clearTimeout(timer);
    }
    const json = (await res.json().catch(() => ({}))) as { error?: string; code?: string } & T;
    if (res.ok) return json;
    if (res.status === 401) throw new BadKeyError();
    if (json.code === 'spotify_auth_required') throw new AuthRequiredError(json.error);
    if (res.status === 429) throw new RateLimitError(Number(res.headers.get('Retry-After')) || 30);
    throw new SpotifyError(json.error || `Backend error ${res.status}`, res.status);
  }

  status = () => this.req<BackendStatus>('GET', '/status');
  /** Exercises every storage operation against the real Catalyst NoSQL table. */
  selfTest = async () => {
    try {
      return await this.req<{ ok: boolean; checks: Record<string, string> }>('GET', '/health/deep');
    } catch (e) {
      // A failing self-test responds 500 with the per-check details.
      if (e instanceof SpotifyError && e.status === 500) return { ok: false, checks: { error: e.message } };
      throw e;
    }
  };
  startAuth = () => this.req<{ url: string; redirectUri: string }>('POST', '/auth/start');
  disconnect = () => this.req<{ ok: boolean }>('POST', '/auth/disconnect');
  sync = () => this.req<{ added: number; gap?: boolean }>('POST', '/sync');
  plays = (opts: { before?: string; limit?: number } = {}) => {
    const p = new URLSearchParams();
    if (opts.before) p.set('before', opts.before);
    if (opts.limit) p.set('limit', String(opts.limit));
    return this.req<{ plays: Play[]; gaps: Gap[]; total: number }>('GET', `/plays?${p}`);
  };
  nowPlaying = async () => (await this.req<{ nowPlaying: NowPlaying | null }>('GET', '/now-playing')).nowPlaying;
  tag = () => this.req<TagResult>('POST', '/tag');
  crate = () => this.req<{ crate: CrateEntry[]; releases: ReleaseProgress[] }>('GET', '/crate');
  putCrate = (e: CrateEntry) =>
    this.req<{ applied: boolean; entry: CrateEntry }>('PUT', `/crate/${encodeURIComponent(e.artistId)}`, e);
  deleteCrate = (id: string) => this.req<{ ok: boolean }>('DELETE', `/crate/${encodeURIComponent(id)}`);
  putRelease = (r: ReleaseProgress) =>
    this.req<{ applied: boolean; release: ReleaseProgress }>('PUT', `/releases/${encodeURIComponent(r.key)}`, r);
  importBackup = (b: Backup) => this.req<{ artists: number; releases: number }>('POST', '/import', b);
  search = async (q: string) =>
    (await this.req<{ artists: ArtistInfo[] }>('GET', `/search?q=${encodeURIComponent(q)}`)).artists;
  artist = async (id: string) =>
    (await this.req<{ artist: ArtistInfo }>('GET', `/artists/${encodeURIComponent(id)}`)).artist;
  releases = async (id: string) =>
    (await this.req<{ releases: Release[] }>('GET', `/artists/${encodeURIComponent(id)}/releases`)).releases;

  // ---- genre discovery ----
  artistGenres = (name: string, spotifyId?: string) => {
    const p = new URLSearchParams({ name });
    if (spotifyId) p.set('spotifyId', spotifyId);
    return this.req<ArtistGenres>('GET', `/discover/artist-genres?${p}`, undefined, DISCOVERY_TIMEOUT_MS);
  };
  genrePage = (q: { name: string; country?: string; fromMbid?: string; fromName?: string; refresh?: boolean }) => {
    const p = new URLSearchParams({ name: q.name });
    if (q.country) p.set('country', q.country);
    if (q.fromMbid) p.set('fromMbid', q.fromMbid);
    if (q.fromName) p.set('fromName', q.fromName);
    if (q.refresh) p.set('refresh', '1');
    return this.req<GenrePage>('GET', `/discover/genre?${p}`, undefined, DISCOVERY_TIMEOUT_MS);
  };
  discoverAdd = (b: { name: string; mbid?: string; spotifyId?: string; via?: string }) =>
    this.req<{ result: 'added' | 'exists'; entry: CrateEntry }>('POST', '/discover/add', b);
  similarArtists = (name: string) =>
    this.req<{ configured: boolean; artists: Pick[] }>('GET', `/discover/similar?${new URLSearchParams({ name })}`, undefined, DISCOVERY_TIMEOUT_MS);

  // ---- listen next ----
  listenNext = (refresh = false) => this.req<ListenNext>('GET', `/listen-next${refresh ? '?refresh=1' : ''}`, undefined, DISCOVERY_TIMEOUT_MS);
  hidePick = (key: string) => this.req<{ ok: true }>('POST', '/listen-next/hide', { key });
  /** The invite code for the shareable Lite version. */
  liteInvite = () => this.req<{ code: string | null }>('GET', '/lite/invite');
}
