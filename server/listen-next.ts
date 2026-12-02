/**
 * "Listen next": what to press play on right now, built from your recent plays, your crate and
 * Last.fm. Building it takes many lookups, so every lookup is cached (artists change slowly) and
 * the poller rebuilds the whole thing in the background; the app normally just reads it.
 */
import { artistKey } from '../src/lib/discover';
import { pickKey, type ListenNext, type ListenSection, type Pick } from '../src/lib/listen';
import type { MusicSource } from '../src/lib/source';
import type { CrateEntry, Play, Release } from '../src/lib/types';
import { asGenre, type Sources } from './discovery/genre';
import { lfmArtistName } from './discovery/lastfm';
import { onGenre } from './discovery/musicbrainz';
import type { Repo } from './repo';

const DAY = 86_400_000;
const RECENT_DAYS = 14;
const HISTORY_DAYS = 120;
const MODEL_KEY = 'listen-next';
const HIDDEN_KEY = 'listen-next-hidden';
/** Rebuild in the background when older than this. */
export const MODEL_STALE_MS = 2 * 3_600_000;
const PER_SECTION = 15;

export interface ListenCtx {
  src: Sources;
  repo: Repo;
  spotify: MusicSource | null;
  now: number;
}

// ------------------------------------------------------------------ small helpers

class Budget {
  private readonly end: number;
  cut = false;
  constructor(ms: number) {
    this.end = Date.now() + ms;
  }
  get left() {
    return this.end - Date.now();
  }
  get expired() {
    return this.left <= 0;
  }
}

