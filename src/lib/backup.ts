import type { CrateDB } from './db';
import type { CrateEntry, ReleaseProgress } from './types';

export interface Backup {
  app: 'crate-digger';
  version: 1;
  exportedAt: string;
  crate: CrateEntry[];
  releases: ReleaseProgress[];
}

export async function exportBackup(db: CrateDB, now = new Date()): Promise<Backup> {
  return {
    app: 'crate-digger',
    version: 1,
    exportedAt: now.toISOString(),
    crate: await db.crate.toArray(),
    releases: await db.releases.toArray(),
  };
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

export function parseBackup(raw: unknown): Backup {
  if (!isObj(raw) || raw.app !== 'crate-digger' || raw.version !== 1) {
    throw new Error('This file is not a Crate Digger backup.');
  }
  if (!Array.isArray(raw.crate) || !Array.isArray(raw.releases)) {
    throw new Error('Backup is missing its crate or releases.');
  }
  for (const e of raw.crate) {
    if (!isObj(e) || typeof e.artistId !== 'string' || typeof e.name !== 'string' || typeof e.status !== 'string') {
      throw new Error('Backup contains a malformed artist entry.');
    }
  }
  for (const r of raw.releases) {
    if (!isObj(r) || typeof r.key !== 'string' || typeof r.artistId !== 'string') {
      throw new Error('Backup contains a malformed release entry.');
    }
  }
  return raw as unknown as Backup;
}

/** Merge a backup: for each record, whichever copy was updated most recently wins. */
export async function importBackup(db: CrateDB, backup: Backup) {
  let artists = 0;
  let releases = 0;
  await db.transaction('rw', db.crate, db.releases, async () => {
    for (const e of backup.crate) {
      const cur = await db.crate.get(e.artistId);
      if (!cur || (e.updatedAt ?? '') > (cur.updatedAt ?? '')) {
        await db.crate.put(e);
        artists++;
      }
    }
    for (const r of backup.releases) {
      const cur = await db.releases.get(r.key);
      if (!cur || (r.updatedAt ?? '') > (cur.updatedAt ?? '')) {
        await db.releases.put(r);
        releases++;
      }
    }
  });
  return { artists, releases };
}
