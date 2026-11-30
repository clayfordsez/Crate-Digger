import { classifyRelease, dedupeReleases, mapArtist, mapNowPlaying, mapPlayHistory, mapRelease, pickImage } from './mapping';

describe('classifyRelease', () => {
  it('splits Spotify "single" into singles and EPs by track count', () => {
    expect(classifyRelease('album', 'album', 10)).toBe('album');
    expect(classifyRelease('single', 'single', 1)).toBe('single');
    expect(classifyRelease('single', 'single', 3)).toBe('single');
    expect(classifyRelease('single', 'single', 4)).toBe('ep');
    expect(classifyRelease('compilation', 'compilation', 20)).toBe('compilation');
    expect(classifyRelease('album', 'appears_on', 12)).toBe('appears_on');
  });
});

describe('pickImage', () => {
  it('picks the smallest image at least the requested width', () => {
    const imgs = [
      { url: 'big', width: 640 },
      { url: 'small', width: 64 },
      { url: 'mid', width: 300 },
    ];
    expect(pickImage(imgs, 300)).toBe('mid');
    expect(pickImage(imgs, 1000)).toBe('big');
    expect(pickImage([], 300)).toBeUndefined();
  });
});

describe('mapPlayHistory', () => {
  it('maps plays and skips local files, episodes and null tracks', () => {
    const base = {
      name: 'Song',
      duration_ms: 1000,
      artists: [{ id: 'a', name: 'A' }],
      album: { id: 'al', name: 'Al', images: [{ url: 'img', width: 300 }] },
    };
    const plays = mapPlayHistory([
      { played_at: '2026-01-01T00:00:00Z', context: { type: 'album', uri: 'spotify:album:al' }, track: { ...base, id: 't1' } },
      { played_at: '2026-01-01T00:01:00Z', context: null, track: { ...base, id: null, is_local: true } },
      { played_at: '2026-01-01T00:02:00Z', context: null, track: { ...base, id: 'e1', type: 'episode' } },
    ]);
    expect(plays).toHaveLength(1);
    expect(plays[0]).toMatchObject({
      playedAt: '2026-01-01T00:00:00Z',
      context: { type: 'album' },
      track: { id: 't1', album: { imageUrl: 'img' }, artists: [{ id: 'a', name: 'A' }] },
    });
  });
});

describe('mapNowPlaying', () => {
  it('returns null when nothing is playing or the item is an ad/episode', () => {
    expect(mapNowPlaying(null)).toBeNull();
    expect(mapNowPlaying({ is_playing: true, item: null })).toBeNull();
  });
});

describe('mapArtist', () => {
  it('tolerates the fields Spotify removed for Development Mode apps', () => {
    const a = mapArtist({ id: 'x', name: 'X' });
    expect(a).toEqual({
      id: 'x',
      name: 'X',
      imageUrl: undefined,
      spotifyUrl: 'https://open.spotify.com/artist/x',
      genres: undefined,
      followers: undefined,
    });
  });
});

describe('dedupeReleases', () => {
  it('collapses regional duplicates and sorts newest first', () => {
    const r = (id: string, name: string, date: string, tracks = 10) =>
      mapRelease({ id, name, album_type: 'album', album_group: 'album', release_date: date, total_tracks: tracks });
    const out = dedupeReleases([r('1', 'Old', '2010-01-01'), r('2', 'New', '2020-01-01', 10), r('3', 'new ', '2020-03-01', 12)]);
    expect(out.map((x) => x.id)).toEqual(['3', '1']);
  });
});
