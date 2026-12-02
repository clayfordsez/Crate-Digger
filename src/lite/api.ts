/**
 * Discovery for Crate Digger Lite. Genre pages, similar artists and Listen next come from the
 * owner's server (which holds the Last.fm/Discogs keys), unlocked by the invite code. Everything
 * personal (crate, plays, hidden picks) stays in this browser and is sent only with the
 * Listen next request that needs it; the server keeps none of it.
 */
import { addToCrate } from '../lib/crate';
import { db, type CrateDB } from '../lib/db';
import { artistKey, type ArtistGenres, type GenrePage } from '../lib/discover';
import type { ListenNext, Pick } from '../lib/listen';
import { getInvite, safeGet, safeSet, storageKey } from '../lib/settings';
import type { MusicSource } from '../lib/source';
import type { CrateEntry, Play, Release } from '../lib/types';
import { NetworkError, RateLimitError, SpotifyError } from '../spotify/errors';

const TIMEOUT_MS = 75_000;
const LISTEN_TTL_MS = 2 * 60 * 60 * 1000;
const K_LISTEN = storageKey('listenNextServer');
const K_HIDDEN = storageKey('hiddenPicks');

/** The invite was rejected: the friend needs a fresh share link. */
export class BadInviteError extends SpotifyError {
  constructor(message: string) {
    super(message, 403);
    this.name = 'BadInviteError';
  }
}

export function liteServer() {
  return ((import.meta.env.VITE_BACKEND_URL as string | undefined) || window.location.origin).replace(/\/+$/, '');
}

/** Whether the owner's server has Lite switched on (no invite needed to ask). */
export async function liteConfig(fetchFn: typeof fetch = fetch): Promise<{ enabled: boolean; lastfm: boolean }> {
  try {
    const res = await fetchFn(`${liteServer()}/server/api/lite/config`);
    if (!res.ok) return { enabled: false, lastfm: false };
    return (await res.json()) as { enabled: boolean; lastfm: boolean };
  } catch {
    throw new NetworkError("Couldn't reach the Crate Digger server.");
  }
}

