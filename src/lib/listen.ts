/** "Listen next": concrete things to press play on, shared by server and app. */

export type PickKind = 'artist' | 'album' | 'track';

export interface Pick {
  /** Stable id for "Not for me" and React keys. */
  key: string;
  kind: PickKind;
  artist: string;
  /** Album or track title (kind album/track). */
  title?: string;
  /** For an artist pick: a good album to start with. */
  startWith?: string;
  /** Exact Spotify link when known (otherwise the app opens a Spotify search). */
  spotifyUrl?: string;
  spotifyArtistId?: string;
  imageUrl?: string;
  mbid?: string;
  date?: string;
  /** Why this was picked, in plain words. */
  reason: string;
  genres: string[];
  /** Artist is already in the crate or your recent plays. */
  known?: boolean;
  /** 0..1 similarity, for "similar artists" lists. */
  match?: number;
}

export type ListenSectionId = 'pickup' | 'playing' | 'digs' | 'fresh';

export interface ListenSection {
  id: ListenSectionId;
  title: string;
  hint: string;
  picks: Pick[];
}

export interface ListenNext {
  /** Your genres, most-listened first. */
  genres: { name: string; weight: number }[];
  sections: ListenSection[];
  builtAt: string;
  /** The newest play this was built from: a newer play means it's out of date. */
  playsThrough?: string;
  /** True when the time limit cut the build short; it fills in on the next refresh. */
  partial?: boolean;
  /** Why a section is missing, e.g. Last.fm isn't set up. */
  notes?: string[];
}

export interface GenreListenNext {
  albums: Pick[];
  tracks: Pick[];
}

export const pickKey = (kind: PickKind, artist: string, title = '') =>
  `${kind}:${artist}|${title}`
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9:|]+/g, ' ')
    .trim();

/** Where "Play" goes: the exact Spotify link, or a Spotify search that finds it. */
export function playUrl(p: Pick) {
  if (p.spotifyUrl) return p.spotifyUrl;
  const q = p.kind === 'artist' ? (p.startWith ? `${p.artist} ${p.startWith}` : p.artist) : `${p.artist} ${p.title ?? ''}`;
  return `https://open.spotify.com/search/${encodeURIComponent(q.trim())}`;
}
