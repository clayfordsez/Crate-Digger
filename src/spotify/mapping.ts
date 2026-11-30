import type { ArtistInfo, NowPlaying, Play, PlayContext, Release, ReleaseKind, TrackInfo } from '../lib/types';

/* Minimal shapes of the Spotify JSON we consume. Fields Spotify removed for Development
 * Mode apps in 2026 (popularity, followers, genres, label...) are optional and never required. */
export interface SpImage { url: string; width?: number | null; height?: number | null }
export interface SpSimpleArtist { id: string; name: string; external_urls?: { spotify?: string } }
export interface SpArtist extends SpSimpleArtist {
  images?: SpImage[];
  genres?: string[];
  followers?: { total?: number };
}
export interface SpSimpleAlbum {
  id: string;
  name: string;
  album_type?: string;
  album_group?: string;
  total_tracks?: number;
  release_date?: string;
  images?: SpImage[];
  external_urls?: { spotify?: string };
}
export interface SpTrack {
  id: string | null;
  name: string;
  type?: string;
  duration_ms?: number;
  is_local?: boolean;
  external_urls?: { spotify?: string };
  artists: SpSimpleArtist[];
  album: SpSimpleAlbum;
}
export interface SpContext { type: string; uri: string }
export interface SpPlayHistory { track: SpTrack; played_at: string; context: SpContext | null }
export interface SpPaging<T> { items: T[]; next: string | null; total?: number }

/** Pick the smallest image that is at least `min` px wide (falls back to the largest). */
export function pickImage(images: SpImage[] | undefined, min = 300): string | undefined {
  if (!images?.length) return undefined;
  const sorted = [...images].sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
  return (sorted.find((i) => (i.width ?? 0) >= min) ?? sorted[sorted.length - 1]).url;
}

export function mapTrack(t: SpTrack): TrackInfo | null {
  // Local files and podcast episodes have no artist page to dig into.
  if (!t || !t.id || t.is_local || (t.type && t.type !== 'track')) return null;
  return {
    id: t.id,
    name: t.name,
    durationMs: t.duration_ms ?? 0,
    spotifyUrl: t.external_urls?.spotify,
    artists: (t.artists ?? []).filter((a) => a.id).map((a) => ({ id: a.id, name: a.name })),
    album: {
      id: t.album?.id,
      name: t.album?.name,
      imageUrl: pickImage(t.album?.images),
      spotifyUrl: t.album?.external_urls?.spotify,
    },
  };
}

function mapContext(c: SpContext | null | undefined): PlayContext | null {
  return c && c.type && c.uri ? { type: c.type, uri: c.uri } : null;
}

export function mapPlayHistory(items: SpPlayHistory[]): Play[] {
  const out: Play[] = [];
  for (const it of items ?? []) {
    const track = mapTrack(it.track);
    if (track) out.push({ playedAt: it.played_at, track, context: mapContext(it.context) });
  }
  return out;
}

export function mapNowPlaying(
  json: { is_playing?: boolean; progress_ms?: number | null; item?: SpTrack | null; context?: SpContext | null } | null,
): NowPlaying | null {
  if (!json?.item) return null;
  const track = mapTrack(json.item);
  if (!track) return null;
  return {
    isPlaying: !!json.is_playing,
    progressMs: json.progress_ms ?? 0,
    track,
    context: mapContext(json.context),
  };
}

export function mapArtist(a: SpArtist): ArtistInfo {
  return {
    id: a.id,
    name: a.name,
    imageUrl: pickImage(a.images, 300),
    spotifyUrl: a.external_urls?.spotify ?? `https://open.spotify.com/artist/${a.id}`,
    genres: a.genres?.length ? a.genres : undefined,
    followers: a.followers?.total ?? undefined,
  };
}

/**
 * Spotify has no "EP" album_type: EPs are returned as "single". Following Spotify's own
 * release rules (singles: 1–3 tracks, EPs: 4–6), a "single" with 4+ tracks is shown as an EP.
 */
export function classifyRelease(albumType?: string, albumGroup?: string, totalTracks = 0): ReleaseKind {
  if (albumGroup === 'appears_on') return 'appears_on';
  if (albumType === 'compilation' || albumGroup === 'compilation') return 'compilation';
  if (albumType === 'single') return totalTracks >= 4 ? 'ep' : 'single';
  return 'album';
}

export function mapRelease(a: SpSimpleAlbum): Release {
  return {
    id: a.id,
    name: a.name,
    kind: classifyRelease(a.album_type, a.album_group, a.total_tracks ?? 0),
    releaseDate: a.release_date ?? '',
    totalTracks: a.total_tracks ?? 0,
    imageUrl: pickImage(a.images, 300),
    spotifyUrl: a.external_urls?.spotify ?? `https://open.spotify.com/album/${a.id}`,
  };
}

/** Spotify often lists the same release several times (regional/explicit editions). */
export function dedupeReleases(releases: Release[]): Release[] {
  const seen = new Map<string, Release>();
  for (const r of releases) {
    const key = `${r.kind}|${r.name.trim().toLocaleLowerCase()}|${r.releaseDate.slice(0, 4)}`;
    const prev = seen.get(key);
    if (!prev || r.totalTracks > prev.totalTracks) seen.set(key, r);
  }
  return [...seen.values()].sort((a, b) => b.releaseDate.localeCompare(a.releaseDate));
}
