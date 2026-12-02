import type { CrateEntry, Play, ReleaseProgress } from '../src/lib/types';
import type { Kv } from './kv';

export interface SpotifyTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  scope: string;
  connectedAt: string;
}

export interface PollStats {
  lastPollAt?: string;
  lastPollOk?: boolean;
  lastPollError?: string;
  /** Newest played_at we've stored; plays at or before it are skipped. */
  lastPlayedAt?: string;
  firstPlayMonth?: string;
  totalPlays?: number;
  /**
   * Set when a poll returned 50 plays that were ALL new: Spotify only exposes 50, so some
   * plays between the previous poll and this one may be missing.
   */
  gaps?: { from: string; to: string; detectedAt: string }[];
}

export const monthOf = (iso: string) => iso.slice(0, 7);
const prevMonth = (m: string) => {
  const [y, mo] = m.split('-').map(Number);
  return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`;
};

/** Typed access to everything the backend stores. */
export class Repo {
  private readonly kv: Kv;
  constructor(kv: Kv) {
    this.kv = kv;
  }

  private async getJson<T>(pk: string, sk: string): Promise<T | null> {
    const raw = await this.kv.get(pk, sk);
    return raw ? (JSON.parse(raw) as T) : null;
  }

  private putJson(pk: string, sk: string, v: unknown) {
    return this.kv.put(pk, sk, JSON.stringify(v));
  }

  // ---- config ----
  getTokens() {
    return this.getJson<SpotifyTokens>('config', 'spotify');
  }
  saveTokens(t: SpotifyTokens) {
    return this.putJson('config', 'spotify', t);
  }
  clearTokens() {
    return this.kv.delete('config', 'spotify');
  }
  async getStats(): Promise<PollStats> {
    return (await this.getJson<PollStats>('config', 'stats')) ?? {};
  }
  saveStats(s: PollStats) {
    return this.putJson('config', 'stats', s);
  }

  // ---- crate ----
  async listCrate(): Promise<CrateEntry[]> {
    return (await this.kv.query('crate')).map((i) => JSON.parse(i.json));
  }
  getCrate(artistId: string) {
    return this.getJson<CrateEntry>('crate', artistId);
  }
  putCrate(e: CrateEntry) {
    return this.putJson('crate', e.artistId, e);
  }
  async deleteCrate(artistId: string) {
    await this.kv.delete('crate', artistId);
    for (const r of await this.listReleases(artistId)) await this.kv.delete('rel', r.key);
  }

  // ---- releases ----
  async listReleases(artistId?: string): Promise<ReleaseProgress[]> {
    const items = await this.kv.query('rel', artistId ? { prefix: `${artistId}:` } : {});
    return items.map((i) => JSON.parse(i.json));
  }
  getRelease(key: string) {
    return this.getJson<ReleaseProgress>('rel', key);
  }
  putRelease(r: ReleaseProgress) {
    return this.putJson('rel', r.key, r);
  }

  // ---- discovery cache ----
  getCache<T>(key: string) {
    return this.getJson<T>('cache', key);
  }
  putCache(key: string, v: unknown) {
    return this.putJson('cache', key, v);
  }

  // ---- plays ----
  async putPlays(plays: Play[]) {
    for (const p of plays) await this.putJson(`play#${monthOf(p.playedAt)}`, p.playedAt, p);
  }

  /** Newest-first plays strictly before `before` (ISO), walking back month partitions. */
  async listPlays(limit: number, before?: string, firstMonth?: string): Promise<Play[]> {
    const out: Play[] = [];
    let month = monthOf(before ?? new Date().toISOString());
    const stop = firstMonth ?? month;
    for (let i = 0; i < 240 && out.length < limit && month >= stop; i++) {
      const items = await this.kv.query(`play#${month}`, { desc: true, before, limit: limit - out.length });
      for (const it of items) out.push(JSON.parse(it.json));
      month = prevMonth(month);
    }
    return out;
  }
}
