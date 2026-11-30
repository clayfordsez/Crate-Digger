import { AuthRequiredError, NetworkError, RateLimitError, SpotifyError } from './errors';

export const API_BASE = 'https://api.spotify.com/v1';

export interface ClientDeps {
  fetch: typeof fetch;
  getToken: (forceRefresh?: boolean) => Promise<string>;
  sleep: (ms: number) => Promise<void>;
  /** Wait at most this long for a 429 Retry-After before surfacing the error. */
  maxRetryAfterSec?: number;
}

/**
 * Thin, resilient wrapper around the Web API:
 *  - 401 → refresh the token once and retry
 *  - 429 → honour Retry-After (if short) and retry, else throw RateLimitError
 *  - 5xx → one retry after a short pause
 *  - 403 → explain Development Mode allow-list / Premium requirements
 *  - 204 → null (e.g. nothing currently playing)
 */
export class SpotifyClient {
  private readonly deps: ClientDeps;
  constructor(deps: ClientDeps) {
    this.deps = deps;
  }

  async get<T>(path: string): Promise<T | null> {
    const url = path.startsWith('http') ? path : `${API_BASE}${path}`;
    let refreshed = false;
    let rateRetries = 0;
    let serverRetries = 0;
    for (;;) {
      const token = await this.deps.getToken(false);
      let res: Response;
      try {
        res = await this.deps.fetch(url, { headers: { Authorization: `Bearer ${token}` } });
      } catch {
        throw new NetworkError();
      }
      if (res.status === 204) return null;
      if (res.ok) {
        const text = await res.text();
        return text ? (JSON.parse(text) as T) : null;
      }
      if (res.status === 401 && !refreshed) {
        refreshed = true;
        await this.deps.getToken(true);
        continue;
      }
      if (res.status === 401) throw new AuthRequiredError();
      if (res.status === 429) {
        const retryAfter = Math.max(1, Number(res.headers.get('Retry-After')) || 1);
        if (rateRetries < 2 && retryAfter <= (this.deps.maxRetryAfterSec ?? 5)) {
          rateRetries++;
          await this.deps.sleep(retryAfter * 1000);
          continue;
        }
        throw new RateLimitError(retryAfter);
      }
      if (res.status >= 500 && serverRetries < 1) {
        serverRetries++;
        await this.deps.sleep(1000);
        continue;
      }
      const message = await errorMessage(res);
      if (res.status === 403) {
        throw new SpotifyError(
          `Spotify refused the request (${message}). In Development Mode, your account must be added under ` +
            '"User Management" in the Spotify dashboard, and the app owner needs Premium.',
          403,
        );
      }
      if (res.status === 404) throw new SpotifyError('Not found on Spotify.', 404);
      throw new SpotifyError(`Spotify error ${res.status}: ${message}`, res.status);
    }
  }
}

async function errorMessage(res: Response) {
  try {
    const j = await res.json();
    return j?.error?.message || j?.error_description || res.statusText || 'unknown error';
  } catch {
    return res.statusText || 'unknown error';
  }
}
