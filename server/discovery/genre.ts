import type { ArtistGenres, DiscoveredArtist, DiscoveredRelease, DiscoverSource, GenrePage } from '../../src/lib/discover';
import { artistKey, normalizeGenre } from '../../src/lib/discover';
import { GENRE_NAMES } from '../../src/lib/genre-names';
import type { Repo } from '../repo';
import { Bandcamp } from './bandcamp';
import { Discogs, splitTitle, type DiscogsResult } from './discogs';
import type { SourceDeps } from './fetch';
import { LastFm, lfmArtistName, type LfmArtist, type LfmItem } from './lastfm';
import { pickKey, type GenreListenNext, type Pick } from '../../src/lib/listen';
import { ListenBrainz, type LbSimilar } from './listenbrainz';
import { MusicBrainz, onGenre, type MbArtist, type MbReleaseGroup } from './musicbrainz';
import { Wikipedia } from './wikipedia';

const GENRE_SET = new Set(GENRE_NAMES);
const DAY = 86_400_000;
const PAGE_TTL = 3 * DAY;
const ARTIST_TTL = 30 * DAY;
const MAX_ESSENTIALS = 30;
const MAX_KINDRED = 20;
const MAX_RELEASES = 30;

export interface DiscoveryOptions {
  discogsToken?: string;
  lastfmKey?: string;
}

export interface Sources {
  mb: MusicBrainz;
  wiki: Wikipedia;
  lb: ListenBrainz;
  discogs: Discogs | null;
  lastfm: LastFm | null;
  bandcamp: Bandcamp | null;
}

export function makeSources(deps: SourceDeps, opts: DiscoveryOptions): Sources {
  return {
    mb: new MusicBrainz(deps),
    wiki: new Wikipedia(deps),
    lb: new ListenBrainz(deps),
    discogs: opts.discogsToken ? new Discogs(deps, opts.discogsToken) : null,
    lastfm: opts.lastfmKey ? new LastFm(deps, opts.lastfmKey) : null,
    bandcamp: new Bandcamp(deps),
  };
}

/** A free-text tag as a known genre name ("Hip-Hop" → "hip hop"), or null. */
export function asGenre(tag: string): string | null {
  const n = normalizeGenre(tag);
  for (const v of [n, n.replace(/-/g, ' '), n.replace(/ /g, '-'), n.replace(/ & /g, ' and '), n.replace(/ and /g, ' & ')]) {
    if (GENRE_SET.has(v)) return v;
  }
  return null;
}

const fresh = (fetchedAt: string | undefined, ttl: number, now: number) => !!fetchedAt && now - Date.parse(fetchedAt) < ttl;

// ---------------------------------------------------------------- artist → genres

export async function artistGenres(
  src: Sources,
  repo: Repo,
  input: { spotifyId?: string; name: string; knownGenres?: string[] },
  now: number,
): Promise<ArtistGenres> {
  const key = `artist2:${input.spotifyId ?? artistKey(input.name)}`;
  const cached = await repo.getCache<ArtistGenres & { fetchedAt: string }>(key);
  if (cached && fresh(cached.fetchedAt, ARTIST_TTL, now)) return withKnown(cached, input.knownGenres);

  const findMb = async () => {
    let a: (MbArtist & { bandcampUrl?: string }) | null = null;
    if (input.spotifyId) a = await src.mb.artistBySpotifyId(input.spotifyId).catch(() => null);
    if (!a) a = await src.mb.artistByName(input.name).catch(() => null);
    return a;
  };
  const [mb, lfmTags] = await Promise.all([
    findMb(),
    src.lastfm ? src.lastfm.artistTags({ name: input.name }).catch(() => []) : Promise.resolve([]),
  ]);

  const scores = new Map<string, { score: number; sources: Set<DiscoverSource> }>();
  const add = (genre: string | null, score: number, from: DiscoverSource) => {
    if (!genre || score <= 0) return;
    const cur = scores.get(genre) ?? { score: 0, sources: new Set<DiscoverSource>() };
    cur.score += score;
    cur.sources.add(from);
    scores.set(genre, cur);
  };
  const mbTags = mb?.tags ?? [];
  const mbTop = Math.max(1, ...mbTags.map((t) => t.count));
  for (const t of mbTags) add(asGenre(t.name), t.count / mbTop, 'musicbrainz');
  // Last.fm weights are 0..100 relative to the artist's top tag; the tail is mostly noise.
  for (const t of lfmTags) if (t.count >= 10) add(asGenre(t.name), t.count / 100, 'lastfm');

  // Brand-new bands: fall back to the tags they put on their own Bandcamp releases.
  if (scores.size < 2 && src.bandcamp && mb) {
    const url = mb.bandcampUrl ?? (await src.mb.artist(mb.id).catch(() => null))?.bandcampUrl;
    const tags = url ? await src.bandcamp.tags(url).catch(() => [] as string[]) : [];
    tags.forEach((t, i) => add(asGenre(t), 0.5 - i * 0.02, 'bandcamp'));
  }

  const result: ArtistGenres = {
    artist: mb ? { mbid: mb.id, name: mb.name, country: mb.country, comment: mb.disambiguation || undefined } : undefined,
    genres: [...scores]
      .map(([name, v]) => ({ name, score: Math.round(v.score * 100) / 100, sources: [...v.sources] }))
      .sort((a, b) => b.score - a.score),
  };
  await repo.putCache(key, { ...result, fetchedAt: new Date(now).toISOString() });
  return withKnown(result, input.knownGenres);
}

