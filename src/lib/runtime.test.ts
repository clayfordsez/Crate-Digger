import { CACHE_TTL_MS, loadArtistPage } from './runtime';
import type { MusicSource } from './source';
import { freshDb } from '../test/helpers';

function fakeSource(fail = false): MusicSource & { calls: number } {
  const s = {
    kind: 'demo' as const,
    calls: 0,
    getRecentlyPlayed: async () => [],
    getNowPlaying: async () => null,
    searchArtists: async () => [],
    getArtist: async (id: string) => {
      s.calls++;
      if (fail) throw new Error('boom');
      return { id, name: 'N', spotifyUrl: '' };
    },
    getArtistReleases: async () => [],
  };
  return s;
}

describe('loadArtistPage', () => {
  it('caches, serves fresh cache, and falls back to stale cache on errors', async () => {
    const db = freshDb();
    const src = fakeSource();
    const first = await loadArtistPage(src, 'a', { target: db, now: 0 });
    expect(first.fromCache).toBe(false);
    const second = await loadArtistPage(src, 'a', { target: db, now: 1000 });
    expect(second.fromCache).toBe(true);
    expect(src.calls).toBe(1);

    const failing = fakeSource(true);
    const stale = await loadArtistPage(failing, 'a', { target: db, now: CACHE_TTL_MS + 10 });
    expect(stale).toMatchObject({ fromCache: true, stale: true });
    expect(stale.error).toBeInstanceOf(Error);

    await expect(loadArtistPage(failing, 'unknown', { target: db })).rejects.toThrow('boom');
    await expect(loadArtistPage(null, 'unknown', { target: db })).rejects.toThrow(/Connect Spotify/);
  });
});