/** Runs `fn` over `items`, a few at a time, starting nothing new once the budget is spent. */
async function pool<T, R>(items: T[], budget: Budget, fn: (t: T) => Promise<R>, width = 4): Promise<Map<T, R>> {
  const out = new Map<T, R>();
  let i = 0;
  const worker = async () => {
    while (i < items.length) {
      if (budget.expired) {
        budget.cut = true;
        return;
      }
      const item = items[i++];
      try {
        out.set(item, await fn(item));
      } catch (e) {
        console.warn('[listen-next] lookup failed', e instanceof Error ? e.message : e);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, worker));
  return out;
}

async function cached<T>(ctx: ListenCtx, key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = await ctx.repo.getCache<{ at: string; v: T }>(key);
  if (hit && ctx.now - Date.parse(hit.at) < ttlMs) return hit.v;
  const v = await fn();
  await ctx.repo.putCache(key, { at: new Date(ctx.now).toISOString(), v });
  return v;
}

/** Album titles compared loosely: "(Deluxe Edition)", "- Remastered" etc. ignored. */
export const albumKey = (t: string) =>
  t
    .toLowerCase()
    .replace(/\s*[([][^)\]]*(deluxe|remaster|edition|expanded|version|anniversary|bonus)[^)\]]*[)\]]/g, '')
    .replace(/\s+-\s+.*(remaster|deluxe|edition|version).*$/, '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const list = (names: string[]) =>
  names.length <= 2 ? names.join(' and ') : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

function ago(iso: string, now: number) {
  const d = Math.floor((now - Date.parse(iso)) / DAY);
  if (d <= 0) return 'today';
  if (d === 1) return 'yesterday';
  if (d < 14) return `${d} days ago`;
  if (d < 60) return `${Math.round(d / 7)} weeks ago`;
  return `${Math.round(d / 30)} months ago`;
}

// ------------------------------------------------------------------ cached lookups

export const lookups = {
  /** An artist's top genres (Last.fm tags that are real genre names). */
  tags: (ctx: ListenCtx, name: string) =>
    ctx.src.lastfm
      ? cached(ctx, `lfm-tags:${artistKey(name)}`, 30 * DAY, async () => {
          const tags = await ctx.src.lastfm!.artistTags({ name });
          const out: string[] = [];
          for (const t of tags) {
            const g = t.count >= 10 ? asGenre(t.name) : null;
            if (g && !out.includes(g)) out.push(g);
            if (out.length === 3) break;
          }
          return out;
        })
      : Promise.resolve([] as string[]),

  similar: (ctx: ListenCtx, name: string) =>
    ctx.src.lastfm
      ? cached(ctx, `lfm-similar:${artistKey(name)}`, 30 * DAY, async () =>
          (await ctx.src.lastfm!.similar({ name }, 30)).map((a) => ({ name: a.name, mbid: a.mbid || undefined, match: Number(a.match) || 0 })),
        )
      : Promise.resolve([] as { name: string; mbid?: string; match: number }[]),

  /** Album titles, most-played first. */
  topAlbums: (ctx: ListenCtx, name: string) =>
    ctx.src.lastfm
      ? cached(ctx, `lfm-albums:${artistKey(name)}`, 30 * DAY, async () =>
          (await ctx.src.lastfm!.artistTopAlbums({ name }, 10)).map((a) => a.name).filter((t) => t && t !== '(null)'),
        )
      : Promise.resolve([] as string[]),

  releases: (ctx: ListenCtx, artistId: string) =>
    ctx.spotify ? cached(ctx, `releases:${artistId}`, DAY, () => ctx.spotify!.getArtistReleases(artistId)) : Promise.resolve([] as Release[]),
};

// ------------------------------------------------------------------ listening summary

interface ArtistPlays {
  name: string;
  id: string;
  plays: number;
  /** albumId → distinct track ids heard. */
  albums: Map<string, { name: string; tracks: Set<string> }>;
}

function summarize(plays: Play[]) {
  const byArtist = new Map<string, ArtistPlays>();
  for (const p of plays) {
    const a = p.track.artists[0];
    if (!a) continue;
    const k = artistKey(a.name);
    const cur = byArtist.get(k) ?? { name: a.name, id: a.id, plays: 0, albums: new Map() };
    cur.plays++;
    const al = cur.albums.get(p.track.album.id) ?? { name: p.track.album.name, tracks: new Set<string>() };
    al.tracks.add(p.track.id);
    cur.albums.set(p.track.album.id, al);
    byArtist.set(k, cur);
  }
  return byArtist;
}

/** You've "heard" an album once you've played a fair share of it. */
const heardAlbum = (tracks: number, total: number) => tracks >= Math.min(4, Math.max(1, Math.ceil(total / 2)));

// ------------------------------------------------------------------ build

export async function buildListenNext(ctx: ListenCtx, budgetMs: number): Promise<ListenNext> {
  const budget = new Budget(budgetMs);
  const notes: string[] = [];
  const { repo, now } = ctx;
  const monthOf = (t: number) => new Date(t).toISOString().slice(0, 7);

  const history = await repo.listPlays(5000, undefined, monthOf(now - HISTORY_DAYS * DAY));
  const recentPlays = history.filter((p) => Date.parse(p.playedAt) >= now - RECENT_DAYS * DAY);
  const recent = summarize(recentPlays);
  const allTime = summarize(history);
  const crate = await repo.listCrate();
  const crateByKey = new Map(crate.map((e) => [artistKey(e.name), e] as const));

  const recentSeeds = [...recent.values()].filter((a) => a.plays >= 2).sort((a, b) => b.plays - a.plays).slice(0, 10);
  const digSeeds = crate
    .filter((e) => e.status !== 'archived')
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 25);
  const known = (name: string) => crateByKey.has(artistKey(name)) || allTime.has(artistKey(name));

  if (!ctx.src.lastfm) notes.push('Add a Last.fm API key to get "Because you\'ve been playing" and "From your digs".');

  // 1. Seeds: their genres and similar artists.
  const seedNames = [...new Set([...recentSeeds.map((s) => s.name), ...digSeeds.map((e) => e.name)])];
  const [seedTags, seedSimilar] = await Promise.all([
    pool(seedNames, budget, (n) => lookups.tags(ctx, n)),
    pool(seedNames, budget, (n) => lookups.similar(ctx, n)),
  ]);
  const tagsOf = (name: string): string[] => {
    const t = seedTags.get(name);
    if (t?.length) return t;
    return (crateByKey.get(artistKey(name))?.genres ?? []).map(asGenre).filter((g): g is string => !!g).slice(0, 3);
  };

  // Genre profile: what you actually listen to (recent plays count most, then your crate).
  const profile = new Map<string, number>();
  const addProfile = (name: string, w: number) => tagsOf(name).forEach((g, i) => profile.set(g, (profile.get(g) ?? 0) + w * [1, 0.7, 0.5][i]));
  for (const s of recentSeeds) addProfile(s.name, Math.log2(1 + s.plays));
  for (const e of digSeeds) addProfile(e.name, e.status === 'to_explore' ? 0.6 : 1);
  const genres = [...profile].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, weight]) => ({ name, weight: Math.round(weight * 10) / 10 }));

  // 2. Pick up where you left off: the next album for artists you're digging.
  const pickupFrom = [
    ...crate.filter((e) => e.status === 'exploring').sort((a, b) => b.statusChangedAt.localeCompare(a.statusChangedAt)),
    ...crate.filter((e) => e.status === 'to_explore').sort((a, b) => b.addedAt.localeCompare(a.addedAt)),
  ].slice(0, 12);
  const progress = await repo.listReleases();
  const explored = new Set(progress.filter((p) => p.explored).map((p) => p.releaseId));
  const pickupMap = await pool(pickupFrom, budget, async (e) => {
    const [releases, top] = await Promise.all([lookups.releases(ctx, e.artistId), lookups.topAlbums(ctx, e.name)]);
    return nextAlbum(e, releases, top, explored, allTime.get(artistKey(e.name)), tagsOf(e.name), now);
  });
  const pickup = pickupFrom.map((e) => pickupMap.get(e)).filter((p): p is Pick => !!p);
  if (!ctx.spotify) notes.push('Connect Spotify to see the next album for artists in your crate.');

  // 3. Because you've been playing… (known artists welcome: sometimes you want more of the same).
  const playingScores = new Map<string, { name: string; mbid?: string; score: number; because: string[] }>();
  for (const s of recentSeeds) {
    const w = Math.log2(1 + s.plays);
    for (const c of seedSimilar.get(s.name) ?? []) {
      const k = artistKey(c.name);
      if (recent.has(k)) continue; // already in "keep going" below
      const cur = playingScores.get(k) ?? { name: c.name, mbid: c.mbid, score: 0, because: [] };
      cur.score += w * c.match;
      cur.because.push(s.name);
      playingScores.set(k, cur);
    }
  }
  // 4. From your digs: similar to several crate artists at once; new to you.
  const digScores = new Map<string, { name: string; mbid?: string; score: number; because: string[] }>();
  for (const e of digSeeds) {
    const w = e.status === 'to_explore' ? 0.7 : 1;
    for (const c of seedSimilar.get(e.name) ?? []) {
      const k = artistKey(c.name);
      if (crateByKey.has(k)) continue;
      const cur = digScores.get(k) ?? { name: c.name, mbid: c.mbid, score: 0, because: [] };
      cur.score += w * c.match;
      cur.because.push(e.name);
      digScores.set(k, cur);
    }
  }
  const top = (m: typeof playingScores) => [...m.values()].sort((a, b) => b.score - a.score).slice(0, PER_SECTION);
  const playingTop = top(playingScores);
  const digTop = top(digScores);

  // Enrich candidates with genres and a starting album.
  const toEnrich = [...new Set([...playingTop, ...digTop].map((c) => c.name).filter((n) => !seedTags.has(n)))];
  const [moreTags, starts] = await Promise.all([
    pool(toEnrich, budget, (n) => lookups.tags(ctx, n)),
    pool([...new Set([...playingTop, ...digTop].map((c) => c.name))], budget, (n) => lookups.topAlbums(ctx, n)),
  ]);
  const genresOf = (n: string) => moreTags.get(n) ?? tagsOf(n);
  const artistPick = (c: { name: string; mbid?: string; because: string[] }, reason: string): Pick => {
    const entry = crateByKey.get(artistKey(c.name));
    return {
      key: pickKey('artist', c.name),
      kind: 'artist',
      artist: c.name,
      mbid: c.mbid,
      spotifyArtistId: entry?.artistId,
      startWith: starts.get(c.name)?.[0],
      reason,
      genres: genresOf(c.name),
      known: known(c.name),
    };
  };

  const keepGoing: Pick[] = [];
  for (const s of recentSeeds.slice(0, 4)) {
    const heard = new Set([...s.albums.values()].map((a) => albumKey(a.name)));
    const next = (await lookups.topAlbums(ctx, s.name).catch(() => [] as string[])).find((t) => !heard.has(albumKey(t)));
    if (!next) continue;
    keepGoing.push({
      key: pickKey('album', s.name, next),
      kind: 'album',
      artist: s.name,
      title: next,
      reason: `You've played ${s.name} ${plural(s.plays, 'time')} lately. Keep going with this one`,
      genres: tagsOf(s.name),
      known: true,
    });
  }
  const playing = [
    ...keepGoing,
    ...playingTop.map((c) => {
      const pick = artistPick(c, `Like ${list(c.because)}`);
      if (pick.known) pick.reason += crateByKey.has(artistKey(c.name)) ? ' · already in your crate' : " · you've played them before";
      return pick;
    }),
  ];
  const digs = digTop.map((c) => artistPick(c, `Like ${list(c.because)} in your crate`));

  // 5. Fresh in your genres: this year's releases in your top genres.
  const fresh: Pick[] = [];
  const freshGenres = genres.slice(0, 3).map((g) => g.name);
  const since = new Date(now - 180 * DAY).toISOString().slice(0, 10);
  const freshMap = await pool(
    freshGenres,
    budget,
    (g) => cached(ctx, `fresh:${g}`, DAY, async () => (await ctx.src.mb.newReleaseGroups(g, since)).filter((r) => onGenre(r.tags, g)).slice(0, 15)),
    1,
  );
  for (let i = 0; i < PER_SECTION; i++) {
    for (const g of freshGenres) {
      const r = freshMap.get(g)?.[i];
      if (!r) continue;
      const artist = (r['artist-credit'] ?? []).map((c) => c.name + (c.joinphrase ?? '')).join('') || 'Unknown';
      const kind = (r['primary-type'] ?? 'release').toLowerCase();
      fresh.push({
        key: pickKey('album', artist, r.title),
        kind: 'album',
        artist,
        title: r.title,
        date: r['first-release-date'],
        mbid: r['artist-credit']?.[0]?.artist.id,
        reason: `New ${g} ${kind === 'ep' ? 'EP' : kind}, out ${r['first-release-date']}`,
        genres: [g],
        known: known(artist),
      });
    }
  }

  const sections: ListenSection[] = [
    {
      id: 'pickup',
      title: 'Pick up where you left off',
      hint: "The next album to hear from artists you're exploring or saved.",
      picks: pickup,
    },
    {
      id: 'playing',
      title: "Because you've been playing…",
      hint: `More of what you've played in the last ${RECENT_DAYS} days, and artists like them (Last.fm).`,
      picks: dedupe(playing),
    },
    { id: 'digs', title: 'From your digs', hint: 'New to your crate, and similar to several artists already in it (Last.fm).', picks: digs },
    {
      id: 'fresh',
      title: 'Fresh in your genres',
      hint: 'Releases from the past six months in the genres you listen to most (MusicBrainz).',
      picks: dedupe(fresh),
    },
  ];
  const playsThrough = history.reduce<string | undefined>((m, p) => (!m || p.playedAt > m ? p.playedAt : m), undefined);
  return { genres, sections, builtAt: new Date(now).toISOString(), playsThrough, partial: budget.cut || undefined, notes: notes.length ? notes : undefined };
}

