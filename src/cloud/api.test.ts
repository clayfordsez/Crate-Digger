import { AuthRequiredError, NetworkError, RateLimitError, SpotifyError } from '../spotify/errors';
import { BadKeyError, CloudApi } from './api';

const respond = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status, headers })) as unknown as typeof fetch;

describe('CloudApi', () => {
  it('sends the app key as a bearer token to /server/api', async () => {
    const f = vi.fn(async () => new Response('{"crate":[],"releases":[]}', { status: 200 }));
    await new CloudApi('https://x.example/', 'secret-key', f as unknown as typeof fetch).crate();
    expect(f).toHaveBeenCalledWith('https://x.example/server/api/crate', expect.objectContaining({
      method: 'GET',
      headers: { Authorization: 'Bearer secret-key' },
    }));
  });

  it('maps backend errors to typed errors', async () => {
    await expect(new CloudApi('u', 'k', respond(401, { error: 'no' })).status()).rejects.toBeInstanceOf(BadKeyError);
    await expect(new CloudApi('u', 'k', respond(409, { code: 'spotify_auth_required', error: 'reconnect' })).tag()).rejects.toBeInstanceOf(AuthRequiredError);
    const rl = await new CloudApi('u', 'k', respond(429, {}, { 'Retry-After': '7' })).sync().catch((e) => e);
    expect(rl).toBeInstanceOf(RateLimitError);
    expect(rl.retryAfterSec).toBe(7);
    const other = await new CloudApi('u', 'k', respond(502, { error: 'Spotify down' })).search('x').catch((e) => e);
    expect(other).toBeInstanceOf(SpotifyError);
    expect(other.message).toBe('Spotify down');
    const net = vi.fn(async () => { throw new TypeError('offline'); }) as unknown as typeof fetch;
    await expect(new CloudApi('u', 'k', net).status()).rejects.toBeInstanceOf(NetworkError);
  });
});
