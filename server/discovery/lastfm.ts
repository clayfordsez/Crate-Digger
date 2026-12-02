import { Gate, SourceError, USER_AGENT, type SourceDeps } from './fetch';

const BASE = 'https://ws.audioscrobbler.com/2.0/';
/** Last.fm error codes: 6 = not found; 11/16/29 = temporarily unavailable / rate limited. */
const NOT_FOUND = 6;
const RETRYABLE = new Set([8, 11, 16, 29]);

export interface LfmTag {
  name: string;
  count: number;
}
export interface LfmArtist {
  name: string;
  mbid?: string;
  /** 0..1 similarity (artist.getSimilar). */
  match?: string;
  '@attr'?: { rank?: string };
}
export interface LfmItem {
  name: string;
  mbid?: string;
  playcount?: string;
  artist: { name: string; mbid?: string } | string;
}
export const lfmArtistName = (i: LfmItem) => (typeof i.artist === 'string' ? i.artist : i.artist.name);
export interface LfmUser {
  name: string;
  playcount: string;
  registered?: { unixtime?: string };
}

/** Last.fm's open data: listener-applied tags and "similar artists" from 20 years of scrobbles. */
export class LastFm {
  private readonly deps: SourceDeps;
  private readonly apiKey: string;
  private readonly gate: Gate;
  constructor(deps: SourceDeps, apiKey: string) {
    this.deps = deps;
    this.apiKey = apiKey;
    // Last.fm asks for no more than ~5 requests per second.
    this.gate = new Gate(220, deps);
  }

  /** Calls a method; resolves null when Last.fm doesn't know the artist/tag/user. */
  private async call<T>(method: string, params: Record<string, string>, retries = 2): Promise<T | null> {
    const url = `${BASE}?${new URLSearchParams({ method, ...params, api_key: this.apiKey, format: 'json' })}`;
    let lastErr: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (attempt > 0) await this.deps.sleep(1000 * attempt);
      let body: { error?: number; message?: string } & Record<string, unknown>;
      let status: number;
      try {
        const res = await this.gate.run(() => this.deps.fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } }));
        status = res.status;
        body = (await res.json()) as typeof body;
      } catch (e) {
        lastErr = e;
        continue;
      }
      if (body.error === NOT_FOUND) return null;
      if (!body.error && status < 400) return body as T;
      // Never echo the request URL: it carries the API key.
      lastErr = new SourceError(`Last.fm error ${body.error ?? status}: ${body.message ?? 'unknown'}`, status);
      if (!(body.error && RETRYABLE.has(body.error)) && status < 500) break;
    }
    throw lastErr instanceof Error ? lastErr : new SourceError('Last.fm request failed');
  }

  private static artistParams(a: { name: string; mbid?: string }) {
    return { artist: a.name, autocorrect: '1' };
  }

  async artistTags(a: { name: string; mbid?: string }): Promise<LfmTag[]> {
    const r = await this.call<{ toptags?: { tag?: LfmTag[] } }>('artist.gettoptags', LastFm.artistParams(a));
    return (r?.toptags?.tag ?? []).map((t) => ({ name: t.name, count: Number(t.count) || 0 }));
  }

  async similar(a: { name: string; mbid?: string }, limit = 40): Promise<LfmArtist[]> {
    const r = await this.call<{ similarartists?: { artist?: LfmArtist[] } }>('artist.getsimilar', {
      ...LastFm.artistParams(a),
      limit: String(limit),
    });
    return r?.similarartists?.artist ?? [];
  }

  /** Artists most strongly tagged with `tag`, strongest first. */
  async tagTopArtists(tag: string, limit = 100): Promise<LfmArtist[]> {
    const r = await this.call<{ topartists?: { artist?: LfmArtist[] } }>('tag.gettopartists', { tag, limit: String(limit) });
    return r?.topartists?.artist ?? [];
  }

  async artistTopAlbums(a: { name: string }, limit = 10): Promise<LfmItem[]> {
    const r = await this.call<{ topalbums?: { album?: LfmItem[] } }>('artist.gettopalbums', { ...LastFm.artistParams(a), limit: String(limit) });
    return r?.topalbums?.album ?? [];
  }

  async artistTopTracks(a: { name: string }, limit = 5): Promise<LfmItem[]> {
    const r = await this.call<{ toptracks?: { track?: LfmItem[] } }>('artist.gettoptracks', { ...LastFm.artistParams(a), limit: String(limit) });
    return r?.toptracks?.track ?? [];
  }

  async tagTopAlbums(tag: string, limit = 20): Promise<LfmItem[]> {
    const r = await this.call<{ albums?: { album?: LfmItem[] } }>('tag.gettopalbums', { tag, limit: String(limit) });
    return r?.albums?.album ?? [];
  }

  async tagTopTracks(tag: string, limit = 20): Promise<LfmItem[]> {
    const r = await this.call<{ tracks?: { track?: LfmItem[] } }>('tag.gettoptracks', { tag, limit: String(limit) });
    return r?.tracks?.track ?? [];
  }

  async user(name: string): Promise<LfmUser | null> {
    const r = await this.call<{ user?: LfmUser }>('user.getinfo', { user: name });
    return r?.user ?? null;
  }
}
