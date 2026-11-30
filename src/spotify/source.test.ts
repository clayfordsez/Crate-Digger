import { SpotifyClient } from './client';
import { SEARCH_LIMIT, SpotifySource } from './source';
import { jsonResponse } from '../test/helpers';

function source(handler: (url: string) => Response) {
  const urls: string[] = [];
  const client = new SpotifyClient({
    fetch: (async (url: string) => {
      urls.push(url);
      return handler(url);
    }) as unknown as typeof fetch,
    getToken: async () => 't',
    sleep: async () => {},
  });
  return { src: new SpotifySource(client), urls };
}

const album = (id: string, type = 'album', tracks = 10, date = '2020-01-01') => ({
  id, name: `Album ${id}`, album_type: type, album_group: type, total_tracks: tracks, release_date: date, images: [],
});

describe('SpotifySource', () => {
  it('pages through artist albums following `next`', async () => {
    const { src, urls } = source((url) =>
      url.includes('page2')
        ? jsonResponse({ items: [album('b', 'single', 5, '2019-01-01')], next: null })
        : jsonResponse({ items: [album('a')], next: 'https://api.spotify.com/v1/artists/x/albums?page2' }),
    );
    const releases = await src.getArtistReleases('x');
    expect(releases.map((r) => [r.id, r.kind])).toEqual([
      ['a', 'album'],
      ['b', 'ep'],
    ]);
    expect(urls[0]).toContain('include_groups=album%2Csingle%2Ccompilation');
    expect(urls[0]).toContain('market=from_token');
    expect(urls).toHaveLength(2);
  });

  it('searches artists within the Development Mode limit', async () => {
    const { src, urls } = source(() => jsonResponse({ artists: { items: [{ id: 'z', name: 'Z', images: [] }], next: null } }));
    const r = await src.searchArtists('  hollow coast ');
    expect(r[0]).toMatchObject({ id: 'z', name: 'Z' });
    const u = new URL(urls[0]);
    expect(u.searchParams.get('limit')).toBe(String(SEARCH_LIMIT));
    expect(SEARCH_LIMIT).toBeLessThanOrEqual(10);
    expect(u.searchParams.get('q')).toBe('hollow coast');
    expect(await src.searchArtists('   ')).toEqual([]);
  });

  it('only calls read endpoints for history', async () => {
    const { src, urls } = source((url) =>
      url.includes('currently-playing') ? new Response(null, { status: 204 }) : jsonResponse({ items: [] }),
    );
    expect(await src.getRecentlyPlayed()).toEqual([]);
    expect(await src.getNowPlaying()).toBeNull();
    expect(urls).toEqual([
      'https://api.spotify.com/v1/me/player/recently-played?limit=50',
      'https://api.spotify.com/v1/me/player/currently-playing',
    ]);
  });
});
