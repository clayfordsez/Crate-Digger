import type { CrateDB } from './db';
import type { Play } from './types';

/** Recently-played only exposes the last 50 plays, so we keep a local log that grows over time. */
export const MAX_LOGGED_PLAYS = 3000;

export async function mergePlays(db: CrateDB, plays: Play[]): Promise<number> {
  if (!plays.length) return 0;
  const before = await db.plays.count();
  await db.plays.bulkPut(plays);
  const after = await db.plays.count();
  if (after > MAX_LOGGED_PLAYS) {
    const excess = await db.plays.orderBy('playedAt').limit(after - MAX_LOGGED_PLAYS).primaryKeys();
    await db.plays.bulkDelete(excess);
  }
  return after - before;
}

/**
 * How a play relates to deliberate listening.
 *
 * Spotify's API has NO flag for "autoplay"/"recommendation". The closest signal is `context`:
 *  - album: the play came from that album's own context → deliberate album listening.
 *  - anything else (playlist, artist page, null, radio/station URIs) → "off-album".
 * Autoplay after an album ends typically shows up as a context that isn't that album
 * (frequently null), so "off-album" is a useful, but imperfect, discovery hint.
 */
export type ListeningKind = 'album' | 'playlist' | 'artist' | 'other';

export function listeningKind(play: Pick<Play, 'context' | 'track'>): ListeningKind {
  const c = play.context;
  if (!c) return 'other';
  if (c.type === 'album') {
    return c.uri === `spotify:album:${play.track.album.id}` ? 'album' : 'other';
  }
  if (c.type === 'playlist') return c.uri.includes(':station:') ? 'other' : 'playlist';
  if (c.type === 'artist') return 'artist';
  return 'other';
}

export function isOffAlbum(play: Pick<Play, 'context' | 'track'>) {
  return listeningKind(play) !== 'album';
}

export type PlayGroup =
  | { kind: 'album_session'; albumId: string; plays: Play[] }
  | { kind: 'single'; play: Play };

/**
 * Collapse consecutive plays of the same album (in that album's context) into one
 * "album session". Full-album listening then takes one row and the off-album tracks
 * that follow — the likely autoplay discoveries — stand out individually.
 * Input must be newest-first.
 */
export function groupPlays(plays: Play[], minSession = 3): PlayGroup[] {
  const out: PlayGroup[] = [];
  let i = 0;
  while (i < plays.length) {
    const p = plays[i];
    if (listeningKind(p) === 'album') {
      let j = i + 1;
      while (
        j < plays.length &&
        plays[j].track.album.id === p.track.album.id &&
        listeningKind(plays[j]) === 'album'
      )
        j++;
      if (j - i >= minSession) {
        out.push({ kind: 'album_session', albumId: p.track.album.id, plays: plays.slice(i, j) });
        i = j;
        continue;
      }
    }
    out.push({ kind: 'single', play: p });
    i++;
  }
  return out;
}
