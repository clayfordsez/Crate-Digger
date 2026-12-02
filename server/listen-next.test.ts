import { pickKey } from '../src/lib/listen';
import type { MusicSource } from '../src/lib/source';
import type { CrateEntry, Play, Release } from '../src/lib/types';
import type { Sources } from './discovery/genre';
import { MemoryKv } from './kv';
import { albumKey, buildListenNext, getListenNext, hidePick, nextAlbum, type ListenCtx } from './listen-next';
import { Repo } from './repo';

const NOW = Date.parse('2026-12-02T12:00:00Z');
const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString();

const entry = (name: string, status: CrateEntry['status'], extra: Partial<CrateEntry> = {}): CrateEntry => ({
  artistId: `sp-${name}`,
  name,
  spotifyUrl: '',
  status,
  notes: '',
  origin: 'search',
  addedAt: ago(3),
  updatedAt: ago(1),
  statusChangedAt: ago(1),
  ...extra,
});
const rel = (id: string, name: string, kind: Release['kind'] = 'album', date = '2000-01-01', tracks = 10): Release => ({
  id,
  name,
  kind,
  releaseDate: date,
  totalTracks: tracks,
  spotifyUrl: `https://open.spotify.com/album/${id}`,
});
let n = 0;
const play = (artist: string, album: string, track: string, daysAgo = 1): Play => ({
  playedAt: new Date(NOW - daysAgo * 86_400_000 - n++ * 1000).toISOString(),
  track: { id: track, name: track, durationMs: 1, artists: [{ id: `sp-${artist}`, name: artist }], album: { id: album, name: album } },
  context: null,
});

describe('albumKey', () => {
  it('ignores edition noise', () => {
    expect(albumKey('Dub Symphony (2014 Remaster)')).toBe('dub symphony');
    expect(albumKey('Commandments of Dub - Deluxe Edition')).toBe('commandments of dub');
    expect(albumKey('Brand New')).toBe('brand new');
  });
});

describe('nextAlbum', () => {
  const releases = [rel('a1', 'First', 'album', '1990'), rel('a2', 'Classic', 'album', '1995'), rel('e1', 'Early EP', 'ep', '1988'), rel('s1', 'Single', 'single')];

  it("picks their most-played album you haven't heard", () => {
    const p = nextAlbum(entry('X', 'exploring'), releases, ['Classic (Deluxe Edition)', 'First'], new Set(), undefined, ['dub'], NOW)!;
    expect(p.title).toBe('Classic');
    expect(p.spotifyUrl).toBe('https://open.spotify.com/album/a2');
    expect(p.reason).toContain("heard 0 of 3 albums & EPs");
  });

  it('skips albums marked heard or mostly played, and falls back to the earliest album', () => {
    const played = { name: 'X', id: 'sp-X', plays: 5, albums: new Map([['a1', { name: 'First', tracks: new Set(['1', '2', '3', '4']) }]]) };
    const p = nextAlbum(entry('X', 'to_explore'), releases, [], new Set(['a2']), played, [], NOW)!;
    expect(p.title).toBe('Early EP'); // albums before EPs, but both albums are heard
    expect(p.reason).toContain('Saved 3 days ago');
    expect(nextAlbum(entry('X', 'exploring'), releases, [], new Set(['a1', 'a2', 'e1']), undefined, [], NOW)).toBeNull();
  });
});