function dedupe(picks: Pick[]) {
  const seen = new Set<string>();
  return picks.filter((p) => !seen.has(p.key) && seen.add(p.key));
}

/** The best album you haven't heard: their most-played on Last.fm, else the earliest. */
export function nextAlbum(
  e: CrateEntry,
  releases: Release[],
  lastfmTop: string[],
  explored: Set<string>,
  played: ArtistPlays | undefined,
  genres: string[],
  now: number,
): Pick | null {
  const main = releases.filter((r) => r.kind === 'album' || r.kind === 'ep');
  if (!main.length) return null;
  const heard = (r: Release) => {
    if (explored.has(r.id)) return true;
    const t = played?.albums.get(r.id)?.tracks.size ?? 0;
    return heardAlbum(t, r.totalTracks);
  };
  const unheard = main.filter((r) => !heard(r));
  if (!unheard.length) return null;
  const rank = new Map(lastfmTop.map((t, i) => [albumKey(t), i] as const));
  const byTop = unheard.filter((r) => rank.has(albumKey(r.name))).sort((a, b) => rank.get(albumKey(a.name))! - rank.get(albumKey(b.name))!);
  const pick =
    byTop[0] ??
    [...unheard].sort((a, b) => (a.kind === b.kind ? a.releaseDate.localeCompare(b.releaseDate) : a.kind === 'album' ? -1 : 1))[0];
  const heardCount = main.length - unheard.length;
  const why = byTop[0] ? 'their most-played album you haven’t heard' : 'their earliest you haven’t heard';
  const reason =
    e.status === 'exploring'
      ? `You've heard ${heardCount} of ${plural(main.length, 'album')} & EPs · ${why}`
      : `Saved ${ago(e.addedAt, now)}${e.discovery?.trackName ? ` after hearing “${e.discovery.trackName}”` : ''} · ${byTop[0] ? 'their most-played album' : 'start at the beginning'}`;
  return {
    key: pickKey('album', e.name, pick.name),
    kind: 'album',
    artist: e.name,
    title: pick.name,
    spotifyUrl: pick.spotifyUrl,
    spotifyArtistId: e.artistId,
    imageUrl: pick.imageUrl,
    date: pick.releaseDate,
    reason,
    genres,
    known: true,
  };
}

