import { addToCrate, closedAt, queryCrate, removeFromCrate, setNotes, setReleaseExplored, setReleaseNotes, setStatus } from './crate';
import { freshDb } from '../test/helpers';
import type { CrateEntry, Release } from './types';

const artist = { id: 'art1', name: 'Velvet Marrow' };
const release: Release = { id: 'r1', name: 'Low Tide', kind: 'album', releaseDate: '2021-01-01', totalTracks: 10, spotifyUrl: 'x' };

describe('addToCrate', () => {
  it('adds a new artist with status To Explore and discovery context', async () => {
    const db = freshDb();
    const res = await addToCrate(db, {
      artist,
      origin: 'history',
      discovery: { trackName: 'Porchlight', albumName: 'Low Tide', albumImageUrl: 'img' },
    }, new Date('2026-01-02T00:00:00Z'));
    expect(res.result).toBe('added');
    const stored = await db.crate.get('art1');
    expect(stored).toMatchObject({
      status: 'to_explore',
      notes: '',
      addedAt: '2026-01-02T00:00:00.000Z',
      spotifyUrl: 'https://open.spotify.com/artist/art1',
      imageUrl: 'img', // falls back to album art when the artist has no image
      discovery: { trackName: 'Porchlight' },
    });
  });

  it('never creates duplicates — even for archived artists', async () => {
    const db = freshDb();
    await addToCrate(db, { artist, origin: 'history' });
    await setStatus(db, 'art1', 'archived');
    await setNotes(db, 'art1', 'meh');
    const again = await addToCrate(db, { artist: { ...artist, name: 'Renamed' }, origin: 'search' });
    expect(again.result).toBe('exists');
    expect(again.entry.status).toBe('archived');
    expect(await db.crate.count()).toBe(1);
    expect((await db.crate.get('art1'))?.notes).toBe('meh');
  });

  it('is safe against concurrent double taps', async () => {
    const db = freshDb();
    const results = await Promise.all([1, 2, 3].map(() => addToCrate(db, { artist, origin: 'history' })));
    expect(results.filter((r) => r.result === 'added')).toHaveLength(1);
    expect(await db.crate.count()).toBe(1);
  });
});

describe('setStatus', () => {
  it('records explored / archived timestamps', async () => {
    const db = freshDb();
    await addToCrate(db, { artist, origin: 'history' }, new Date('2026-01-01T00:00:00Z'));
    await setStatus(db, 'art1', 'explored', new Date('2026-02-01T00:00:00Z'));
    let e = (await db.crate.get('art1'))!;
    expect(e.exploredAt).toBe('2026-02-01T00:00:00.000Z');
    expect(closedAt(e)).toBe('2026-02-01T00:00:00.000Z');
    await setStatus(db, 'art1', 'archived', new Date('2026-03-01T00:00:00Z'));
    e = (await db.crate.get('art1'))!;
    expect(e.archivedAt).toBe('2026-03-01T00:00:00.000Z');
    expect(e.exploredAt).toBe('2026-02-01T00:00:00.000Z'); // history retained
  });

  it('throws for unknown artists', async () => {
    await expect(setStatus(freshDb(), 'nope', 'explored')).rejects.toThrow();
  });
});

describe('release progress', () => {
  it('toggles explored and keeps notes; removing the artist cascades', async () => {
    const db = freshDb();
    await addToCrate(db, { artist, origin: 'history' });
    await setReleaseNotes(db, 'art1', release, 'side B rules');
    await setReleaseExplored(db, 'art1', release, true);
    let p = (await db.releases.get('art1:r1'))!;
    expect(p).toMatchObject({ explored: true, notes: 'side B rules', name: 'Low Tide' });
    await setReleaseExplored(db, 'art1', release, false);
    p = (await db.releases.get('art1:r1'))!;
    expect(p.explored).toBe(false);
    expect(p.exploredAt).toBeUndefined();
    await removeFromCrate(db, 'art1');
    expect(await db.releases.count()).toBe(0);
    expect(await db.crate.count()).toBe(0);
  });
});

describe('queryCrate', () => {
  const mk = (id: string, name: string, status: CrateEntry['status'], addedAt: string, extra: Partial<CrateEntry> = {}): CrateEntry => ({
    artistId: id, name, status, addedAt, updatedAt: addedAt, statusChangedAt: addedAt, notes: '', origin: 'history', spotifyUrl: '', ...extra,
  });
  const list = [
    mk('1', 'beta band', 'to_explore', '2026-01-02', { notes: 'great horns' }),
    mk('2', 'Alpha', 'exploring', '2026-01-03', { discovery: { trackName: 'Night Bus' } }),
    mk('3', 'Gamma', 'archived', '2026-01-01', { updatedAt: '2026-05-01' }),
  ];

  it('filters by status', () => {
    expect(queryCrate(list, { statuses: ['archived'] }).map((e) => e.artistId)).toEqual(['3']);
  });
  it('searches names, notes and discovery track (all terms must match)', () => {
    expect(queryCrate(list, { text: 'horns' }).map((e) => e.artistId)).toEqual(['1']);
    expect(queryCrate(list, { text: 'night' }).map((e) => e.artistId)).toEqual(['2']);
    expect(queryCrate(list, { text: 'beta horns' }).map((e) => e.artistId)).toEqual(['1']);
    expect(queryCrate(list, { text: 'beta night' })).toEqual([]);
  });
  it('sorts', () => {
    expect(queryCrate(list, { sort: 'added_desc' }).map((e) => e.artistId)).toEqual(['2', '1', '3']);
    expect(queryCrate(list, { sort: 'added_asc' }).map((e) => e.artistId)).toEqual(['3', '1', '2']);
    expect(queryCrate(list, { sort: 'name' }).map((e) => e.artistId)).toEqual(['2', '1', '3']);
    expect(queryCrate(list, { sort: 'updated_desc' })[0].artistId).toBe('3');
  });
});
