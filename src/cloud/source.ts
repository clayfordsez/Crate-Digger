import type { MusicSource } from '../lib/source';
import type { Play } from '../lib/types';
import { RateLimitError } from '../spotify/errors';
import type { CloudApi } from './api';

export const PLAYS_PAGE = 200;

/**
 * Music source backed by the cloud backend. "Recently played" here means the server's
 * accumulated history (polled every 15 minutes), not just Spotify's last 50.
 */
export class CloudSource implements MusicSource {
  readonly kind = 'spotify' as const;
  readonly api: CloudApi;
  constructor(api: CloudApi) {
    this.api = api;
  }

  async getRecentlyPlayed(): Promise<Play[]> {
    try {
      // Pull anything since the last scheduled poll.
      await this.api.sync();
    } catch (e) {
      // A rate limit shouldn't hide the history we already have.
      if (!(e instanceof RateLimitError)) throw e;
    }
    return (await this.api.plays({ limit: PLAYS_PAGE })).plays;
  }

  getNowPlaying = () => this.api.nowPlaying();
  searchArtists = (q: string) => (q.trim() ? this.api.search(q.trim()) : Promise.resolve([]));
  getArtist = (id: string) => this.api.artist(id);
  getArtistReleases = (id: string) => this.api.releases(id);
}
