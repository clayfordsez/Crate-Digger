import { MemoryKv } from '../kv';
import { Repo } from '../repo';
import { splitTitle, styleName, type DiscogsResult } from './discogs';
import { Gate } from './fetch';
import { genrePage, mergeReleases, rankEssentials, tagStrength, topCountries, type Sources } from './genre';
import { onGenre, spotifyIdFromUrl, type MbArtist } from './musicbrainz';
import { bareTitle, listValues, stripNoise, trimSummary } from './wikipedia';

const artist = (name: string, tags: [string, number][], extra: Partial<MbArtist> = {}): MbArtist => ({
  id: `mb-${name}`,
  name,
  tags: tags.map(([n, count]) => ({ name: n, count })),
  ...extra,
});

describe('wikipedia parsing', () => {
  it('reads hlist, bullet and plain lists, dropping citations', () => {
    const raw = stripNoise(
      '{{hlist|[[Indie rock]]|[[alternative rock]]<ref>{{cite web|publisher=[[The New York Times]]}}</ref>|[[noise pop]]}}',
    );
    expect(listValues(raw)).toEqual(['indie rock', 'alternative rock', 'noise pop']);
    expect(listValues('* Dubtronica\n* [[dub techno]]\n* [[Psydub|psydub]]')).toEqual(['dubtronica', 'dub techno', 'psydub']);
    expect(listValues(null)).toEqual([]);
  });

  it('compares article titles to genre names without qualifiers', () => {
    expect(bareTitle('Dub music')).toBe('dub');
    expect(bareTitle('Bassline (music genre)')).toBe('bassline');
    expect(bareTitle('Shoegaze')).toBe('shoegaze');
  });

  it('trims long summaries at a sentence', () => {
    const s = 'One sentence here that is long enough. '.repeat(20);
    expect(trimSummary(s).endsWith('.')).toBe(true);
    expect(trimSummary(s).length).toBeLessThanOrEqual(480);
  });
});

describe('musicbrainz helpers', () => {
  it('keeps releases tagged with the genre itself, not only a longer variant', () => {
    expect(onGenre([{ name: 'dub', count: 1 }], 'dub')).toBe(true);
    expect(onGenre([{ name: 'dub techno', count: 2 }], 'dub')).toBe(false);
    expect(onGenre([{ name: 'dub techno', count: 2 }, { name: 'dub', count: 1 }], 'dub')).toBe(false);
    expect(onGenre([{ name: 'dub', count: 2 }, { name: 'dub techno', count: 1 }], 'dub')).toBe(true);
    expect(onGenre([{ name: 'dubstep', count: 5 }, { name: 'dub', count: 1 }], 'dub')).toBe(true); // different word
  });

  it('extracts Spotify ids from links', () => {
    expect(spotifyIdFromUrl('https://open.spotify.com/artist/3UdoO8DiElu02b95ig57cC')).toBe('3UdoO8DiElu02b95ig57cC');
    expect(spotifyIdFromUrl('https://www.discogs.com/artist/1')).toBeUndefined();
  });
});

describe('discogs helpers', () => {
  it('splits "Artist - Title" and maps genre names to styles', () => {
    expect(splitTitle('Jah Shaka (2) - Commandments Of Dub')).toEqual({ artist: 'Jah Shaka', title: 'Commandments Of Dub' });
    expect(splitTitle('Untitled')).toEqual({ artist: '', title: 'Untitled' });
    expect(styleName('uk garage')).toBe('UK Garage');
    expect(styleName('roots reggae')).toBe('Roots Reggae');
  });
});