describe('buildListenNext', () => {
  const setup = async () => {
    const repo = new Repo(new MemoryKv());
    await repo.putCrate(entry('Cheshire Cat', 'exploring', { genres: ['reggae'] }));
    await repo.putCrate(entry('Jah Shaka', 'explored'));
    await repo.putPlays([
      play('Cheshire Cat', 'alb-blam', 't1'),
      play('Cheshire Cat', 'alb-blam', 't2'),
      play('Cheshire Cat', 'alb-blam', 't3'),
      play('My First Time', 'alb-tough', 't4'),
      play('My First Time', 'alb-tough', 't5'),
      play('Old Favourite', 'alb-old', 't6', 60), // not recent
    ]);
    const similar: Record<string, { name: string; match: string }[]> = {
      'Cheshire Cat': [{ name: 'Mad Professor', match: '0.9' }, { name: 'Jah Shaka', match: '0.8' }],
      'Jah Shaka': [{ name: 'Mad Professor', match: '0.7' }, { name: 'Iration Steppas', match: '0.6' }],
      'My First Time': [{ name: 'Fat Dog', match: '1' }, { name: 'Old Favourite', match: '0.5' }],
    };
    const tags: Record<string, { name: string; count: number }[]> = {
      'Cheshire Cat': [{ name: 'dub', count: 100 }, { name: 'reggae', count: 80 }],
      'Jah Shaka': [{ name: 'dub', count: 100 }],
      'My First Time': [{ name: 'garage rock', count: 100 }, { name: 'seen live', count: 90 }],
    };
    const src = {
      mb: { newReleaseGroups: async () => [{ id: 'r', title: 'New Dub', 'first-release-date': '2026-11-01', 'primary-type': 'Album', tags: [{ name: 'dub', count: 1 }], 'artist-credit': [{ name: 'Vibronics', artist: { id: 'v', name: 'Vibronics' } }] }] },
      lastfm: {
        artistTags: async ({ name }: { name: string }) => tags[name] ?? [],
        similar: async ({ name }: { name: string }) => similar[name] ?? [],
        artistTopAlbums: async ({ name }: { name: string }) =>
          name === 'Cheshire Cat' ? [{ name: 'alb-blam', artist: name }, { name: 'Ring the Alarm', artist: name }] : [{ name: `${name} LP`, artist: name }],
      },
    } as unknown as Sources;
    const spotify = {
      getArtistReleases: async (id: string) => (id === 'sp-Cheshire Cat' ? [rel('c1', 'Ring the Alarm'), rel('c2', 'Other')] : []),
    } as unknown as MusicSource;
    const ctx: ListenCtx = { src, repo, spotify, now: NOW };
    return { ctx, repo };
  };

  it('builds all four sections from plays, crate and Last.fm', async () => {
    const { ctx } = await setup();
    const m = await buildListenNext(ctx, 10_000);
    const sec = Object.fromEntries(m.sections.map((s) => [s.id, s.picks]));
    expect(m.genres.map((g) => g.name)).toEqual(['dub', 'reggae', 'garage rock']); // reggae also counts from the crate
    expect(sec.pickup.map((p) => p.title)).toEqual(['Ring the Alarm']);
    // Keep going with a recent artist, then similar artists. Known artists are kept, and labelled.
    expect(sec.playing[0]).toMatchObject({ kind: 'album', artist: 'Cheshire Cat', title: 'Ring the Alarm' });
    const playingNames = sec.playing.filter((p) => p.kind === 'artist').map((p) => p.artist);
    expect(playingNames).toEqual(['Mad Professor', 'Jah Shaka', 'Fat Dog', 'Old Favourite']); // weighted by plays
    expect(sec.playing.find((p) => p.artist === 'Jah Shaka')?.reason).toContain('already in your crate');
    expect(sec.playing.find((p) => p.artist === 'Old Favourite')?.reason).toContain("you've played them before");
    // From your digs: never artists already in the crate; shared neighbours first.
    expect(sec.digs.map((p) => p.artist)).toEqual(['Mad Professor', 'Iration Steppas']);
    expect(sec.digs[0].reason).toBe('Like Cheshire Cat and Jah Shaka in your crate');
    expect(sec.digs[0].startWith).toBe('Mad Professor LP');
    expect(sec.fresh.map((p) => p.title)).toEqual(['New Dub']);
    expect(m.partial).toBeUndefined();
  });

  it('serves the saved picks without what you hid', async () => {
    const { ctx, repo } = await setup();
    const first = await getListenNext(ctx);
    expect(first.sections.find((s) => s.id === 'digs')!.picks.some((p) => p.artist === 'Mad Professor')).toBe(true);
    await hidePick(repo, pickKey('artist', 'Mad Professor'));
    const again = await getListenNext({ ...ctx, src: {} as Sources }); // served from the saved model: no lookups
    expect(again.sections.flatMap((s) => s.picks).some((p) => p.artist === 'Mad Professor')).toBe(false);
  });

  it('rebuilds once new plays come in, not before', async () => {
    const { ctx, repo } = await setup();
    const first = await getListenNext(ctx);
    expect(first.playsThrough).toBeTruthy();
    await repo.saveStats({ lastPlayedAt: first.playsThrough });
    const later = { ...ctx, now: NOW + 30 * 60_000 };
    // Nothing new played: the saved picks are served as they are.
    expect((await getListenNext(later)).builtAt).toBe(first.builtAt);
    // A new play arrives: the next visit rebuilds from it.
    const fresh = play('Brand New Band', 'Debut', 'nb1', 0);
    fresh.playedAt = new Date(NOW + 20 * 60_000).toISOString();
    await repo.putPlays([fresh]);
    await repo.saveStats({ lastPlayedAt: fresh.playedAt });
    const rebuilt = await getListenNext(later);
    expect(rebuilt.builtAt).not.toBe(first.builtAt);
    expect(rebuilt.playsThrough).toBe(fresh.playedAt);
  });

  it('says what is missing without Last.fm', async () => {
    const { ctx } = await setup();
    const m = await buildListenNext({ ...ctx, src: { ...ctx.src, lastfm: null } }, 10_000);
    expect(m.notes?.[0]).toContain('Last.fm');
    expect(m.sections.find((s) => s.id === 'pickup')!.picks.length).toBe(1);
  });
});
