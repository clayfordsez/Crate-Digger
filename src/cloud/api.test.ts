import { AuthRequiredError, NetworkError, RateLimitError, SpotifyError } from '../spotify/errors';
import { BadKeyError, CloudApi } from './api';

const respond = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status, headers })) as unknown as typeof fetch;

describe('CloudApi', () => {
  it('sends the app key in X-App-Key to /server/api', async () => {
    const f = vi.fn(async () => new Response('{"crate":[],"releases":[]}', { status: 200 }));
    await new CloudApi('https://x.example/', 'secret-key', f as unknown as typeof fetch).crate();
    expect(f).toHaveBeenCalledWith('https://x.example/server/api/crate', expect.objectContaining({
      method: 'GET',
      headers: { 'X-App-Key': 'secret-key' },
      signal: expect.any(AbortSignal),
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

  const hanging = () => vi.fn((_u: string, init: RequestInit) => new Promise<Response>((_, reject) => {
    init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  })) as unknown as ReturnType<typeof vi.fn> & typeof fetch;

  it('retries a slow read once, then gives up', async () => {
    vi.useFakeTimers();
    try {
      const hang = hanging();
      const p = new CloudApi('u', 'k', hang).status().catch((e) => e);
      await vi.advanceTimersByTimeAsync(12_000);
      expect(hang).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(await p).toBeInstanceOf(NetworkError);
    } finally {
      vi.useRealTimers();
    }
  });

  it('succeeds when the retry is answered', async () => {
    vi.useFakeTimers();
    try {
      let calls = 0;
      const f = vi.fn((u: string, init: RequestInit) =>
        ++calls === 1 ? hanging()(u, init) : Promise.resolve(new Response('{"connected":true}', { status: 200 })),
      ) as unknown as typeof fetch;
      const p = new CloudApi('u', 'k', f).status();
      await vi.advanceTimersByTimeAsync(12_000);
      expect(await p).toEqual({ connected: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not resend a write that might have been applied', async () => {
    vi.useFakeTimers();
    try {
      const hang = hanging();
      const p = new CloudApi('u', 'k', hang).tag().catch((e) => e);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(await p).toBeInstanceOf(NetworkError);
      expect(hang).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