function hiddenSet(): Set<string> {
  try {
    return new Set(JSON.parse(safeGet(K_HIDDEN) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

/** Plays, trimmed to what Listen next reads, to keep the request small. */
function slimPlay(p: Play): Play {
  const t = p.track;
  return {
    playedAt: p.playedAt,
    context: p.context ? { type: p.context.type, uri: p.context.uri } : null,
    track: {
      id: t.id,
      name: t.name,
      durationMs: t.durationMs,
      artists: t.artists.map((a) => ({ id: a.id, name: a.name })),
      album: { id: t.album.id, name: t.album.name, imageUrl: t.album.imageUrl },
    },
  };
}

export class LiteApi {
  constructor(
    private readonly source: MusicSource,
    private readonly target: CrateDB = db,
    private readonly fetchFn: typeof fetch = (...a) => globalThis.fetch(...a),
  ) {}

  private async req<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    let res: Response;
    try {
      res = await this.fetchFn(`${liteServer()}/server/api/lite${path}`, {
        method,
        signal: ctrl.signal,
        headers: { 'X-Invite-Code': getInvite(), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new NetworkError("Couldn't reach the Crate Digger server. Check your connection and try again.");
    } finally {
      clearTimeout(timer);
    }
    const json = (await res.json().catch(() => ({}))) as { error?: string } & T;
    if (res.ok) return json;
    if (res.status === 403) throw new BadInviteError(json.error || 'This invite isn’t valid.');
    if (res.status === 429) throw new RateLimitError(Number(res.headers.get('Retry-After')) || 30);
    throw new SpotifyError(json.error || `Server error ${res.status}`, res.status);
  }

  artistGenres = async (name: string, spotifyId?: string) => {
    const p = new URLSearchParams({ name });
    if (spotifyId) {
      p.set('spotifyId', spotifyId);
      const e = await this.target.crate.get(spotifyId);
      const known = e?.genres ?? (await this.target.artistCache.get(spotifyId))?.artist.genres;
      if (known?.length) p.set('known', known.slice(0, 20).join('|'));
    }
    return this.req<ArtistGenres>('GET', `/artist-genres?${p}`);
  };

  genrePage = (q: { name: string; country?: string; fromMbid?: string; fromName?: string; refresh?: boolean }) => {
    const p = new URLSearchParams({ name: q.name });
    if (q.country) p.set('country', q.country);
    if (q.fromMbid) p.set('fromMbid', q.fromMbid);
    if (q.fromName) p.set('fromName', q.fromName);
    if (q.refresh) p.set('refresh', '1');
    return this.req<GenrePage>('GET', `/genre?${p}`);
  };

  similarArtists = (name: string) => this.req<{ configured: boolean; artists: Pick[] }>('GET', `/similar?${new URLSearchParams({ name })}`);

  /** Finds the artist on Spotify (with the friend's own sign-in) and saves them locally. */
  discoverAdd = async (b: { name: string; mbid?: string; spotifyId?: string; via?: string }): Promise<{ result: 'added' | 'exists'; entry: CrateEntry }> => {
    let id = b.spotifyId;
    if (!id && b.mbid) {
      id = (await this.req<{ spotifyId: string | null }>('GET', `/spotify-id?${new URLSearchParams({ mbid: b.mbid })}`).catch(() => null))?.spotifyId ?? undefined;
    }
    if (!id) {
      const hits = await this.source.searchArtists(b.name);
      id = hits.find((a) => artistKey(a.name) === artistKey(b.name))?.id;
    }
    if (!id) throw new SpotifyError(`Couldn't find ${b.name} on Spotify.`, 404);
    const artist = await this.source.getArtist(id).catch(() => ({ id: id!, name: b.name }));
    return addToCrate(this.target, { artist, origin: 'genre', via: b.via?.slice(0, 200) });
  };

  listenNext = async (refresh = false): Promise<ListenNext> => {
    const hidden = hiddenSet();
    if (!refresh) {
      try {
        const saved = JSON.parse(safeGet(K_LISTEN) ?? 'null') as ListenNext | null;
        const newest = (await this.target.plays.orderBy('playedAt').last())?.playedAt;
        const behind = !!newest && (!saved?.playsThrough || newest > saved.playsThrough) && Date.now() - Date.parse(saved?.builtAt ?? '') > 5 * 60_000;
        if (saved && !saved.partial && !behind && Date.now() - Date.parse(saved.builtAt) < LISTEN_TTL_MS) return withoutHidden(saved, hidden);
      } catch {
        /* rebuild */
      }
    }
    const since = new Date(Date.now() - 120 * 86_400_000).toISOString();
    const plays = (await this.target.plays.where('playedAt').above(since).reverse().limit(3000).toArray()).map(slimPlay);
    const crate = await this.target.crate.toArray();
    const releases = await this.target.releases.toArray();
    const pickupFrom = [
      ...crate.filter((e) => e.status === 'exploring').sort((a, b) => b.statusChangedAt.localeCompare(a.statusChangedAt)),
      ...crate.filter((e) => e.status === 'to_explore').sort((a, b) => b.addedAt.localeCompare(a.addedAt)),
    ].slice(0, 12);
    const discographies: Record<string, Release[]> = {};
    await Promise.all(
      pickupFrom.map(async (e) => {
        const cached = await this.target.artistCache.get(e.artistId);
        try {
          discographies[e.artistId] =
            cached && Date.now() - Date.parse(cached.fetchedAt) < 7 * 86_400_000 ? cached.releases : await this.source.getArtistReleases(e.artistId);
        } catch {
          if (cached) discographies[e.artistId] = cached.releases;
        }
      }),
    );
    const model = await this.req<ListenNext>('POST', '/listen-next', { plays, crate, releases, discographies, hidden: [...hidden] });
    safeSet(K_LISTEN, JSON.stringify(model));
    return model;
  };

  hidePick = async (key: string) => {
    const h = hiddenSet();
    h.add(key);
    safeSet(K_HIDDEN, JSON.stringify([...h].slice(-2000)));
    return { ok: true as const };
  };
}

function withoutHidden(m: ListenNext, hidden: Set<string>): ListenNext {
  if (!hidden.size) return m;
  return { ...m, sections: m.sections.map((s) => ({ ...s, picks: s.picks.filter((p) => !hidden.has(p.key)) })) };
}
