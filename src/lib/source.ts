import type { ArtistInfo, NowPlaying, Play, Release } from './types';

/**
 * Everything the UI needs from a music service. Implemented by the real Spotify client
 * and by the demo (mock) source, so the whole app runs without credentials.
 */
export interface MusicSource {
  readonly kind: 'spotify' | 'demo';
  getRecentlyPlayed(): Promise<Play[]>;
  getNowPlaying(): Promise<NowPlaying | null>;
  searchArtists(query: string): Promise<ArtistInfo[]>;
  getArtist(id: string): Promise<ArtistInfo>;
  getArtistReleases(id: string): Promise<Release[]>;
}
