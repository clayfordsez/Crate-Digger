import { exportBackup, importBackup, parseBackup } from './backup';
import { addToCrate, setNotes, setReleaseExplored } from './crate';
import { freshDb } from '../test/helpers';

describe('backup', () => {
  it('round-trips and merges newest-wins', async () => {
    const a = freshDb();
    await addToCrate(a, { artist: { id: 'x', name: 'X' }, origin: 'search' }, new Date('2026-01-01'));
    await setReleaseExplored(a, 'x', { id: 'r', name: 'R', kind: 'album', releaseDate: '2020', totalTracks: 1, spotifyUrl: '' }, true);
    const backup = parseBackup(JSON.parse(JSON.stringify(await exportBackup(a))));

    const b = freshDb();
    await addToCrate(b, { artist: { id: 'x', name: 'X' }, origin: 'search' }, new Date('2025-01-01'));
    await setNotes(b, 'x', 'older note', new Date('2025-06-01'));
    const r = await importBackup(b, backup);
    expect(r).toEqual({ artists: 1, releases: 1 });
    expect((await b.crate.get('x'))!.notes).toBe('');

    await setNotes(b, 'x', 'newest note', new Date('2027-01-01'));
    await importBackup(b, backup);
    expect((await b.crate.get('x'))!.notes).toBe('newest note');
  });

  it('rejects non-backups', () => {
    expect(() => parseBackup({ hello: 1 })).toThrow(/not a Crate Digger backup/);
    expect(() => parseBackup({ app: 'crate-digger', version: 1, crate: [{}], releases: [] })).toThrow(/malformed/);
  });
});
