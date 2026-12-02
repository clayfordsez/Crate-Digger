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

/**
 * Two stores behind one interface: records for which `shared(pk, sk)` is true go to `shared`
 * (e.g. the real table's public-data cache), everything else to `local`. Lite requests use it
 * so a friend's plays and crate stay in memory for that one request, while artist/genre
 * lookups still benefit from (and fill) the shared cache.
 */
export class SplitKv implements Kv {
  private readonly local: Kv;
  private readonly shared: Kv;
  private readonly isShared: (pk: string, sk?: string) => boolean;
  constructor(local: Kv, shared: Kv, isShared: (pk: string, sk?: string) => boolean) {
    this.local = local;
    this.shared = shared;
    this.isShared = isShared;
  }
  private pick(pk: string, sk?: string) {
    return this.isShared(pk, sk) ? this.shared : this.local;
  }
  get(pk: string, sk: string) {
    return this.pick(pk, sk).get(pk, sk);
  }
  put(pk: string, sk: string, json: string) {
    return this.pick(pk, sk).put(pk, sk, json);
  }
  delete(pk: string, sk: string) {
    return this.pick(pk, sk).delete(pk, sk);
  }
  query(pk: string, opts?: QueryOptions) {
    // Queries list a person's own records (plays, crate, releases): never the shared cache.
    return this.local.query(pk, opts);
  }
}