describe('essentials ranking', () => {
  it('prefers artists who belong to the genre over popular dabblers', () => {
    const core = artist('Jah Shaka', [['dub', 3], ['roots reggae', 2]], { country: 'GB' });
    const dabbler = artist('Fink', [['dub', 1], ['folk', 1], ['indie', 1], ['electronic', 1], ['soul', 1]]);
    const minor = artist('Big Band', [['jazz', 9], ['dub', 1]]);
    const listeners = new Map([[core.id, 6000], [dabbler.id, 95000], [minor.id, 50000]]);
    expect(tagStrength(minor, 'dub')).toBeLessThan(tagStrength(core, 'dub'));
    const ranked = rankEssentials('dub', [dabbler, minor, core], listeners, []);
    expect(ranked[0].name).toBe('Jah Shaka');
    expect(ranked[0].reason).toContain('Tagged dub by 3 people');
    expect(ranked.map((a) => a.name)).toContain('Fink');
  });

  it('merges collectors from Discogs into the same artist', () => {
    const core = artist('Jah Shaka', [['dub', 3]]);
    const dc: DiscogsResult[] = [
      { id: 1, type: 'release', title: 'Jah Shaka - Commandments Of Dub', community: { have: 900 } },
      { id: 2, type: 'release', title: 'Jah Shaka (2) - Dub Symphony', community: { have: 100 } },
      { id: 3, type: 'release', title: 'Iration Steppas - Turbo Charged', community: { have: 300 } },
      { id: 4, type: 'release', title: 'Various - Dub Comp', community: { have: 5000 } },
    ];
    const ranked = rankEssentials('dub', [core], new Map(), dc);
    const shaka = ranked.find((a) => a.name === 'Jah Shaka')!;
    expect(shaka.collectors).toBe(1000);
    expect(shaka.sources).toEqual(['musicbrainz', 'discogs']);
    expect(ranked.find((a) => a.name === 'Iration Steppas')?.sources).toEqual(['discogs']);
    expect(ranked.findIndex((a) => a.name === 'Iration Steppas')).toBeGreaterThan(ranked.findIndex((a) => a.name === 'Jah Shaka'));
    expect(ranked.some((a) => a.name === 'Various')).toBe(false);
  });

  it('keeps famous crossover acts below the artists who define the sound', () => {
    const shaka = artist('Jah Shaka', [['dub', 3], ['roots reggae', 2]]);
    const ub40 = artist('UB40', [['reggae', 9], ['pop', 5], ['dub', 3]]);
    const listeners = new Map([[shaka.id, 6000], [ub40.id, 93000]]);
    const dc: DiscogsResult[] = [
      { id: 1, type: 'release', title: 'UB40 - Present Arms In Dub', community: { have: 33000 } },
      { id: 2, type: 'release', title: 'The Clash - Sandinista!', community: { have: 37000 } },
      { id: 3, type: 'release', title: 'Jah Shaka - Commandments Of Dub', community: { have: 900 } },
      { id: 4, type: 'release', title: 'Jah Shaka - Dub Symphony', community: { have: 300 } },
    ];
    const names = rankEssentials('dub', [ub40, shaka], listeners, dc).map((a) => a.name);
    expect(names).toEqual(['Jah Shaka', 'UB40', 'The Clash']);
  });

  it('lists countries that appear at least twice', () => {
    const a = (n: string, c?: string) => artist(n, [['dub', 1]], { country: c });
    expect(topCountries([a('1', 'GB'), a('2', 'GB'), a('3', 'JM'), a('4', 'JM'), a('5', 'US'), a('6')])).toEqual(['GB', 'JM']);
  });
});

describe('new releases', () => {
  it('dedupes across sources and sorts newest first', () => {
    const out = mergeReleases(
      [
        { id: 'a', title: 'Natural Dub', 'first-release-date': '2026-10-31', 'primary-type': 'Album', 'artist-credit': [{ name: 'Manwel T', artist: { id: 'm', name: 'Manwel T' } }] },
        { id: 'b', title: 'Older', 'first-release-date': '2026-01-02', 'artist-credit': [{ name: 'X', artist: { id: 'x', name: 'X' } }] },
      ],
      [
        { id: 9, type: 'release', title: 'MANWEL T - Natural Dub', year: '2026', community: { have: 40 } },
        { id: 8, type: 'release', title: 'Vibronics - New Steppers', year: '2026', format: ['Vinyl'], community: { have: 12 } },
      ],
    );
    // Year-only dates (Discogs) sort after full dates.
    expect(out.map((r) => r.title)).toEqual(['Natural Dub', 'Older', 'New Steppers']);
    expect(out[0].sources).toEqual(['musicbrainz', 'discogs']);
    expect(out[0].collectors).toBe(40);
  });
});

