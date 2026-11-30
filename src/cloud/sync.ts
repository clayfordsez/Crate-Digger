import type { CrateDB } from '../lib/db';
import { NetworkError, SpotifyError } from '../spotify/errors';
import type { CloudApi } from './api';

export interface SyncReport {
  pushed: number;
  pulled: boolean;
  error?: unknown;
}

/**
 * Push queued local changes, in order. Stops at the first network failure so nothing is
 * lost; drops changes the server rejects as invalid (4xx) so one bad record can't block
 * the queue forever.
 */
export async function flushOutbox(db: CrateDB, api: CloudApi): Promise<number> {
  let pushed = 0;
  const items = await db.outbox.orderBy('id').toArray();
  for (const item of items) {
    try {
      if (item.op === 'putCrate') {
        const local = await db.crate.get(item.key);
        if (local) {
          const r = await api.putCrate(local);
          // Server had a newer version (e.g. edited on another device): adopt it.
          if (!r.applied) await db.crate.put(r.entry);
        }
      } else if (item.op === 'deleteCrate') {
        await api.deleteCrate(item.key);
      } else if (item.op === 'putRelease') {
        const local = await db.releases.get(item.key);
        if (local) {
          const r = await api.putRelease(local);
          if (!r.applied) await db.releases.put(r.release);
        }
      }
    } catch (e) {
      const invalid = e instanceof SpotifyError && e.status >= 400 && e.status < 500 && e.status !== 401 && e.status !== 429;
      if (!invalid) throw e;
      console.warn('[sync] dropping rejected change', item, e);
    }
    await db.outbox.delete(item.id!);
    pushed++;
  }
  return pushed;
}

/**
 * Replace the local crate with the server's copy (the server is the source of truth, and
 * the widget writes there directly). Records with changes still waiting in the outbox
 * keep their local version.
 */
export async function pullCrate(db: CrateDB, api: CloudApi) {
  const { crate, releases } = await api.crate();
  await db.transaction('rw', db.crate, db.releases, db.outbox, async () => {
    const pending = await db.outbox.toArray();
    const pendingCrate = new Set(pending.filter((p) => p.op !== 'putRelease').map((p) => p.key));
    const pendingRel = new Set(pending.filter((p) => p.op === 'putRelease').map((p) => p.key));

    const serverIds = new Set(crate.map((e) => e.artistId));
    const localIds = await db.crate.toCollection().primaryKeys();
    await db.crate.bulkDelete(localIds.filter((id) => !serverIds.has(id) && !pendingCrate.has(id)));
    await db.crate.bulkPut(crate.filter((e) => !pendingCrate.has(e.artistId)));

    const serverRel = new Set(releases.map((r) => r.key));
    const localRel = await db.releases.toCollection().primaryKeys();
    await db.releases.bulkDelete(localRel.filter((k) => !serverRel.has(k) && !pendingRel.has(k)));
    await db.releases.bulkPut(releases.filter((r) => !pendingRel.has(r.key)));
  });
}

export async function syncNow(db: CrateDB, api: CloudApi): Promise<SyncReport> {
  try {
    const pushed = await flushOutbox(db, api);
    await pullCrate(db, api);
    return { pushed, pulled: true };
  } catch (error) {
    return { pushed: 0, pulled: false, error };
  }
}

export type SyncState = 'idle' | 'syncing' | 'offline' | 'error';

/** Background sync loop: on start, after local changes, on focus/online, and every minute. */
export function startSyncLoop(db: CrateDB, api: CloudApi, onState: (s: SyncState, err?: unknown) => void) {
  let running = false;
  let again = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const run = async () => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    onState('syncing');
    const r = await syncNow(db, api);
    running = false;
    onState(r.error ? (r.error instanceof NetworkError ? 'offline' : 'error') : 'idle', r.error);
    if (again) {
      again = false;
      void run();
    }
  };
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void run(), 400);
  };

  db.outbox.hook('creating', () => {
    soon();
  });
  const onVisible = () => document.visibilityState === 'visible' && void run();
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('online', soon);
  setInterval(() => document.visibilityState === 'visible' && void run(), 60_000);
  void run();
  return { syncNow: run };
}
