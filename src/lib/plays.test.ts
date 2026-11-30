import { groupPlays, isOffAlbum, listeningKind, MAX_LOGGED_PLAYS, mergePlays } from './plays';
import { freshDb, play, track } from '../test/helpers';

const albumCtx = (id: string) => ({ type: 'album', uri: `spotify:album:${id}` });

describe('listeningKind', () => {
  it('classifies album, playlist, artist, radio and null contexts', () => {
    expect(listeningKind(play('t', track('1', 'A'), albumCtx('A')))).toBe('album');
    expect(listeningKind(play('t', track('1', 'A'), albumCtx('B')))).toBe('other');
    expect(listeningKind(play('t', track('1', 'A'), { type: 'playlist', uri: 'spotify:playlist:x' }))).toBe('playlist');
    expect(listeningKind(play('t', track('1', 'A'), { type: 'playlist', uri: 'spotify:station:x' }))).toBe('other');
    expect(listeningKind(play('t', track('1', 'A'), { type: 'artist', uri: 'spotify:artist:x' }))).toBe('artist');
    expect(listeningKind(play('t', track('1', 'A'), null))).toBe('other');
    expect(isOffAlbum(play('t', track('1', 'A'), null))).toBe(true);
  });
});

describe('groupPlays', () => {
  it('collapses consecutive album-context plays into a session and leaves autoplay separate', () => {
    const plays = [
      play('10', track('x', 'Z', ['b']), null), // autoplay after the album
      play('09', track('3', 'A'), albumCtx('A')),
      play('08', track('2', 'A'), albumCtx('A')),
      play('07', track('1', 'A'), albumCtx('A')),
      play('06', track('p', 'P'), albumCtx('P')), // too short for a session
    ];
    const g = groupPlays(plays);
    expect(g.map((x) => x.kind)).toEqual(['single', 'album_session', 'single']);
    expect(g[1].kind === 'album_session' && g[1].plays).toHaveLength(3);
  });
});

describe('mergePlays', () => {
  it('dedupes by playedAt and caps the log', async () => {
    const db = freshDb();
    const p = (i: number) => play(new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(), track(String(i), 'A'), null);
    expect(await mergePlays(db, [p(1), p(2)])).toBe(2);
    expect(await mergePlays(db, [p(2), p(3)])).toBe(1);
    expect(await db.plays.count()).toBe(3);

    const many = Array.from({ length: MAX_LOGGED_PLAYS + 5 }, (_, i) => p(i + 10));
    await mergePlays(db, many);
    expect(await db.plays.count()).toBe(MAX_LOGGED_PLAYS);
    const oldest = await db.plays.orderBy('playedAt').first();
    expect(oldest!.track.id).toBe('15'); // 1,2,3 and 10–14 were the oldest 8
  });
});
