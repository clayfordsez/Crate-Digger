import Dexie, { type EntityTable } from 'dexie';
import type { ArtistCache, CrateEntry, Play, ReleaseProgress } from './types';
import { IS_LITE, isDemoMode } from './settings';

/** A local change waiting to be pushed to the cloud backend. */
export interface OutboxItem {
  id?: number;
  op: 'putCrate' | 'deleteCrate' | 'putRelease';
  key: string;
  at: number;
}

export class CrateDB extends Dexie {
  crate!: EntityTable<CrateEntry, 'artistId'>;
  releases!: EntityTable<ReleaseProgress, 'key'>;
  plays!: EntityTable<Play, 'playedAt'>;
  artistCache!: EntityTable<ArtistCache, 'artistId'>;
  outbox!: EntityTable<OutboxItem, 'id'>;
  /** When true, crate/release writes are queued in the outbox for the cloud backend. */
  syncEnabled = false;

  constructor(name: string) {
    super(name);
    this.version(1).stores({
      crate: 'artistId, status, addedAt, updatedAt, name',
      releases: 'key, artistId',
      plays: 'playedAt',
      artistCache: 'artistId, fetchedAt',
    });
    this.version(2).stores({ outbox: '++id, op, key' });
  }
}

export const REAL_DB_NAME = IS_LITE ? 'crate-digger-lite' : 'crate-digger';
export const DEMO_DB_NAME = IS_LITE ? 'crate-digger-lite-demo' : 'crate-digger-demo';

/**
 * Demo mode uses a separate database so mock data never mixes with your real Crate.
 * Switching modes reloads the page, so a module-level singleton is safe.
 */
export const db = new CrateDB(isDemoMode() ? DEMO_DB_NAME : REAL_DB_NAME);
