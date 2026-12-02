import type { ArtistGenres, DiscoveredArtist, DiscoveredRelease, DiscoverSource, GenrePage } from '../../src/lib/discover';
import { artistKey, normalizeGenre } from '../../src/lib/discover';
import { GENRE_NAMES } from '../../src/lib/genre-names';
import type { Repo } from '../repo';
import { Discogs, splitTitle, type DiscogsResult } from './discogs';
import type { SourceDeps } from './fetch';
import { ListenBrainz } from './listenbrainz';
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
}

export interface Sources {
  mb: MusicBrainz;
  wiki: Wikipedia;
  lb: ListenBrainz;
  discogs: Discogs | null;
}

export function makeSources(deps: SourceDeps, opts: DiscoveryOptions): Sources {
  return {
    mb: new MusicBrainz(deps),
    wiki: new Wikipedia(deps),
    lb: new ListenBrainz(deps),
    discogs: opts.discogsToken ? new Discogs(deps, opts.discogsToken) : null,
  };
}

const fresh = (fetchedAt: string | undefined, ttl: number, now: number) => !!fetchedAt && now - Date.parse(fetchedAt) < ttl;

// ---------------------------------------------------------------- artist → genres

export async function artistGenres(
  src: Sources,
  repo: Repo,
  input: { spotifyId?: string; name: string; knownGenres?: string[] },
  now: number,
): Promise<ArtistGenres> {
  const key = `artist:${input.spotifyId ?? artistKey(input.name)}`;
  const cached = await repo.getCache<ArtistGenres & { fetchedAt: string }>(key);
  if (cached && fresh(cached.fetchedAt, ARTIST_TTL, now)) return withKnown(cached, input.knownGenres);

  let mb: MbArtist | null = null;
  if (input.spotifyId) mb = await src.mb.artistBySpotifyId(input.spotifyId).catch(() => null);
  if (!mb) mb = await src.mb.artistByName(input.name).catch(() => null);
  const result: ArtistGenres = {
    artist: mb ? { mbid: mb.id, name: mb.name, country: mb.country, comment: mb.disambiguation || undefined } : undefined,
    genres: (mb?.tags ?? [])
      .map((t) => ({ name: normalizeGenre(t.name), votes: t.count }))
      .filter((t) => GENRE_SET.has(t.name) && t.votes > 0)
      .sort((a, b) => b.votes - a.votes),
  };
  await repo.putCache(key, { ...result, fetchedAt: new Date(now).toISOString() });
  return withKnown(result, input.knownGenres);
}

/** Add genres Spotify gave us that MusicBrainz lacks (no votes: listed last). */
function withKnown(r: ArtistGenres, known: string[] = []): ArtistGenres {
  const have = new Set(r.genres.map((g) => g.name));
  const extra = known.map(normalizeGenre).filter((g) => g && !have.has(g)).map((name) => ({ name, votes: 0 }));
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
  const key = `genre:${genre}|${country ?? ''}|${q.fromMbid ?? ''}`;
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
  const [lineage, mbArtists, mbReleases, similar, dcEssentials, dcNew] = await Promise.all([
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

  const page: GenrePage = {
    genre,
    country,
    countries: topCountries(tagged),
    lineage,
    essentials: rankEssentials(genre, tagged, listeners, dcEssentials),
    kindred: similar
      .filter((s) => s.artist_mbid !== q.fromMbid)
      .slice(0, MAX_KINDRED)
      .map((s) => ({
        name: s.name,
        mbid: s.artist_mbid,
        comment: s.comment || undefined,
        reason: q.fromName ? `People who listen to ${q.fromName} also play them` : undefined,
        sources: ['listenbrainz'] as DiscoverSource[],
      })),
    kindredOf: q.fromMbid ? q.fromName : undefined,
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
): DiscoveredArtist[] {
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
    const belong = strength * (1 + Math.log2(Math.max(1, votes))) * records(dc?.titles.size ?? 0);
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
      sources: ['musicbrainz', ...(users ? (['listenbrainz'] as const) : []), ...(dc ? (['discogs'] as const) : [])],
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