// ------------------------------------------------------------------ serve

/** The saved model (rebuilt when stale or on request), minus anything you've hidden. */
/** Rebuild after this long when there's been new listening since the last build. */
export const NEW_PLAYS_REBUILD_MS = 5 * 60_000;

/** True when plays newer than the model have come in (and it isn't brand new). */
export function behindPlays(model: ListenNext, lastPlayedAt: string | undefined, now: number) {
  return !!lastPlayedAt && (!model.playsThrough || lastPlayedAt > model.playsThrough) && now - Date.parse(model.builtAt) > NEW_PLAYS_REBUILD_MS;
}

export async function getListenNext(ctx: ListenCtx, { refresh = false, budgetMs = 22_000 } = {}): Promise<ListenNext> {
  let model = await ctx.repo.getCache<ListenNext>(MODEL_KEY);
  const last = (await ctx.repo.getStats()).lastPlayedAt;
  const stale = !model || model.partial || ctx.now - Date.parse(model.builtAt) > 24 * 3_600_000 || behindPlays(model, last, ctx.now);
  if (refresh || stale) {
    model = await buildListenNext(ctx, budgetMs);
    await ctx.repo.putCache(MODEL_KEY, model);
  }
  return withoutHidden(model!, await hidden(ctx.repo));
}