/** Add genres Spotify gave us that nobody else has (listed last). */
function withKnown(r: ArtistGenres, known: string[] = []): ArtistGenres {
  const have = new Set(r.genres.map((g) => g.name));
  const extra = known
    .map(normalizeGenre)
    .filter((g) => g && !have.has(g))
    .map((name) => ({ name, score: 0, sources: ['spotify' as const] }));
  return { ...r, genres: [...r.genres, ...extra] };
}

// ---------------------------------------------------------------- genre page

export interface GenreQuery {
  genre: string;
  country?: string;
  /** Starting artist (for kindred spirits). */
  fromMbid?: string;
  fromName?: string;
  refresh?: boolean;
}

/** Rejects if `p` hasn't settled within `ms`, so one slow source can't sink the whole page. */
function within<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${Math.round(ms / 1000)} s`)), ms);
  });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

/**
 * Builds (or reads from cache) a genre page. Catalyst stops a function after ~30 s, so the
 * sources share a time budget: whatever hasn't answered by then is reported as unavailable.
 */
export async function genrePage(
  src: Sources,
  repo: Repo,
  q: GenreQuery,
  now: number,
  { budgetMs = 24_000 }: { budgetMs?: number } = {},
): Promise<GenrePage> {
  const started = Date.now();
  const genre = normalizeGenre(q.genre);
  const country = q.country?.toUpperCase() || undefined;
  const key = `genre4:${genre}|${country ?? ''}|${q.fromMbid ?? ''}|${q.fromName ? artistKey(q.fromName) : ''}`;
  if (!q.refresh) {
    const cached = await repo.getCache<GenrePage>(key);
    if (cached && fresh(cached.fetchedAt, PAGE_TTL, now)) return cached;
  }

  const unavailable = new Set<DiscoverSource>();
  const soft = <T>(s: DiscoverSource, p: Promise<T>, fallback: T, ms = budgetMs * 0.75) =>
    within(p, ms).catch((e) => {
      console.warn(`[discover] ${s} failed`, e instanceof Error ? e.message : e);
      unavailable.add(s);
      return fallback;
    });

  const since = new Date(now - 365 * DAY).toISOString().slice(0, 10);
  const year = new Date(now).getUTCFullYear();

  // MusicBrainz calls are serialized by its gate; the others run alongside.
  const lfm = src.lastfm;
  const [lineage, mbArtists, mbReleases, similar, dcEssentials, dcNew, lfmSimilar, lfmTop, lfmAlbums, lfmTracks] = await Promise.all([
    soft('wikipedia', src.wiki.lineage(genre), null),
    soft('musicbrainz', src.mb.artistsByTag(genre, { country }), [] as MbArtist[]),
    soft('musicbrainz', src.mb.newReleaseGroups(genre, since), [] as MbReleaseGroup[]),
    q.fromMbid ? soft('listenbrainz', src.lb.similar(q.fromMbid), []) : Promise.resolve([]),
    src.discogs ? soft('discogs', src.discogs.releases(genre, { country }), [] as DiscogsResult[]) : Promise.resolve([]),
    src.discogs
      ? soft(
          'discogs',
          Promise.all([src.discogs.releases(genre, { country, year }), src.discogs.releases(genre, { country, year: year - 1 })]).then((a) => a.flat()),
          [] as DiscogsResult[],
        )
      : Promise.resolve([]),
    lfm && q.fromName ? soft('lastfm', lfm.similar({ name: q.fromName }), [] as LfmArtist[]) : Promise.resolve([] as LfmArtist[]),
    lfm ? soft('lastfm', lfm.tagTopArtists(genre), [] as LfmArtist[]) : Promise.resolve([] as LfmArtist[]),
    lfm && !country ? soft('lastfm', lfm.tagTopAlbums(genre, 20), [] as LfmItem[]) : Promise.resolve([] as LfmItem[]),
    lfm && !country ? soft('lastfm', lfm.tagTopTracks(genre, 20), [] as LfmItem[]) : Promise.resolve([] as LfmItem[]),
  ]);

  const tagged = mbArtists.filter((a) => tagStrength(a, genre) > 0);
  const listeners = tagged.length
    ? await soft(
        'listenbrainz',
        src.lb.listeners(tagged.map((a) => a.id)),
        new Map<string, number>(),
        Math.max(2_000, budgetMs - (Date.now() - started)),
      )
    : new Map<string, number>();

  const essentials = rankEssentials(genre, tagged, listeners, dcEssentials, country ? [] : lfmTop, country ? lfmTop : []);

  // "Listen next": the genre's essential albums and songs. Last.fm can't filter by country, so
  // a country page uses the most-played album and song of each of its essential artists.
  let listenNext: GenreListenNext | undefined;
  if (lfm) {
    if (!country) {
      listenNext = {
        albums: spread(lfmAlbums.map((a, i) => genrePick('album', a, `#${i + 1} ${genre} album on Last.fm`, genre))).slice(0, 12),
        tracks: spread(lfmTracks.map((t, i) => genrePick('track', t, `#${i + 1} ${genre} song on Last.fm`, genre))).slice(0, 12),
      };
    } else {
      const left = Math.max(2_000, budgetMs - (Date.now() - started));
      const top = essentials.slice(0, 6);
      const each = await soft(
        'lastfm',
        Promise.all(top.map((a) => Promise.all([lfm.artistTopAlbums(a, 1), lfm.artistTopTracks(a, 1)]))),
        [] as [LfmItem[], LfmItem[]][],
        left,
      );
      const where = countryLabel(country);
      listenNext = {
        albums: each.flatMap(([al], i) => (al[0] ? [genrePick('album', al[0], `Most-played album by ${top[i].name}, a ${where} essential`, genre)] : [])),
        tracks: each.flatMap(([, tr], i) => (tr[0] ? [genrePick('track', tr[0], `Most-played song by ${top[i].name}`, genre)] : [])),
      };
    }
  }

  const page: GenrePage = {
    genre,
    country,
    countries: topCountries(tagged),
    lineage,
    listenNext,
    essentials,
    kindred: mergeKindred(lfmSimilar, similar, q),
    kindredOf: q.fromName,
    newReleases: mergeReleases(mbReleases.filter((g) => onGenre(g.tags, genre)), dcNew),
    unavailable: [...unavailable],
    fetchedAt: new Date(now).toISOString(),
  };
  // Don't pin a page for days when a source was down: keep it only briefly.
  await repo.putCache(key, unavailable.size ? { ...page, fetchedAt: new Date(now - PAGE_TTL + DAY / 24).toISOString() } : page);
  return page;
}

