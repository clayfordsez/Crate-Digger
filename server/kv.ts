/**
 * Minimal key-value storage used by the backend. Every record lives in ONE table keyed by
 * (pk, sk) — a single-table design so the Catalyst setup is a single NoSQL table.
 *
 *   pk "crate"          sk artistId              → CrateEntry
 *   pk "rel"            sk `${artistId}:${relId}` → ReleaseProgress
 *   pk "play#YYYY-MM"   sk playedAt (ISO)        → Play
 *   pk "config"         sk "spotify" | "stats"   → tokens / poll stats
 *   pk "cache"          sk "genre:…" | "artist:…" → genre discovery results (refreshed after days)
 */
export interface KvItem {
  pk: string;
  sk: string;
  json: string;
}

export interface QueryOptions {
  /** Only sort keys starting with this prefix. */
  prefix?: string;
  /** Only sort keys strictly less than this (for paging backwards). */
  before?: string;
  /** Newest/largest sort key first. */
  desc?: boolean;
  limit?: number;
}

export interface Kv {
  get(pk: string, sk: string): Promise<string | null>;
  put(pk: string, sk: string, json: string): Promise<void>;
  delete(pk: string, sk: string): Promise<void>;
  query(pk: string, opts?: QueryOptions): Promise<KvItem[]>;
}

/** In-memory implementation: used by tests and local development (`npm run server:dev`). */
export class MemoryKv implements Kv {
  readonly data = new Map<string, Map<string, string>>();

  async get(pk: string, sk: string) {
    return this.data.get(pk)?.get(sk) ?? null;
  }

  async put(pk: string, sk: string, json: string) {
    if (!this.data.has(pk)) this.data.set(pk, new Map());
    this.data.get(pk)!.set(sk, json);
  }

  async delete(pk: string, sk: string) {
    this.data.get(pk)?.delete(sk);
  }

  async query(pk: string, opts: QueryOptions = {}) {
    const part = this.data.get(pk);
    if (!part) return [];
    let keys = [...part.keys()].sort();
    if (opts.prefix) keys = keys.filter((k) => k.startsWith(opts.prefix!));
    if (opts.before) keys = keys.filter((k) => k < opts.before!);
    if (opts.desc) keys.reverse();
    if (opts.limit) keys = keys.slice(0, opts.limit);
    return keys.map((sk) => ({ pk, sk, json: part.get(sk)! }));
  }
}
