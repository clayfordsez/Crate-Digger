import { AuthRequiredError, NetworkError, SpotifyError } from './errors';

/**
 * Authorization Code with PKCE — the flow Spotify recommends for apps that can't keep a
 * client secret (the implicit grant was removed on 27 Nov 2025). No secret exists anywhere.
 *
 * Scopes are the minimum for the implemented features. Deliberately NOT requested:
 * user-follow-modify, user-library-modify, playlist-* — the app cannot change your Spotify.
 */
export const SCOPES = ['user-read-recently-played', 'user-read-currently-playing'];

const AUTHORIZE_URL = 'https://accounts.spotify.com/authorize';
export const TOKEN_URL = 'https://accounts.spotify.com/api/token';

const KEY_TOKEN = 'cd.token';
// Kept in localStorage (not sessionStorage) because on Android the OAuth round-trip can
// leave and re-enter an installed PWA in a different browsing context.
const KEY_PKCE = 'cd.pkce';

export interface TokenSet {
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // epoch ms
  scope: string;
}

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface AuthDeps {
  fetch: typeof fetch;
  store: KeyValueStore;
  now: () => number;
}

const defaultDeps = (): AuthDeps => ({
  fetch: (...a) => globalThis.fetch(...a),
  store: localStorage,
  now: () => Date.now(),
});

function base64url(bytes: Uint8Array) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function randomString(length = 64) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

export async function codeChallenge(verifier: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

export async function buildAuthorizeUrl(
  clientId: string,
  redirectUri: string,
  deps: Pick<AuthDeps, 'store'> = defaultDeps(),
) {
  const verifier = randomString(64);
  const state = randomString(24);
  deps.store.setItem(KEY_PKCE, JSON.stringify({ verifier, state, redirectUri }));
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: redirectUri,
    code_challenge_method: 'S256',
    code_challenge: await codeChallenge(verifier),
    scope: SCOPES.join(' '),
    state,
  });
  return `${AUTHORIZE_URL}?${params}`;
}

async function postToken(body: URLSearchParams, deps: AuthDeps) {
  let res: Response;
  try {
    res = await deps.fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
  } catch {
    throw new NetworkError();
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const desc = json.error_description || json.error || `HTTP ${res.status}`;
    if (res.status === 400 || res.status === 401) throw new AuthRequiredError(`Spotify sign-in failed: ${desc}`);
    throw new SpotifyError(`Spotify sign-in failed: ${desc}`, res.status);
  }
  return json as { access_token: string; refresh_token?: string; expires_in: number; scope?: string };
}

/** Handle the redirect back from Spotify. Returns true if a session was established. */
export async function completeLogin(
  search: string,
  clientId: string,
  deps: AuthDeps = defaultDeps(),
): Promise<boolean> {
  const params = new URLSearchParams(search);
  const code = params.get('code');
  const error = params.get('error');
  const state = params.get('state');
  if (!code && !error) return false;
  const pending = deps.store.getItem(KEY_PKCE);
  deps.store.removeItem(KEY_PKCE);
  if (error) throw new AuthRequiredError(error === 'access_denied' ? 'Spotify access was declined.' : `Spotify error: ${error}`);
  if (!pending) throw new AuthRequiredError('Sign-in expired. Please try connecting again.');
  const { verifier, state: expected, redirectUri } = JSON.parse(pending);
  if (state !== expected) throw new AuthRequiredError('Sign-in state mismatch. Please try again.');
  const json = await postToken(
    new URLSearchParams({
      grant_type: 'authorization_code',
      code: code!,
      redirect_uri: redirectUri,
      client_id: clientId,
      code_verifier: verifier,
    }),
    deps,
  );
  saveToken(
    {
      accessToken: json.access_token,
      refreshToken: json.refresh_token ?? '',
      expiresAt: deps.now() + json.expires_in * 1000,
      scope: json.scope ?? '',
    },
    deps,
  );
  return true;
}

export function loadToken(deps: Pick<AuthDeps, 'store'> = defaultDeps()): TokenSet | null {
  try {
    const raw = deps.store.getItem(KEY_TOKEN);
    return raw ? (JSON.parse(raw) as TokenSet) : null;
  } catch {
    return null;
  }
}

export function saveToken(t: TokenSet, deps: Pick<AuthDeps, 'store'> = defaultDeps()) {
  deps.store.setItem(KEY_TOKEN, JSON.stringify(t));
}

export function logout(deps: Pick<AuthDeps, 'store'> = defaultDeps()) {
  deps.store.removeItem(KEY_TOKEN);
  deps.store.removeItem(KEY_PKCE);
}

export function isConnected(deps: Pick<AuthDeps, 'store'> = defaultDeps()) {
  return loadToken(deps) !== null;
}

/**
 * Supplies a valid access token, refreshing ~60s before expiry. Concurrent callers share
 * one in-flight refresh (Spotify rotates refresh tokens, so parallel refreshes would race).
 */
export class TokenProvider {
  private inflight: Promise<string> | null = null;
  private readonly clientId: string;
  private readonly deps: AuthDeps;

  constructor(clientId: string, deps: AuthDeps = defaultDeps()) {
    this.clientId = clientId;
    this.deps = deps;
  }

  async getAccessToken(forceRefresh = false): Promise<string> {
    const t = loadToken(this.deps);
    if (!t) throw new AuthRequiredError('Connect your Spotify account in Settings.');
    if (!forceRefresh && t.expiresAt - 60_000 > this.deps.now()) return t.accessToken;
    if (!this.inflight) {
      this.inflight = this.refresh(t).finally(() => {
        this.inflight = null;
      });
    }
    return this.inflight;
  }

  private async refresh(t: TokenSet): Promise<string> {
    if (!t.refreshToken) {
      logout(this.deps);
      throw new AuthRequiredError();
    }
    try {
      const json = await postToken(
        new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: t.refreshToken,
          client_id: this.clientId,
        }),
        this.deps,
      );
      const next: TokenSet = {
        accessToken: json.access_token,
        refreshToken: json.refresh_token ?? t.refreshToken,
        expiresAt: this.deps.now() + json.expires_in * 1000,
        scope: json.scope ?? t.scope,
      };
      saveToken(next, this.deps);
      return next.accessToken;
    } catch (e) {
      if (e instanceof AuthRequiredError) {
        logout(this.deps);
        throw new AuthRequiredError();
      }
      throw e;
    }
  }
}
