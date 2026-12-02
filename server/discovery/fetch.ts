/**
 * HTTP helpers for the open music sources. They ask clients to identify themselves and to
 * go easy: MusicBrainz allows ~1 request/second per IP and answers 503 when exceeded.
 */
export const USER_AGENT = 'CrateDigger/1.0 ( https://github.com/clayfordsez/Crate-Digger )';

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export interface SourceDeps {
  fetch: FetchFn;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

export class SourceError extends Error {
  readonly status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.status = status;
  }
}

/** GET/POST JSON with retries on 429/5xx and network errors. */
export async function fetchJson<T>(
  deps: SourceDeps,
  url: string,
  init: RequestInit = {},
  { retries = 2, backoffMs = 1500 }: { retries?: number; backoffMs?: number } = {},
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await deps.sleep(backoffMs * attempt);
    let res: Response;
    try {
      res = await deps.fetch(url, {
        ...init,
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...(init.headers ?? {}) },
      });
    } catch (e) {
      lastErr = e;
      continue;
    }
    if (res.ok) return (await res.json()) as T;
    lastErr = new SourceError(`${new URL(url).host} answered HTTP ${res.status}`, res.status);
    if (res.status !== 429 && res.status < 500) break;
  }
  throw lastErr instanceof Error ? lastErr : new SourceError(String(lastErr));
}

/**
 * Serializes calls so they start at least `gapMs` apart (per running function instance).
 * MusicBrainz: 1 req/s; we use a little more to stay clear of 503s.
 */
export class Gate {
  private last = Number.NEGATIVE_INFINITY;
  private chain: Promise<unknown> = Promise.resolve();
  private readonly gapMs: number;
  private readonly deps: Pick<SourceDeps, 'sleep' | 'now'>;
  constructor(gapMs: number, deps: Pick<SourceDeps, 'sleep' | 'now'>) {
    this.gapMs = gapMs;
    this.deps = deps;
  }
  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(async () => {
      const wait = this.last + this.gapMs - this.deps.now();
      if (wait > 0) await this.deps.sleep(wait);
      this.last = this.deps.now();
      return fn();
    });
    this.chain = next.catch(() => undefined);
    return next;
  }
}
