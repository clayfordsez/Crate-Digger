import { DemoSource } from '../demo/source';
import { DEMO_ARTISTS, demoArtistInfo, demoPlays, demoReleases } from '../demo/data';
import { TokenProvider, isConnected } from '../spotify/auth';
import { SpotifyClient } from '../spotify/client';
import { SpotifySource } from '../spotify/source';
import { addToCrate, setNotes, setReleaseExplored, setStatus } from './crate';
import { db, type CrateDB } from './db';
import { getClientId, isDemoMode } from './settings';
import type { MusicSource } from './source';
import type { ArtistCache, ArtistInfo, Release } from './types';

export type Mode = 'demo' | 'spotify' | 'disconnected';

export function currentMode(): Mode {
  if (isDemoMode()) return 'demo';
  return isConnected() && getClientId() ? 'spotify' : 'disconnected';
}

let cachedSource: MusicSource | null = null;

/** The active music source, or null when Spotify isn't connected and demo mode is off. */
export function getSource(): MusicSource | null {
  if (cachedSource) return cachedSource;
  const mode = currentMode();
  if (mode === 'demo') cachedSource = new DemoSource();
  else if (mode === 'spotify') {
    const tokens = new TokenProvider(getClientId());
    cachedSource = new SpotifySource(
      new SpotifyClient({
        fetch: (...a) => globalThis.fetch(...a),
        getToken: (force) => tokens.getAccessToken(force),
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      }),
    );
  }
  return cachedSource;
}

export function resetSource() {
  cachedSource = null;
}

/** Populate the demo database once so every screen has something to show. */
export async function seedDemo(target: CrateDB = db) {
  if ((await target.crate.count()) > 0) return;
  const day = 86_400_000;
  const now = Date.now();
  const at = (daysAgo: number) => new Date(now - daysAgo * day);
  const find = (id: string) => DEMO_ARTISTS.find((a) => a.id === id)!;
  const plays = demoPlays();
  const discoveryFrom = (artistId: string) => {
    const p = plays.find((x) => x.track.artists.some((a) => a.id === artistId));
    return p
      ? { trackId: p.track.id, trackName: p.track.name, albumId: p.track.album.id, albumName: p.track.album.name, albumImageUrl: p.track.album.imageUrl, playedAt: at(20).toISOString() }
      : undefined;
  };
  const seed = async (id: string, daysAgo: number, status: 'exploring' | 'explored' | 'archived' | 'to_explore', notes = '') => {
    const a = find(id);
    await addToCrate(target, { artist: demoArtistInfo(a), origin: 'history', discovery: discoveryFrom(id) }, at(daysAgo));
    if (status !== 'to_explore') await setStatus(target, id, status, at(daysAgo - 3));
    if (notes) await setNotes(target, id, notes, at(daysAgo - 3));
  };
  await seed('demo-quiet-fourths', 60, 'archived', 'Nice but too polite for me. Revisit if I get into modal jazz.');
  await seed('demo-analog-sister', 40, 'explored', 'Repeater is the one. Great driving music.');
  await seed('demo-dust-ballroom', 12, 'exploring', 'Came via autoplay after a Siouxsie-ish playlist.');
  await seed('demo-kestrel-pine', 5, 'to_explore');
  const as = find('demo-analog-sister');
  const rel = demoReleases(as);
  for (const r of rel) await setReleaseExplored(target, as.id, r, true, at(35));
}

export const CACHE_TTL_MS = 12 * 60 * 60 * 1000;

/**
 * Artist page data: served from the local cache when fresh (or when offline/erroring),
 * otherwise fetched from the source and cached.
 */
export async function loadArtistPage(
  source: MusicSource | null,
  artistId: string,
  opts: { force?: boolean; target?: CrateDB; now?: number } = {},
): Promise<{ artist: ArtistInfo; releases: Release[]; fromCache: boolean; stale: boolean; error?: unknown }> {
  const target = opts.target ?? db;
  const now = opts.now ?? Date.now();
  const cached = await target.artistCache.get(artistId);
  const fresh = cached && now - Date.parse(cached.fetchedAt) < CACHE_TTL_MS;
  if (cached && fresh && !opts.force) {
    return { artist: cached.artist, releases: cached.releases, fromCache: true, stale: false };
  }
  if (!source) {
    if (cached) return { artist: cached.artist, releases: cached.releases, fromCache: true, stale: true };
    throw new Error('Connect Spotify (or turn on demo mode) to load artist details.');
  }
  try {
    const [artist, releases] = await Promise.all([source.getArtist(artistId), source.getArtistReleases(artistId)]);
    const entry: ArtistCache = { artistId, artist, releases, fetchedAt: new Date(now).toISOString() };
    await target.artistCache.put(entry);
    return { artist, releases, fromCache: false, stale: false };
  } catch (error) {
    if (cached) return { artist: cached.artist, releases: cached.releases, fromCache: true, stale: true, error };
    throw error;
  }
}