/** Background rebuild (poller): runs when the saved model is old or incomplete. */
export async function refreshListenNextIfStale(ctx: ListenCtx, budgetMs: number) {
  const model = await ctx.repo.getCache<ListenNext>(MODEL_KEY);
  const last = (await ctx.repo.getStats()).lastPlayedAt;
  if (model && !model.partial && ctx.now - Date.parse(model.builtAt) < MODEL_STALE_MS && !behindPlays(model, last, ctx.now)) return false;
  await ctx.repo.putCache(MODEL_KEY, await buildListenNext(ctx, budgetMs));
  return true;
}

async function hidden(repo: Repo) {
  return new Set((await repo.getCache<string[]>(HIDDEN_KEY)) ?? []);
}

export async function hidePick(repo: Repo, key: string) {
  const all = await hidden(repo);
  all.add(key);
  await repo.putCache(HIDDEN_KEY, [...all].slice(-2000));
}

export function withoutHidden(m: ListenNext, hide: Set<string>): ListenNext {
  if (!hide.size) return m;
  return { ...m, sections: m.sections.map((s) => ({ ...s, picks: s.picks.filter((p) => !hide.has(p.key) && !hide.has(pickKey('artist', p.artist))) })) };
}

// ------------------------------------------------------------------ artist page: similar artists

export async function similarArtists(ctx: ListenCtx, name: string, budgetMs = 20_000): Promise<Pick[]> {
  const budget = new Budget(budgetMs);
  const crate = await ctx.repo.listCrate();
  const crateByKey = new Map(crate.map((e) => [artistKey(e.name), e] as const));
  const sims = (await lookups.similar(ctx, name)).filter((s) => artistKey(s.name) !== artistKey(name)).slice(0, 18);
  const [tags, albums] = await Promise.all([
    pool(sims.map((s) => s.name), budget, (n) => lookups.tags(ctx, n)),
    pool(sims.map((s) => s.name), budget, (n) => lookups.topAlbums(ctx, n)),
  ]);
  return sims.map((s) => {
    const entry = crateByKey.get(artistKey(s.name));
    return {
      key: pickKey('artist', s.name),
      kind: 'artist' as const,
      artist: s.name,
      mbid: s.mbid,
      spotifyArtistId: entry?.artistId,
      startWith: albums.get(s.name)?.[0],
      match: s.match,
      reason: `${Math.round(s.match * 100)}% match${entry ? ' · in your crate' : ''}`,
      genres: tags.get(s.name) ?? [],
      known: !!entry,
    };
  });
}

/** Last.fm's names for an album or track's artist. */
export { lfmArtistName };
