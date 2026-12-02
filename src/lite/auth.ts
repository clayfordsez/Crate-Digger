/**
 * Spotify sign-in for Crate Digger Lite, entirely in the browser (Authorization Code with PKCE).
 * The friend's own Spotify developer app supplies the Client ID; PKCE needs no client secret, so
 * nothing secret ever leaves this device and no server is involved.
 */
import { AuthRequiredError, NetworkError } from '../spotify/errors';
import { getSpotifyClientId, safeGet, safeSet, setInvite, storageKey } from '../lib/settings';

export const SCOPES = 'user-read-recently-played user-read-currently-playing';
const AUTH_URL = 'https://accounts.spotify.com/authorize';
const TOKEN_URL = 'https://accounts.spotify.com/api/token';

const K_TOKENS = storageKey('spotifyTokens');
const K_VERIFIER = storageKey('pkceVerifier');
const K_STATE = storageKey('pkceState');

interface Tokens {
  access: string;
  refresh: string;
  /** Epoch ms. */
  expiresAt: number;
}

/**
 * The address Spotify sends people back to: must be added to their Spotify app exactly.
 * Names index.html because Catalyst only serves a sub-folder's page by its full file name.
 */
export function redirectUri() {
  return `${window.location.origin}${import.meta.env.BASE_URL}index.html`;
}

function loadTokens(): Tokens | null {
  try {
    const raw = safeGet(K_TOKENS);
    return raw ? (JSON.parse(raw) as Tokens) : null;
  } catch {
    return null;
  }
}
function saveTokens(t: Tokens | null) {
  safeSet(K_TOKENS, t ? JSON.stringify(t) : null);
}

export const isSignedIn = () => !!loadTokens();
export const signOut = () => saveTokens(null);

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

function randomString(bytes = 48) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return b64url(a);
}

/** Sends the browser to Spotify's sign-in page. */
export async function startSignIn() {
  const clientId = getSpotifyClientId();
  if (!clientId) throw new Error('Paste your Spotify Client ID first.');
  const verifier = randomString(48);
  const state = randomString(16);
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  safeSet(K_VERIFIER, verifier);
  safeSet(K_STATE, state);
  const p = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: redirectUri(),
    code_challenge_method: 'S256',
    code_challenge: challenge,
    scope: SCOPES,
    state,
  });
  window.location.assign(`${AUTH_URL}?${p}`);
}

/**
 * Finishes sign-in when Spotify sends the browser back with ?code=… (call once at start-up).
 * Returns 'connected', an error message, or null when this isn't a sign-in return.
 */
export async function finishSignIn(): Promise<'connected' | string | null> {
  const url = new URL(window.location.href);
  const code = url.searchParams.get('code');
  const error = url.searchParams.get('error');
  const state = url.searchParams.get('state');
  if (!code && !error) return null;
  // Clean the address bar whatever happens.
  url.searchParams.delete('code');
  url.searchParams.delete('error');
  url.searchParams.delete('state');
  window.history.replaceState(null, '', `${url.pathname}${url.search}#/settings`);
  if (error) return error === 'access_denied' ? 'Spotify sign-in was cancelled.' : `Spotify said: ${error}`;
  if (!state || state !== safeGet(K_STATE)) return 'That sign-in link expired. Try connecting again.';
  const verifier = safeGet(K_VERIFIER) ?? '';
  safeSet(K_VERIFIER, null);
  safeSet(K_STATE, null);
  try {
    const t = await tokenRequest({
      grant_type: 'authorization_code',
      code: code!,
      redirect_uri: redirectUri(),
      client_id: getSpotifyClientId(),
      code_verifier: verifier,
    });
    saveTokens(t);
    return 'connected';
  } catch (e) {
    return e instanceof Error ? e.message : 'Spotify sign-in failed.';
  }
}

async function tokenRequest(form: Record<string, string>, previousRefresh?: string): Promise<Tokens> {
  let res: Response;
  try {
    res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form),
    });
  } catch {
    throw new NetworkError();
  }
  const body = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  if (!res.ok || !body.access_token) {
    const why = body.error_description || body.error || `HTTP ${res.status}`;
    if (/redirect/i.test(why)) throw new Error(`Spotify rejected the redirect address. Add exactly ${redirectUri()} to your Spotify app.`);
    if (res.status === 400 || res.status === 401) throw new AuthRequiredError();
    throw new Error(`Spotify sign-in failed: ${why}`);
  }
  return {
    access: body.access_token,
    refresh: body.refresh_token ?? previousRefresh ?? '',
    expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000,
  };
}

let refreshing: Promise<string> | null = null;

/** A valid access token, refreshed when needed. Throws AuthRequiredError when sign-in is needed. */
export async function getToken(force = false): Promise<string> {
  const t = loadTokens();
  if (!t) throw new AuthRequiredError();
  if (!force && t.expiresAt - Date.now() > 60_000) return t.access;
  refreshing ??= (async () => {
    try {
      const n = await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh, client_id: getSpotifyClientId() }, t.refresh);
      saveTokens(n);
      return n.access;
    } catch (e) {
      if (e instanceof AuthRequiredError) saveTokens(null);
      throw e;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

let signInResult: string | null = null;
/** The outcome of a sign-in that just finished, once (for Settings to show). */
export function takeSignInResult() {
  const r = signInResult;
  signInResult = null;
  return r;
}

/** Start-up work for Lite: store an invite from the share link and finish a Spotify sign-in. */
export async function bootLite() {
  const url = new URL(window.location.href);
  const invite = url.searchParams.get('invite');
  if (invite) {
    setInvite(invite);
    url.searchParams.delete('invite');
    window.history.replaceState(null, '', `${url.pathname}${url.search}${isSignedIn() ? url.hash : '#/settings'}`);
  }
  signInResult = await finishSignIn();
}
