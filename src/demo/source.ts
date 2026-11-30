import type { MusicSource } from '../lib/source';
import type { ArtistInfo, NowPlaying, Play, Release } from '../lib/types';
import { DEMO_ARTISTS, demoArtistInfo, demoNowPlaying, demoPlays, demoReleases } from './data';

const delay = (ms = 250) => new Promise((r) => setTimeout(r, ms));

/** Mock listening history so the app can be explored without Spotify credentials. */
export class DemoSource implements MusicSource {
  readonly kind = 'demo' as const;
  private readonly latency: number;
  constructor(latency = 250) {
    this.latency = latency;
  }

  async getRecentlyPlayed(): Promise<Play[]> {
    await delay(this.latency);
    return demoPlays();
  }

  async getNowPlaying(): Promise<NowPlaying | null> {
    await delay(this.latency);
    return demoNowPlaying();
  }

  async searchArtists(query: string): Promise<ArtistInfo[]> {
    await delay(this.latency);
    const q = query.trim().toLocaleLowerCase();
    if (!q) return [];
    return DEMO_ARTISTS.filter(
      (a) => a.name.toLocaleLowerCase().includes(q) || a.genres.some((g) => g.includes(q)),
    ).map(demoArtistInfo);
  }

  async getArtist(id: string): Promise<ArtistInfo> {
    await delay(this.latency);
    const a = DEMO_ARTISTS.find((x) => x.id === id);
    if (!a) throw new Error('Artist not found');
    return demoArtistInfo(a);
  }

  async getArtistReleases(id: string): Promise<Release[]> {
    await delay(this.latency);
    const a = DEMO_ARTISTS.find((x) => x.id === id);
    if (!a) throw new Error('Artist not found');
    return demoReleases(a);
  }
}
