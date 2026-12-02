import type { GenreListenNext } from './listen';
/**
 * Shared types and helpers for genre discovery ("Dig into this genre").
 *
 * The backend assembles a GenrePage from open sources:
 *   - Wikipedia genre infoboxes → lineage (origins, offshoots)
 *   - MusicBrainz tags + ListenBrainz listener counts → essentials, new releases
 *   - ListenBrainz similar artists → kindred spirits
 *   - Discogs styles (collectors' have counts) → essentials, new releases
 */

export type DiscoverSource = 'musicbrainz' | 'listenbrainz' | 'discogs' | 'wikipedia' | 'lastfm' | 'bandcamp';

export const SOURCE_LABEL: Record<DiscoverSource, string> = {
  musicbrainz: 'MusicBrainz',
  listenbrainz: 'ListenBrainz',
  discogs: 'Discogs',
  wikipedia: 'Wikipedia',
  lastfm: 'Last.fm',
  bandcamp: 'Bandcamp',
};

export interface DiscoveredArtist {
  name: string;
  mbid?: string;
  /** ISO 3166-1 alpha-2, e.g. "GB". */
  country?: string;
  /** Short MusicBrainz disambiguation, e.g. "UK dub sound system". */
  comment?: string;
  /** Known Spotify artist id (from MusicBrainz links), when available. */
  spotifyId?: string;
  /** Distinct listeners on ListenBrainz. */
  listeners?: number;
  /** Discogs collectors who own releases of theirs in this style. */
  collectors?: number;
  /** Why this artist is listed, e.g. "Tagged dub by 3 people". */
  reason?: string;
  sources: DiscoverSource[];
}

export interface DiscoveredRelease {
  title: string;
  artist: string;
  artistMbid?: string;
  /** YYYY, YYYY-MM or YYYY-MM-DD. */
  date?: string;
  kind?: string;
  collectors?: number;
  sources: DiscoverSource[];
}

export interface Lineage {
  /** Wikipedia article title. */
  title: string;
  url: string;
  summary?: string;
  origins: string[];
  derivatives: string[];
  subgenres: string[];
  fusions: string[];
}

export interface GenrePage {
  genre: string;
  country?: string;
  /** Countries most represented among the essentials, for filter chips. */
  countries: string[];
  lineage: Lineage | null;
  essentials: DiscoveredArtist[];
  kindred: DiscoveredArtist[];
  /** The artist kindred spirits were computed from. */
  kindredOf?: string;
  newReleases: DiscoveredRelease[];
  /** Sources that failed this time (the page is still useful without them). */
  unavailable: DiscoverSource[];
  /** Essential albums and songs to press play on (Last.fm). */
  listenNext?: GenreListenNext;
  fetchedAt: string;
}

export interface ArtistGenres {
  /** The artist as found on MusicBrainz, if found. */
  artist?: { mbid: string; name: string; country?: string; comment?: string };
  /** Strongest first. `sources` says who tagged it ('spotify' = Spotify's own genre list). */
  genres: { name: string; score: number; sources: (DiscoverSource | 'spotify')[] }[];
}

/** Lowercase, trimmed, single-spaced: the key used for genres everywhere. */
export const normalizeGenre = (g: string) => g.trim().toLowerCase().replace(/\s+/g, ' ');

/** Comparable artist name: case, accents, punctuation and Discogs "(2)" suffixes ignored. */
export function artistKey(name: string) {
  return name
    .replace(/\s*\(\d+\)$/, '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/^the /, '')
    .trim();
}

const enc = encodeURIComponent;
export const allMusicSearchUrl = (q: string) => `https://www.allmusic.com/search/all/${enc(q)}`;
export const rymGenreSearchUrl = (q: string) => `https://rateyourmusic.com/search?searchtype=g&searchterm=${enc(q)}`;
export const spotifySearchUrl = (q: string) => `https://open.spotify.com/search/${enc(q)}`;

const REGION = typeof Intl !== 'undefined' && 'DisplayNames' in Intl ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;
export function countryName(code: string) {
  if (code === 'GB') return 'UK';
  if (code === 'US') return 'US';
  try {
    return REGION?.of(code) ?? code;
  } catch {
    return code;
  }
}