/** 0 when the genre isn't tagged; otherwise its votes relative to the artist's top tag. */
export function tagStrength(a: MbArtist, genre: string) {
  const tags = a.tags ?? [];
  const own = tags.find((t) => normalizeGenre(t.name) === genre)?.count ?? 0;
  if (own <= 0) return 0;
  const top = Math.max(...tags.map((t) => t.count));
  const rank = tags.filter((t) => t.count > own).length; // 0 = (joint) top tag
  return (own / top) * (rank < 3 ? 1 : 0.4);
}

/** Similar artists: Last.fm first (far more listening data), then ListenBrainz's extras. */
export function mergeKindred(lfm: LfmArtist[], lb: LbSimilar[], from: { fromMbid?: string; fromName?: string }): DiscoveredArtist[] {
  const self = from.fromName ? artistKey(from.fromName) : '';
  const out = new Map<string, DiscoveredArtist>();
  const reason = from.fromName ? `People who listen to ${from.fromName} also play them` : undefined;
  for (const a of lfm) {
    const k = artistKey(a.name);
    if (k === self || out.has(k)) continue;
    out.set(k, { name: a.name, mbid: a.mbid || undefined, reason, sources: ['lastfm'] });
  }
  for (const a of lb) {
    const k = artistKey(a.name);
    if (k === self || a.artist_mbid === from.fromMbid) continue;
    const cur = out.get(k);
    if (cur) {
      cur.mbid ??= a.artist_mbid;
      cur.comment ??= a.comment || undefined;
      cur.sources.push('listenbrainz');
    } else {
      out.set(k, { name: a.name, mbid: a.artist_mbid, comment: a.comment || undefined, reason, sources: ['listenbrainz'] });
    }
  }
  return [...out.values()].slice(0, MAX_KINDRED);
}

