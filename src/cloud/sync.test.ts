import { addToCrate, removeFromCrate, setNotes, setReleaseExplored, setStatus } from '../lib/crate';
import type { CrateEntry, ReleaseProgress } from '../lib/types';
import { NetworkError, SpotifyError } from '../spotify/errors';
import { freshDb } from '../test/helpers';
import type { CloudApi } from './api';
import { flushOutbox, pullCrate, syncNow } from './sync';

/** In-memory stand-in for the backend with the same newest-wins rules. */
function fakeServer() {
  const crate = new Map<string, CrateEntry>();
  const releases = new Map<string, ReleaseProgress>();
  const calls: string[] = [];
  let offline = false;
  const guard = () => {
    if (offline) throw new NetworkError();
  };
  const api = {
    putCrate: async (e: CrateEntry) => {
      guard();
      calls.push(`put ${e.artistId}`);
      const cur = crate.get(e.artistId);
      if (cur && cur.updatedAt > e.updatedAt) return { applied: false, entry: cur };
      crate.set(e.artistId, e);
      return { applied: true, entry: e };
    },
    deleteCrate: async (id: string) => {
      guard();
      calls.push(`delete ${id}`);
      crate.delete(id);
      for (const k of releases.keys()) if (k.startsWith(`${id}:`)) releases.delete(k);
      return { ok: true };
    },
    putRelease: async (r: ReleaseProgress) => {
      guard();
      releases.set(r.key, r);
      return { applied: true, release: r };
    },
    crate: async () => {
      guard();
      return { crate: [...crate.values()], releases: [...releases.values()] };
    },
  };
  return {
    api: api as unknown as CloudApi,
    crate,
    releases,
    calls,
    setOffline: (v: boolean) => (offline = v),
  };
}

const artist = { id: 'a1', name: 'Velvet Marrow' };

describe('cloud sync', () => {
  it('queues nothing when sync is disabled (demo / local)', async () => {
    const db = freshDb();
    await addToCrate(db, { artist, origin: 'history' });
    expect(await db.outbox.count()).toBe(0);
  });

  it('pushes queued adds, edits, release marks and deletes in order', async () => {
    const db = freshDb();
    db.syncEnabled = true;
    const server = fakeServer();
    await addToCrate(db, { artist, origin: 'history' });
    await setStatus(db, 'a1', 'exploring');
    await setNotes(db, 'a1', 'great');
    await setReleaseExplored(db, 'a1', { id: 'r1', name: 'R', kind: 'album', releaseDate: '2020', totalTracks: 1, spotifyUrl: '' }, true);
    expect(await db.outbox.count()).toBe(4);

    await flushOutbox(db, server.api);
    expect(await db.outbox.count()).toBe(0);
    expect(server.crate.get('a1')).toMatchObject({ status: 'exploring', notes: 'great' });
    expect(server.releases.get('a1:r1')?.explored).toBe(true);

    await removeFromCrate(db, 'a1');
    await flushOutbox(db, server.api);
    expect(server.crate.size).toBe(0);
    expect(server.calls.at(-1)).toBe('delete a1');
  });

  it('keeps changes queued while offline and sends them later', async () => {
    const db = freshDb();
    db.syncEnabled = true;
    const server = fakeServer();
    server.setOffline(true);
    await addToCrate(db, { artist, origin: 'history' });
    const r = await syncNow(db, server.api);
    expect(r.error).toBeInstanceOf(NetworkError);
    expect(await db.outbox.count()).toBe(1);
    server.setOffline(false);
    expect((await syncNow(db, server.api)).pulled).toBe(true);
    expect(server.crate.has('a1')).toBe(true);
    expect(await db.outbox.count()).toBe(0);
  });

  it('adopts the server copy when it is newer', async () => {
    const db = freshDb();
    db.syncEnabled = true;
    const server = fakeServer();
    await addToCrate(db, { artist, origin: 'history' }, new Date('2026-01-01'));
    server.crate.set('a1', { ...(await db.crate.get('a1'))!, notes: 'from phone 2', updatedAt: '2027-01-01T00:00:00.000Z' });
    await flushOutbox(db, server.api);
    expect((await db.crate.get('a1'))!.notes).toBe('from phone 2');
  });

  it('pull brings in widget-tagged artists and removes ones deleted elsewhere, but keeps pending local edits', async () => {
    const db = freshDb();
    const server = fakeServer();
    await addToCrate(db, { artist: { id: 'gone', name: 'Gone' }, origin: 'history' });
    await addToCrate(db, { artist: { id: 'local', name: 'Local' }, origin: 'history' });
    db.syncEnabled = true;
    await setNotes(db, 'local', 'not pushed yet');
    server.crate.set('w1', {
      artistId: 'w1', name: 'Tagged', status: 'to_explore', notes: '', origin: 'widget', spotifyUrl: '',
      addedAt: '2026-11-30', updatedAt: '2026-11-30', statusChangedAt: '2026-11-30',
    });
    await pullCrate(db, server.api);
    const ids = (await db.crate.toArray()).map((e) => e.artistId).sort();
    expect(ids).toEqual(['local', 'w1']);
    expect((await db.crate.get('local'))!.notes).toBe('not pushed yet');
  });

  it('drops changes the server rejects as invalid instead of blocking the queue', async () => {
    const db = freshDb();
    db.syncEnabled = true;
    const server = fakeServer();
    (server.api as unknown as { putCrate: () => Promise<never> }).putCrate = async () => {
      throw new SpotifyError('Invalid crate entry', 400);
    };
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await addToCrate(db, { artist, origin: 'history' });
    await flushOutbox(db, server.api);
    expect(await db.outbox.count()).toBe(0);
  });
});
