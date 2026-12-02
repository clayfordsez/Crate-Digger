/** Discovery status of an artist in the Crate. */
export type Status = 'to_explore' | 'exploring' | 'explored' | 'archived';

export const STATUSES: Status[] = ['to_explore', 'exploring', 'explored', 'archived'];

export const STATUS_LABEL: Record<Status, string> = {
  to_explore: 'To Explore',
  exploring: 'Exploring',
  explored: 'Explored',
  archived: 'Archived',
};

export interface ArtistRef {
  id: string;
  name: string;
}

export interface AlbumRef {
  id: string;
  name: string;
  imageUrl?: string;
  spotifyUrl?: string;
}

/** Where Spotify says a track was played from. Often null (see README: "Autoplay detection"). */
export interface PlayContext {
  type: string;
  uri: string;
}

export interface TrackInfo {
  id: string;
  name: string;
  durationMs: number;
  spotifyUrl?: string;
  artists: ArtistRef[];
  album: AlbumRef;
}

/** One entry from the listening history. `playedAt` is ISO-8601 and unique per play. */
export interface Play {
  playedAt: string;
  track: TrackInfo;
  context: PlayContext | null;
}

export interface NowPlaying {
  isPlaying: boolean;
  progressMs: number;
  track: TrackInfo;
  context: PlayContext | null;
}

export interface ArtistInfo {
  id: string;
  name: string;
  imageUrl?: string;
  spotifyUrl: string;
  /** May be absent: Spotify stopped returning genres/followers for Development Mode apps in 2026. */
  genres?: string[];
  followers?: number;
}

export type ReleaseKind = 'album' | 'ep' | 'single' | 'compilation' | 'appears_on';

export const RELEASE_KIND_LABEL: Record<ReleaseKind, string> = {
  album: 'Studio Albums',
  ep: 'EPs',
  single: 'Singles',
  compilation: 'Compilations',
  appears_on: 'Appears On',
};

export interface Release {
  id: string;
  name: string;
  kind: ReleaseKind;
  releaseDate: string;
  totalTracks: number;
  imageUrl?: string;
  spotifyUrl: string;
}

export interface Discovery {
  trackId?: string;
  trackName?: string;
  albumId?: string;
  albumName?: string;
  albumImageUrl?: string;
  playedAt?: string;
}

export type Origin = 'history' | 'now_playing' | 'search' | 'widget' | 'genre';

/** An artist saved to the Crate. Primary key: artistId (guarantees no duplicates). */
export interface CrateEntry {
  artistId: string;
  name: string;
  imageUrl?: string;
  spotifyUrl: string;
  genres?: string[];
  status: Status;
  notes: string;
  origin: Origin;
  discovery?: Discovery;
  /** How it was found through genre discovery, e.g. "via UK dub → essentials (from Kingston Express)". */
  via?: string;
  addedAt: string;
  updatedAt: string;
  statusChangedAt: string;
  exploredAt?: string;
  archivedAt?: string;
}

/** Per-release exploration progress & notes. Primary key: `${artistId}:${releaseId}`. */
export interface ReleaseProgress {
  key: string;
  artistId: string;
  releaseId: string;
  name: string;
  kind: ReleaseKind;
  releaseDate: string;
  imageUrl?: string;
  explored: boolean;
  exploredAt?: string;
  notes: string;
  updatedAt: string;
}

/** Cached artist page data so the exploration view works offline and spares API calls. */
export interface ArtistCache {
  artistId: string;
  artist: ArtistInfo;
  releases: Release[];
  fetchedAt: string;
}