/**
 * Essentials = how much an artist *belongs* to the genre × how much they matter.
 * - Belonging comes from MusicBrainz tag votes (and how central the tag is for them). Artists
 *   known only from Discogs belong a little, more if several of their records carry the style.
 * - Mattering is listeners (ListenBrainz) plus, more gently, collectors (Discogs).
 * Multiplying (not adding) keeps hugely popular dabblers (a band with one dub album) below the
 * artists who define the sound.
 */
export function rankEssentials(
  genre: string,
  mb: MbArtist[],
  listeners: Map<string, number>,
  discogs: DiscogsResult[],
  /** Last.fm's top artists for the tag: boost the tagged artists among them and add the rest. */
  lfmTop: LfmArtist[] = [],
  /** Same, but only used to boost (e.g. when filtering by country, which Last.fm can't). */
  lfmBoostOnly: LfmArtist[] = [],
): DiscoveredArtist[] {
  const lfmRank = new Map<string, number>();
  [...lfmTop, ...lfmBoostOnly].forEach((a, i) => {
    const k = artistKey(a.name);
    if (!lfmRank.has(k)) lfmRank.set(k, i);
  });
  const owned = new Map<string, { name: string; have: number; titles: Set<string> }>();
  for (const r of discogs) {
    const { artist, title } = splitTitle(r.title);
    if (!artist || /^various$/i.test(artist)) continue;
    const k = artistKey(artist);
    const cur = owned.get(k) ?? { name: artist, have: 0, titles: new Set<string>() };
    cur.have += r.community?.have ?? 0;
    cur.titles.add(title.toLowerCase());
    owned.set(k, cur);
  }

  const out: (DiscoveredArtist & { score: number })[] = [];
  const collectorsNote = (have: number) => `${have.toLocaleString('en')} collectors own their records`;
  const records = (n: number) => (n >= 2 ? 1.15 : 1); // several records in the style: a real practitioner

  for (const a of mb) {
    const strength = tagStrength(a, genre);
    if (!strength) continue;
    const k = artistKey(a.name);
    const votes = (a.tags ?? []).find((t) => normalizeGenre(t.name) === genre)?.count ?? 0;
    const users = listeners.get(a.id) ?? 0;
    const dc = owned.get(k);
    owned.delete(k);
    const lfmAt = lfmRank.get(k);
    lfmRank.delete(k);
    const lfmBoost = lfmAt === undefined ? 1 : 1.25;
    const belong = strength * (1 + Math.log2(Math.max(1, votes))) * records(dc?.titles.size ?? 0) * lfmBoost;
    const matter = Math.log10(10 + users) + 0.5 * Math.log10(1 + (dc?.have ?? 0));
    out.push({
      name: a.name,
      mbid: a.id,
      country: a.country,
      comment: a.disambiguation || undefined,
      listeners: users || undefined,
      collectors: dc?.have || undefined,
      reason: [
        `Tagged ${genre} by ${votes} ${votes === 1 ? 'person' : 'people'}`,
        users ? `${users.toLocaleString('en')} listeners` : null,
        dc?.have ? collectorsNote(dc.have) : null,
      ]
        .filter(Boolean)
        .join(' · '),
      sources: [
        'musicbrainz',
        ...(users ? (['listenbrainz'] as const) : []),
        ...(dc ? (['discogs'] as const) : []),
        ...(lfmAt !== undefined ? (['lastfm'] as const) : []),
      ],
      score: belong * matter,
    });
  }

  // Top-tagged on Last.fm but untagged on MusicBrainz: they belong, we just know less.
  const lfmOnly = new Set(lfmTop.map((a) => artistKey(a.name)));
  for (const [k, at] of lfmRank) {
    if (!lfmOnly.has(k)) continue;
    const a = lfmTop.find((x) => artistKey(x.name) === k)!;
    const dc = owned.get(k);
    owned.delete(k);
    const belong = 1.2 * (1 - at / (lfmTop.length + 20));
    const matter = 3.5 + 0.5 * Math.log10(1 + (dc?.have ?? 0));
    out.push({
      name: a.name,
      mbid: a.mbid || undefined,
      collectors: dc?.have || undefined,
      reason: [`#${at + 1} for ${genre} on Last.fm`, dc?.have ? collectorsNote(dc.have) : null].filter(Boolean).join(' · '),
      sources: ['lastfm', ...(dc ? (['discogs'] as const) : [])],
      score: belong * matter,
    });
  }

  for (const o of owned.values()) {
    const belong = 0.3 * Math.min(1, o.titles.size / 3);
    const matter = 1 + 0.5 * Math.log10(1 + o.have);
    out.push({ name: o.name, collectors: o.have || undefined, reason: collectorsNote(o.have), sources: ['discogs'], score: belong * matter });
  }

  return out
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_ESSENTIALS)
    .map(({ score: _score, ...rest }) => rest);
}

