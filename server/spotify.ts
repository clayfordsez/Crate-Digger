import { SpotifyClient } from '../src/spotify/client';
import { AuthRequiredError, NetworkError, SpotifyError } from '../src/spotify/errors';
import { SpotifySource } from '../src/spotify/source';
import type { Repo, SpotifyTokens } from './repo';

export const SCOPES = ['user-read-recently-played', 'user-read-currently-playing'];
const AUTHORIZE_URL = 'https://accounts.spotify.com/authorize';
const TOKEN_URL = 'https://accounts.spotify.com/api/token';

export interface SpotifyConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export interface Deps {
  fetch: typeof fetch;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

export function authorizeUrl(cfg: SpotifyConfig, state: string) {
  const p = new URLSearchParams({
    client_id: cfg.clientId,
    response_type: 'code',
    redirect_uri: cfg.redirectUri,
    scope: SCOPES.join(' '),
    state,
  });
  return `${AUTHORIZE_URL}?${p}`;
}

/**
 * Server-side Authorization Code flow. The client secret lives only in the Catalyst
 * function's environment, so the refresh token can be used by the background poller.
 */
async function tokenRequest(cfg: SpotifyConfig, body: URLSearchParams, deps: Deps) {
  let res: Response;
  try {
    res = await deps.fetch(TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: `Basic ${Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString('base64')}`,
      },
      body,
    });
  } catch {
    throw new NetworkError();
  }
  const json = (await res.json().catch(() => ({}))) as Record<string, string & number>;
  if (!res.ok) {
    const desc = json.error_description || json.error || `HTTP ${res.status}`;
    if (res.status === 400 || res.status === 401) throw new AuthRequiredError(`Spotify authorization failed: ${desc}`);
    throw new SpotifyError(`Spotify token error: ${desc}`, res.status);
  }
  return json as unknown as { access_token: string; refresh_token?: string; expires_in: number; scope?: string };
}

export async function exchangeCode(cfg: SpotifyConfig, code: string, repo: Repo, deps: Deps) {
  const j = await tokenRequest(
    cfg,
    new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: cfg.redirectUri }),
    deps,
  );
  const tokens: SpotifyTokens = {
    accessToken: j.access_token,
    refreshToken: j.refresh_token ?? '',
    expiresAt: deps.now() + j.expires_in * 1000,
    scope: j.scope ?? SCOPES.join(' '),
    connectedAt: new Date(deps.now()).toISOString(),
  };
  await repo.saveTokens(tokens);
  return tokens;
}

/** Access token provider backed by the stored refresh token. One refresh per invocation. */
export function tokenProvider(cfg: SpotifyConfig, repo: Repo, deps: Deps) {
  let inflight: Promise<string> | null = null;
  return async (force = false): Promise<string> => {
    const t = await repo.getTokens();
    if (!t) throw new AuthRequiredError('Spotify is not connected. Open Settings → Connect Spotify.');
    if (!force && t.expiresAt - 60_000 > deps.now()) return t.accessToken;
    inflight ??= (async () => {
      try {
        const j = await tokenRequest(
          cfg,
          new URLSearchParams({ grant_type: 'refresh_token', refresh_token: t.refreshToken }),
          deps,
        );
        const next: SpotifyTokens = {
          ...t,
          accessToken: j.access_token,
          refreshToken: j.refresh_token ?? t.refreshToken,
          expiresAt: deps.now() + j.expires_in * 1000,
          scope: j.scope ?? t.scope,
        };
        await repo.saveTokens(next);
        return next.accessToken;
      } catch (e) {
        if (e instanceof AuthRequiredError) {
          await repo.clearTokens();
          throw new AuthRequiredError('Spotify access was revoked or expired. Reconnect in Settings.');
        }
        throw e;
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  };
}

export function spotifySource(cfg: SpotifyConfig, repo: Repo, deps: Deps) {
  const getToken = tokenProvider(cfg, repo, deps);
  return new SpotifySource(new SpotifyClient({ fetch: deps.fetch, getToken, sleep: deps.sleep, maxRetryAfterSec: 10 }));
}
