import { artistKey } from '../../src/lib/discover';
import { fetchJson, Gate, type SourceDeps } from './fetch';

const BASE = 'https://musicbrainz.org/ws/2';

export interface MbTag {
  name: string;
  count: number;
}

export interface MbArtist {
  id: string;
  name: string;
  country?: string;
  disambiguation?: string;
  score?: number;
  tags?: MbTag[];
}

interface MbRelation {
  type: string;
  url?: { resource: string };
  artist?: MbArtist;
}

export interface MbReleaseGroup {
  id: string;
  title: string;
  'first-release-date'?: string;
  'primary-type'?: string;
  'secondary-types'?: string[];
  tags?: MbTag[];
  'artist-credit'?: { name: string; joinphrase?: string; artist: { id: string; name: string } }[];
}

/** Release-group secondary types that aren't an artist's own new music. */
const SKIP_SECONDARY = new Set(['Compilation', 'DJ-mix', 'Mixtape/Street', 'Live', 'Remix', 'Soundtrack', 'Spokenword', 'Interview', 'Audiobook', 'Audio drama']);

export const spotifyIdFromUrl = (u: string) => /open\.spotify\.com\/artist\/([A-Za-z0-9]+)/.exec(u)?.[1];
export const discogsIdFromUrl = (u: string) => /discogs\.com\/artist\/(\d+)/.exec(u)?.[1];
export const bandcampFromUrl = (u: string) => (/^https?:\/\/[a-z0-9-]+\.bandcamp\.com\/?$/i.test(u) ? u : undefined);

/** Lucene-escape a phrase for MusicBrainz search. */
const phrase = (s: string) => `"${s.replace(/["\\]/g, ' ').trim()}"`;

export class MusicBrainz {
  private readonly deps: SourceDeps;
  private readonly gate: Gate;
  constructor(deps: SourceDeps, gate?: Gate) {
    this.deps = deps;
    this.gate = gate ?? new Gate(1100, deps);
  }

  private get<T>(path: string) {
    return this.gate.run(() => fetchJson<T>(this.deps, `${BASE}/${path}${path.includes('?') ? '&' : '?'}fmt=json`));
  }

  /** The MusicBrainz artist linked to a Spotify artist id, with tags. */
  async artistBySpotifyId(spotifyId: string): Promise<MbArtist | null> {
    const resource = encodeURIComponent(`https://open.spotify.com/artist/${spotifyId}`);
    let found: { relations?: MbRelation[] };
    try {
      found = await this.get<{ relations?: MbRelation[] }>(`url?resource=${resource}&inc=artist-rels`);
    } catch (e) {
      if ((e as { status?: number }).status === 404) return null;
      throw e;
    }
    const artist = found.relations?.find((r) => r.artist)?.artist;
    return artist ? this.artist(artist.id) : null;
  }

  async artist(mbid: string): Promise<MbArtist & { spotifyId?: string; discogsId?: string; bandcampUrl?: string }> {
    const a = await this.get<MbArtist & { relations?: MbRelation[] }>(`artist/${mbid}?inc=tags+url-rels`);
    const urls = (a.relations ?? []).map((r) => r.url?.resource ?? '');
    return {
      ...a,
      spotifyId: urls.map(spotifyIdFromUrl).find(Boolean),
      discogsId: urls.map(discogsIdFromUrl).find(Boolean),
      bandcampUrl: urls.map(bandcampFromUrl).find(Boolean),
    };
  }

  /** Best exact-name match (search results already carry tags). */
  async artistByName(name: string): Promise<MbArtist | null> {
    const r = await this.get<{ artists: MbArtist[] }>(`artist?query=${encodeURIComponent(`artist:${phrase(name)}`)}&limit=10`);
    const key = artistKey(name);
    const exact = r.artists.filter((a) => artistKey(a.name) === key);
    // Prefer the candidate people have tagged most: the obscure namesakes usually have none.
    exact.sort((a, b) => tagVotes(b) - tagVotes(a) || (b.score ?? 0) - (a.score ?? 0));
    return exact[0] ?? null;
  }

  /** Up to `max` artists tagged with `tag` (optionally from one country), with their tags. */
  async artistsByTag(tag: string, { country, max = 200 }: { country?: string; max?: number } = {}): Promise<MbArtist[]> {
    const q = `tag:${phrase(tag)}${country ? ` AND country:${country}` : ''}`;
    const out: MbArtist[] = [];
    for (let offset = 0; offset < max; offset += 100) {
      const r = await this.get<{ count: number; artists: MbArtist[] }>(
        `artist?query=${encodeURIComponent(q)}&limit=100&offset=${offset}`,
      );
      out.push(...r.artists);
      if (offset + 100 >= r.count) break;
    }
    return out;
  }

  /** Albums/EPs/singles tagged `tag` first released on or after `since` (YYYY-MM-DD). */
  async newReleaseGroups(tag: string, since: string): Promise<MbReleaseGroup[]> {
    const q = `tag:${phrase(tag)} AND firstreleasedate:[${since} TO *]`;
    const r = await this.get<{ 'release-groups': MbReleaseGroup[] }>(`release-group?query=${encodeURIComponent(q)}&limit=100`);
    return r['release-groups'].filter((g) => !(g['secondary-types'] ?? []).some((t) => SKIP_SECONDARY.has(t)));
  }
}

/**
 * MusicBrainz's tag search also matches longer tags ("tag:dub" finds "dub techno"). Keep an
 * item only if it carries the genre itself, at least as strongly as any longer variant of it.
 */
export function onGenre(tags: MbTag[] | undefined, genre: string) {
  const own = (tags ?? []).find((t) => t.name.toLowerCase() === genre)?.count;
  if (own === undefined) return false;
  const word = new RegExp(`(^|\\s)${genre.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`, 'i');
  return !(tags ?? []).some((t) => t.name.toLowerCase() !== genre && word.test(t.name) && t.count >= own);
}

export const tagVotes = (a: MbArtist) => (a.tags ?? []).reduce((n, t) => n + t.count, 0);
