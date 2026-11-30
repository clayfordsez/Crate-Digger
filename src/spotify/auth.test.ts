// @vitest-environment node
import { createHash } from 'node:crypto';
import { buildAuthorizeUrl, codeChallenge, randomString, completeLogin, loadToken, saveToken, SCOPES, TokenProvider } from './auth';
import { AuthRequiredError } from './errors';
import { jsonResponse, memoryStore } from '../test/helpers';

describe('PKCE', () => {
  it('computes the S256 challenge as unpadded base64url(SHA-256(verifier))', async () => {
    for (const verifier of ['abc', randomString(64), randomString(128)]) {
      const expected = createHash('sha256').update(verifier).digest('base64url');
      expect(await codeChallenge(verifier)).toBe(expected);
    }
  });

  it('generates verifiers from the RFC 7636 unreserved alphabet', () => {
    expect(randomString(64)).toMatch(/^[A-Za-z0-9\-._~]{64}$/);
  });

  it('builds an authorize URL with read-only scopes only', async () => {
    const store = memoryStore();
    const url = new URL(await buildAuthorizeUrl('cid', 'http://127.0.0.1:5173/', { store }));
    expect(url.origin + url.pathname).toBe('https://accounts.spotify.com/authorize');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('scope')).toBe(SCOPES.join(' '));
    expect(SCOPES.every((s) => s.startsWith('user-read-'))).toBe(true);
    expect(SCOPES.some((s) => /modify|follow/.test(s))).toBe(false);
    expect(JSON.parse(store.getItem('cd.pkce')!).state).toBe(url.searchParams.get('state'));
  });
});

describe('completeLogin', () => {
  async function pending(store: ReturnType<typeof memoryStore>) {
    const url = new URL(await buildAuthorizeUrl('cid', 'http://127.0.0.1:5173/', { store }));
    return url.searchParams.get('state')!;
  }

  it('exchanges the code and stores tokens', async () => {
    const store = memoryStore();
    const state = await pending(store);
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      const body = new URLSearchParams(init.body as string);
      expect(body.get('grant_type')).toBe('authorization_code');
      expect(body.get('code_verifier')).toHaveLength(64);
      expect(body.get('client_secret')).toBeNull();
      return jsonResponse({ access_token: 'at', refresh_token: 'rt', expires_in: 3600, scope: 'user-read-recently-played' });
    });
    const ok = await completeLogin(`?code=abc&state=${state}`, 'cid', {
      fetch: fetch as unknown as typeof globalThis.fetch,
      store,
      now: () => 1000,
    });
    expect(ok).toBe(true);
    expect(loadToken({ store })).toMatchObject({ accessToken: 'at', refreshToken: 'rt', expiresAt: 3_601_000 });
    expect(store.getItem('cd.pkce')).toBeNull();
  });

  it('rejects a state mismatch', async () => {
    const store = memoryStore();
    await pending(store);
    await expect(
      completeLogin('?code=abc&state=evil', 'cid', { fetch: vi.fn() as unknown as typeof fetch, store, now: () => 0 }),
    ).rejects.toBeInstanceOf(AuthRequiredError);
  });

  it('reports a declined consent', async () => {
    const store = memoryStore();
    await expect(
      completeLogin('?error=access_denied', 'cid', { fetch: vi.fn() as unknown as typeof fetch, store, now: () => 0 }),
    ).rejects.toThrow(/declined/);
  });

  it('ignores normal page loads', async () => {
    expect(await completeLogin('', 'cid', { fetch: vi.fn() as unknown as typeof fetch, store: memoryStore(), now: () => 0 })).toBe(false);
  });
});

describe('TokenProvider', () => {
  it('returns a valid token without refreshing', async () => {
    const store = memoryStore();
    saveToken({ accessToken: 'a', refreshToken: 'r', expiresAt: 10_000_000, scope: '' }, { store });
    const fetch = vi.fn();
    const tp = new TokenProvider('cid', { fetch: fetch as unknown as typeof globalThis.fetch, store, now: () => 0 });
    expect(await tp.getAccessToken()).toBe('a');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refreshes near expiry, once for concurrent callers, and stores the rotated refresh token', async () => {
    const store = memoryStore();
    saveToken({ accessToken: 'old', refreshToken: 'r1', expiresAt: 30_000, scope: 's' }, { store });
    const fetch = vi.fn(async () => jsonResponse({ access_token: 'new', refresh_token: 'r2', expires_in: 3600 }));
    const tp = new TokenProvider('cid', { fetch: fetch as unknown as typeof globalThis.fetch, store, now: () => 0 });
    const [a, b] = await Promise.all([tp.getAccessToken(), tp.getAccessToken()]);
    expect([a, b]).toEqual(['new', 'new']);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(loadToken({ store })).toMatchObject({ refreshToken: 'r2', scope: 's' });
  });

  it('logs out when the refresh token is revoked', async () => {
    const store = memoryStore();
    saveToken({ accessToken: 'old', refreshToken: 'r1', expiresAt: 0, scope: '' }, { store });
    const fetch = vi.fn(async () => jsonResponse({ error: 'invalid_grant' }, 400));
    const tp = new TokenProvider('cid', { fetch: fetch as unknown as typeof globalThis.fetch, store, now: () => 0 });
    await expect(tp.getAccessToken()).rejects.toBeInstanceOf(AuthRequiredError);
    expect(loadToken({ store })).toBeNull();
  });

  it('requires a session', async () => {
    const tp = new TokenProvider('cid', { fetch: vi.fn() as unknown as typeof fetch, store: memoryStore(), now: () => 0 });
    await expect(tp.getAccessToken()).rejects.toBeInstanceOf(AuthRequiredError);
  });
});
