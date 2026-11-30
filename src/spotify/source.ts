import type { MusicSource } from '../lib/source';
import type { ArtistInfo, NowPlaying, Play, Release } from '../lib/types';
import { SpotifyClient } from './client';
import {
  dedupeReleases,
  mapArtist,
  mapNowPlaying,
  mapPlayHistory,
  mapRelease,
  type SpArtist,
  type SpPaging,
  type SpPlayHistory,
  type SpSimpleAlbum,
} from './mapping';

/** Spotify caps /search at 10 results for Development Mode apps (since Feb 2026). */
export const SEARCH_LIMIT = 10;
/** Page size for artist albums; 10 works under every documented limit. */
export const ALBUM_PAGE = 10;
export const MAX_ALBUM_PAGES = 20;

/**
 * Only endpoints still available to Development Mode apps are used:
 *   GET /me/player/recently-played, /me/player/currently-playing,
 *   GET /search?type=artist, /artists/{id}, /artists/{id}/albums
 * Not used (removed/restricted): batch /artists?ids=, /albums?ids=, top-tracks,
 * related-artists, recommendations, browse/new-releases.
 */
export class SpotifySource implements MusicSource {
  readonly kind = 'spotify' as const;
  private readonly client: SpotifyClient;
  constructor(client: SpotifyClient) {
    this.client = client;
  }

  async getRecentlyPlayed(): Promise<Play[]> {
    const json = await this.client.get<SpPaging<SpPlayHistory>>('/me/player/recently-played?limit=50');
    return mapPlayHistory(json?.items ?? []);
  }

  async getNowPlaying(): Promise<NowPlaying | null> {
    const json = await this.client.get<Parameters<typeof mapNowPlaying>[0]>('/me/player/currently-playing');
    return mapNowPlaying(json);
  }

  async searchArtists(query: string): Promise<ArtistInfo[]> {
    const q = query.trim();
    if (!q) return [];
    const params = new URLSearchParams({ q, type: 'artist', limit: String(SEARCH_LIMIT) });
    const json = await this.client.get<{ artists?: SpPaging<SpArtist> }>(`/search?${params}`);
    return (json?.artists?.items ?? []).filter(Boolean).map(mapArtist);
  }

  async getArtist(id: string): Promise<ArtistInfo> {
    const json = await this.client.get<SpArtist>(`/artists/${encodeURIComponent(id)}`);
    if (!json) throw new Error('Artist not found');
    return mapArtist(json);
  }

  async getArtistReleases(id: string): Promise<Release[]> {
    const params = new URLSearchParams({
      include_groups: 'album,single,compilation',
      market: 'from_token',
      limit: String(ALBUM_PAGE),
    });
    let next: string | null = `/artists/${encodeURIComponent(id)}/albums?${params}`;
    const all: Release[] = [];
    for (let page = 0; next && page < MAX_ALBUM_PAGES; page++) {
      const json: SpPaging<SpSimpleAlbum> | null = await this.client.get<SpPaging<SpSimpleAlbum>>(next);
      all.push(...(json?.items ?? []).filter(Boolean).map(mapRelease));
      next = json?.next ?? null;
    }
    return dedupeReleases(all);
  }
}
