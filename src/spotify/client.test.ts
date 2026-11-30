import { SpotifyClient } from './client';
import { AuthRequiredError, NetworkError, RateLimitError, SpotifyError } from './errors';
import { jsonResponse } from '../test/helpers';

function setup(responses: (Response | Error)[]) {
  const fetch = vi.fn(async () => {
    const next = responses.shift();
    if (!next) throw new Error('no more responses');
    if (next instanceof Error) throw next;
    return next;
  });
  const getToken = vi.fn(async (force?: boolean) => (force ? 'fresh' : 'tok'));
  const sleep = vi.fn(async () => {});
  return { client: new SpotifyClient({ fetch: fetch as unknown as typeof globalThis.fetch, getToken, sleep }), fetch, getToken, sleep };
}

describe('SpotifyClient', () => {
  it('sends the bearer token and parses JSON', async () => {
    const { client, fetch } = setup([jsonResponse({ ok: 1 })]);
    expect(await client.get('/me')).toEqual({ ok: 1 });
    expect(fetch).toHaveBeenCalledWith('https://api.spotify.com/v1/me', { headers: { Authorization: 'Bearer tok' } });
  });

  it('returns null for 204 (nothing playing)', async () => {
    const { client } = setup([new Response(null, { status: 204 })]);
    expect(await client.get('/me/player/currently-playing')).toBeNull();
  });

  it('refreshes once on 401 and retries', async () => {
    const { client, getToken } = setup([jsonResponse({}, 401), jsonResponse({ ok: 2 })]);
    expect(await client.get('/x')).toEqual({ ok: 2 });
    expect(getToken).toHaveBeenCalledWith(true);
  });

  it('gives up with AuthRequiredError on a second 401', async () => {
    const { client } = setup([jsonResponse({}, 401), jsonResponse({}, 401)]);
    await expect(client.get('/x')).rejects.toBeInstanceOf(AuthRequiredError);
  });

  it('waits out short Retry-After on 429', async () => {
    const { client, sleep } = setup([jsonResponse({}, 429, { 'Retry-After': '2' }), jsonResponse({ ok: 3 })]);
    expect(await client.get('/x')).toEqual({ ok: 3 });
    expect(sleep).toHaveBeenCalledWith(2000);
  });

  it('surfaces long rate limits as RateLimitError', async () => {
    const { client } = setup([jsonResponse({}, 429, { 'Retry-After': '120' })]);
    const err = (await client.get('/x').catch((e: unknown) => e)) as RateLimitError;
    expect(err).toBeInstanceOf(RateLimitError);
    expect(err.retryAfterSec).toBe(120);
  });

  it('retries a 5xx once', async () => {
    const { client } = setup([jsonResponse({}, 503), jsonResponse({ ok: 4 })]);
    expect(await client.get('/x')).toEqual({ ok: 4 });
  });

  it('explains 403s in Development Mode', async () => {
    const { client } = setup([jsonResponse({ error: { status: 403, message: 'Forbidden' } }, 403)]);
    const err = (await client.get('/x').catch((e: unknown) => e)) as RateLimitError;
    expect(err).toBeInstanceOf(SpotifyError);
    expect(err.message).toMatch(/User Management/);
  });

  it('maps fetch failures to NetworkError', async () => {
    const { client } = setup([new TypeError('Failed to fetch')]);
    await expect(client.get('/x')).rejects.toBeInstanceOf(NetworkError);
  });
});