describe('genrePage', () => {
  const NOW = Date.parse('2026-12-02T12:00:00Z');
  const fakeSources = (over: Partial<Record<string, unknown>> = {}) => {
    const calls = { tag: 0 };
    const src = {
      mb: {
        artistsByTag: async () => {
          calls.tag++;
          return [artist('Jah Shaka', [['dub', 3]], { country: 'GB' }), artist('Vibronics', [['dub', 2]], { country: 'GB' })];
        },
        newReleaseGroups: async () => [
          { id: 'r', title: 'Dub Forms', 'first-release-date': '2026-11-06', tags: [{ name: 'dub', count: 1 }], 'artist-credit': [{ name: 'L', artist: { id: 'l', name: 'L' } }] },
          { id: 's', title: 'Techno', 'first-release-date': '2026-11-07', tags: [{ name: 'dub techno', count: 3 }], 'artist-credit': [{ name: 'T', artist: { id: 't', name: 'T' } }] },
        ],
      },
      wiki: { lineage: async () => ({ title: 'Dub music', url: 'u', origins: ['reggae'], derivatives: ['jungle'], subgenres: [], fusions: [] }) },
      lb: {
        listeners: async () => new Map([['mb-Jah Shaka', 6000]]),
        similar: async () => [{ artist_mbid: 'mp', name: 'Mad Professor', score: 1 }, { artist_mbid: 'self', name: 'Self', score: 1 }],
      },
      discogs: null,
      ...over,
    } as unknown as Sources;
    return { src, calls };
  };

  it('assembles all four sections and caches the result', async () => {
    const { src, calls } = fakeSources();
    const repo = new Repo(new MemoryKv());
    const p = await genrePage(src, repo, { genre: ' Dub ', fromMbid: 'self', fromName: 'Cheshire Cat' }, NOW);
    expect(p.genre).toBe('dub');
    expect(p.lineage?.origins).toEqual(['reggae']);
    expect(p.essentials.map((a) => a.name)).toEqual(['Jah Shaka', 'Vibronics']);
    expect(p.kindred.map((a) => a.name)).toEqual(['Mad Professor']);
    expect(p.kindred[0].reason).toContain('Cheshire Cat');
    expect(p.newReleases.map((r) => r.title)).toEqual(['Dub Forms']);
    expect(p.unavailable).toEqual([]);
    await genrePage(src, repo, { genre: 'dub', fromMbid: 'self', fromName: 'Cheshire Cat' }, NOW + 60_000);
    expect(calls.tag).toBe(1);
    await genrePage(src, repo, { genre: 'dub', fromMbid: 'self', fromName: 'Cheshire Cat', refresh: true }, NOW + 60_000);
    expect(calls.tag).toBe(2);
  });

  it('still returns a page when a source fails, and does not cache it for long', async () => {
    const { src, calls } = fakeSources({ wiki: { lineage: async () => { throw new Error('down'); } } });
    const repo = new Repo(new MemoryKv());
    const p = await genrePage(src, repo, { genre: 'dub' }, NOW);
    expect(p.lineage).toBeNull();
    expect(p.unavailable).toEqual(['wikipedia']);
    expect(p.essentials.length).toBe(2);
    await genrePage(src, repo, { genre: 'dub' }, NOW + 2 * 3_600_000);
    expect(calls.tag).toBe(2);
  });
});

describe('genrePage time budget', () => {
  it('gives up on a source that hangs and reports it', async () => {
    const hang = new Promise<never>(() => {});
    const src = {
      mb: { artistsByTag: async () => [artist('Jah Shaka', [['dub', 3]])], newReleaseGroups: async () => [] },
      wiki: { lineage: () => hang },
      lb: { listeners: async () => new Map(), similar: async () => [] },
      discogs: null,
    } as unknown as Sources;
    const p = await genrePage(src, new Repo(new MemoryKv()), { genre: 'dub' }, Date.now(), { budgetMs: 80 });
    expect(p.unavailable).toEqual(['wikipedia']);
    expect(p.essentials.map((a) => a.name)).toEqual(['Jah Shaka']);
  });
});

describe('Gate', () => {
  it('spaces calls apart', async () => {
    let t = 0;
    const waits: number[] = [];
    const gate = new Gate(1000, { now: () => t, sleep: async (ms) => { waits.push(ms); t += ms; } });
    await Promise.all([gate.run(async () => 1), gate.run(async () => 2), gate.run(async () => 3)]);
    expect(waits).toEqual([1000, 1000]);
  });
});
