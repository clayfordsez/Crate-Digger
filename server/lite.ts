/**
 * Crate Digger Lite: a shareable version for friends. Each friend signs in to Spotify with their
 * own developer app in their own browser, and their crate and plays stay on their device. This
 * server only answers discovery questions for them (genres, similar artists, Listen next), using
 * the owner's Last.fm/Discogs keys, which never leave the server.
 *
 * Access is by invite code, derived from the owner's APP_KEY (or set with LITE_INVITE_CODE).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { pickKey } from '../src/lib/listen';
import type { MusicSource } from '../src/lib/source';
import type { CrateEntry, Play, Release, ReleaseProgress } from '../src/lib/types';
import { MemoryKv, SplitKv, type Kv } from './kv';
import { Repo } from './repo';

export function inviteCode(env: { APP_KEY?: string; LITE_INVITE_CODE?: string }): string | null {
  if (env.LITE_INVITE_CODE && env.LITE_INVITE_CODE.length >= 8) return env.LITE_INVITE_CODE;
  if (!env.APP_KEY || env.APP_KEY.length < 16) return null;
  return createHmac('sha256', env.APP_KEY).update('crate-digger-lite-invite').digest('base64url').slice(0, 16);
}

export function inviteOk(given: string | undefined, expected: string | null) {
  if (!given || !expected) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Public-data cache entries friends may share; everything personal stays per-request. */
export const isSharedCache = (pk: string, sk?: string) =>
  pk === 'cache' && !!sk && /^(lfm-(tags|similar|albums):|fresh:|artist\d*:|genre\d*:)/.test(sk);

/** A per-request store for one friend: their data in memory, public lookups in the shared cache. */
export function liteRepo(shared: Kv) {
  return new Repo(new SplitKv(new MemoryKv(), shared, isSharedCache));
}

export interface LitePayload {
  plays?: Play[];
  crate?: CrateEntry[];
  releases?: ReleaseProgress[];
  /** Discographies for the artists "Pick up where you left off" may suggest. */
  discographies?: Record<string, Release[]>;
  hidden?: string[];
}

const LIMITS = { plays: 5000, crate: 3000, releases: 10000, discographies: 30 };

/** Loads a friend's data into their request-scoped repo; returns a Spotify stand-in for discographies. */
export async function loadPayload(repo: Repo, body: unknown): Promise<{ spotify: MusicSource; hidden: Set<string> }> {
  const p = (body ?? {}) as LitePayload;
  const plays = Array.isArray(p.plays) ? p.plays.slice(0, LIMITS.plays).filter(isPlay) : [];
  const crate = Array.isArray(p.crate) ? p.crate.slice(0, LIMITS.crate).filter(isEntry) : [];
  const releases = Array.isArray(p.releases) ? p.releases.slice(0, LIMITS.releases).filter((r) => r && typeof r.releaseId === 'string') : [];
  await repo.putPlays(plays);
  for (const e of crate) await repo.putCrate(e);
  for (const r of releases) await repo.putRelease(r);
  const disc = new Map<string, Release[]>();
  for (const [id, list] of Object.entries(p.discographies ?? {}).slice(0, LIMITS.discographies)) {
    if (Array.isArray(list)) disc.set(id, list.slice(0, 200).filter((r) => r && typeof r.id === 'string' && typeof r.name === 'string'));
  }
  const spotify = {
    kind: 'spotify',
    getArtistReleases: async (id: string) => disc.get(id) ?? [],
  } as unknown as MusicSource;
  return { spotify, hidden: new Set((p.hidden ?? []).filter((h) => typeof h === 'string').slice(0, 2000)) };
}

const isPlay = (x: Play) =>
  !!x && typeof x.playedAt === 'string' && !!x.track && Array.isArray(x.track.artists) && !!x.track.album && typeof x.track.id === 'string';
const isEntry = (x: CrateEntry) => !!x && typeof x.artistId === 'string' && typeof x.name === 'string' && typeof x.status === 'string';

export { pickKey };
