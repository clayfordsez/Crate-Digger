import { MemoryKv } from '../kv';
import { Repo } from '../repo';
import { Bandcamp, parseTags } from './bandcamp';
import type { SourceDeps } from './fetch';
import { artistGenres, asGenre, mergeKindred, rankEssentials, spread, type Sources } from './genre';
import { LastFm } from './lastfm';

const deps = (handler: (url: string) => { status?: number; body: unknown }): SourceDeps => ({
  fetch: async (url) => {
    const { status = 200, body } = handler(url);
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  },
  sleep: async () => {},
  now: () => 0,
});

describe('Last.fm client', () => {
  it('reads tags and similar artists, and treats "not found" as empty', async () => {
    const lf = new LastFm(
      deps((u) => {
        if (u.includes('gettoptags')) return { body: { toptags: { tag: [{ name: 'Post-Punk', count: 100 }, { name: 'seen live', count: 12 }] } } };
        if (u.includes('getsimilar')) return { body: { error: 6, message: 'The artist you supplied could not be found' } };
        return { body: {} };
      }),
      'KEY',
    );
    expect(await lf.artistTags({ name: 'My First Time' })).toEqual([
      { name: 'Post-Punk', count: 100 },
      { name: 'seen live', count: 12 },
    ]);
    expect(await lf.similar({ name: 'Nobody' })).toEqual([]);
  });

  it('never puts the API key in its error messages', async () => {
    const lf = new LastFm(deps(() => ({ status: 403, body: { error: 10, message: 'Invalid API key' } })), 'SECRET123');
    const err = (await lf.artistTags({ name: 'x' }).catch((e: Error) => e)) as Error;
    expect(err.message).toContain('Invalid API key');
    expect(err.message).not.toContain('SECRET123');
  });
});

describe('Bandcamp tags', () => {
  it('parses tags from a release page', () => {
    const html = '<a class="tag" href="https://bandcamp.com/discover/post-punk?from=tralbum">post-punk</a>' +
      '<a class="tag" href="x">Rock &amp; Roll</a><a class="tag" href="y">London</a><a class="tag" href="z">post-punk</a>';
    expect(parseTags(html)).toEqual(['post-punk', 'rock & roll', 'london']);
  });

  it('follows the newest release when the home page has no tags', async () => {
    const bc = new Bandcamp(
      deps((u) => {
        if (u.endsWith('/music')) return { body: '<a href="/album/tough">Tough</a>' };
        if (u.endsWith('/album/tough')) return { body: '<a class="tag" href="t">indie rock</a>' };
        return { status: 404, body: '' };
      }),
    );
    expect(await bc.tags('https://my1sttime.bandcamp.com/')).toEqual(['indie rock']);
    expect(await bc.tags('https://evil.example.com/')).toEqual([]);
  });
});

describe('genre helpers', () => {
  it('maps free-text tags to known genre names', () => {
    expect(asGenre('Hip-Hop')).toBe('hip hop');
    expect(asGenre('Post-Punk')).toBe('post-punk');
    expect(asGenre('seen live')).toBeNull();
    expect(asGenre('london')).toBeNull();
  });

  it('merges similar artists, Last.fm first, without the starting artist', () => {
    const out = mergeKindred(
      [{ name: 'Fat Dog' }, { name: 'My First Time' }, { name: 'Shame', mbid: 's1' }],
      [{ artist_mbid: 's1', name: 'shame', score: 1 }, { artist_mbid: 'p', name: 'Panic Shack', score: 1 }],
      { fromName: 'My First Time' },
    );
    expect(out.map((a) => [a.name, a.sources])).toEqual([
      ['Fat Dog', ['lastfm']],
      ['Shame', ['lastfm', 'listenbrainz']],
      ['Panic Shack', ['listenbrainz']],
    ]);
  });

  it('boosts tagged artists that Last.fm also ranks, and adds its own top artists', () => {
    const mb = [
      { id: 'a', name: 'A', tags: [{ name: 'dub', count: 2 }] },
      { id: 'b', name: 'B', tags: [{ name: 'dub', count: 2 }] },
    ];
    const fans = new Map([['a', 1000], ['b', 1000]]);
    const ranked = rankEssentials('dub', mb, fans, [], [{ name: 'B' }, { name: 'King Tubby' }]);
    expect(ranked.map((a) => a.name)).toEqual(['B', 'A', 'King Tubby']);
    expect(ranked[2].reason).toBe('#2 for dub on Last.fm');
    // Country pages can't use Last.fm-only artists (no country data), only the boost.
    expect(rankEssentials('dub', mb, fans, [], [], [{ name: 'King Tubby' }]).map((a) => a.name)).toEqual(['A', 'B']);
  });
});

describe('artistGenres', () => {
  const NOW = Date.parse('2026-12-02T12:00:00Z');
  it('combines MusicBrainz and Last.fm, and falls back to Bandcamp for brand-new bands', async () => {
    const mbArtist = { id: 'mft', name: 'My First Time', disambiguation: 'GB | rock', tags: [] };
    const src = {
      mb: {
        artistBySpotifyId: async () => ({ ...mbArtist, bandcampUrl: 'https://my1sttime.bandcamp.com/' }),
        artistByName: async () => null,
        artist: async () => mbArtist,
      },
      lastfm: { artistTags: async () => [{ name: 'post-punk', count: 100 }, { name: 'seen live', count: 50 }, { name: 'indie', count: 5 }] },
      bandcamp: { tags: async () => ['indie rock', 'post-punk', 'london'] },
    } as unknown as Sources;
    const r = await artistGenres(src, new Repo(new MemoryKv()), { spotifyId: 'sp', name: 'My First Time' }, NOW);
    expect(r.artist?.mbid).toBe('mft');
    expect(r.genres).toEqual([
      { name: 'post-punk', score: 1.48, sources: ['lastfm', 'bandcamp'] },
      { name: 'indie rock', score: 0.5, sources: ['bandcamp'] },
    ]);
  });
});

describe('spread', () => {
  it('keeps at most two picks per artist', () => {
    const p = (artist: string, title: string) => ({ key: title, kind: 'track' as const, artist, title, reason: '', genres: [] });
    const out = spread([p('Arctic Monkeys', '1'), p('arctic monkeys', '2'), p('Arctic Monkeys', '3'), p('The Strokes', '4')]);
    expect(out.map((x) => x.title)).toEqual(['1', '2', '4']);
  });
});
