export class SpotifyError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'SpotifyError';
    this.status = status;
  }
}

/** No usable session — the user needs to (re)connect Spotify. */
export class AuthRequiredError extends SpotifyError {
  constructor(message = 'Your Spotify session has ended. Reconnect in Settings.') {
    super(message, 401);
    this.name = 'AuthRequiredError';
  }
}

export class RateLimitError extends SpotifyError {
  readonly retryAfterSec: number;
  constructor(retryAfterSec: number) {
    super(`Spotify is rate-limiting requests. Try again in ${retryAfterSec}s.`, 429);
    this.name = 'RateLimitError';
    this.retryAfterSec = retryAfterSec;
  }
}

export class NetworkError extends SpotifyError {
  constructor(message = "Couldn't reach Spotify. Check your connection.") {
    super(message, 0);
    this.name = 'NetworkError';
  }
}

export function friendlyError(err: unknown): string {
  if (err instanceof SpotifyError) return err.message;
  if (err instanceof Error) return err.message;
  return 'Something went wrong.';
}