export function topCountries(mb: MbArtist[], n = 5) {
  const counts = new Map<string, number>();
  for (const a of mb.slice(0, 100)) if (a.country) counts.set(a.country, (counts.get(a.country) ?? 0) + 1);
  return [...counts.entries()]
    .filter(([, c]) => c >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([c]) => c);
}

export function mergeReleases(mb: MbReleaseGroup[], discogs: DiscogsResult[]): DiscoveredRelease[] {
  const out = new Map<string, DiscoveredRelease>();
  for (const g of mb) {
    const credit = (g['artist-credit'] ?? []).map((c) => c.name + (c.joinphrase ?? '')).join('');
    const k = `${artistKey(credit)}|${artistKey(g.title)}`;
    out.set(k, {
      title: g.title,
      artist: credit,
      artistMbid: g['artist-credit']?.[0]?.artist.id,
      date: g['first-release-date'],
      kind: g['primary-type'],
      sources: ['musicbrainz'],
    });
  }
  for (const r of discogs) {
    const { artist, title } = splitTitle(r.title);
    if (!artist || /^various$/i.test(artist)) continue;
    const k = `${artistKey(artist)}|${artistKey(title)}`;
    const cur = out.get(k);
    if (cur) {
      cur.collectors = Math.max(cur.collectors ?? 0, r.community?.have ?? 0);
      if (!cur.sources.includes('discogs')) cur.sources.push('discogs');
    } else {
      out.set(k, { title, artist, date: r.year, kind: r.format?.[0], collectors: r.community?.have, sources: ['discogs'] });
    }
  }
  return [...out.values()].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '')).slice(0, MAX_RELEASES);
}

function genrePick(kind: 'album' | 'track', item: LfmItem, reason: string, genre: string): Pick {
  const artist = lfmArtistName(item);
  return { key: pickKey(kind, artist, item.name), kind, artist, title: item.name, reason, genres: [genre] };
}

const REGION = new Intl.DisplayNames(['en'], { type: 'region' });
const countryLabel = (code: string) => {
  try {
    return REGION.of(code) ?? code;
  } catch {
    return code;
  }
};

/** At most two picks per artist, so one huge band doesn't fill the list. */
export function spread(picks: Pick[], max = 2) {
  const seen = new Map<string, number>();
  return picks.filter((p) => {
    const k = artistKey(p.artist);
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    return n <= max;
  });
}
