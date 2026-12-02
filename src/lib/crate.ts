import type { CrateDB, OutboxItem } from './db';
import type {
  ArtistInfo,
  CrateEntry,
  Discovery,
  Origin,
  Release,
  ReleaseProgress,
  Status,
} from './types';

export type AddResult = { result: 'added'; entry: CrateEntry } | { result: 'exists'; entry: CrateEntry };

export interface AddInput {
  artist: Pick<ArtistInfo, 'id' | 'name'> & Partial<ArtistInfo>;
  origin: Origin;
  discovery?: Discovery;
  /** How it was found through genre discovery. */
  via?: string;
}

export function spotifyArtistUrl(id: string) {
  return `https://open.spotify.com/artist/${id}`;
}

/** Queue a change for the cloud backend (no-op unless sync is enabled). Call inside a transaction. */
async function enqueue(db: CrateDB, op: OutboxItem['op'], key: string) {
  if (db.syncEnabled) await db.outbox.add({ op, key, at: Date.now() });
}

/** Read-modify-write a crate entry and queue it for sync, atomically. */
async function patchEntry(db: CrateDB, artistId: string, patch: (e: CrateEntry) => Partial<CrateEntry>) {
  await db.transaction('rw', db.crate, db.outbox, async () => {
    const cur = await db.crate.get(artistId);
    if (!cur) throw new Error('Artist is not in your crate');
    const p = patch(cur);
    if (!Object.keys(p).length) return;
    await db.crate.put({ ...cur, ...p });
    await enqueue(db, 'putCrate', artistId);
  });
}

/**
 * Add an artist to the Crate. Never creates duplicates: if the artist is already present
 * (in any status, including Archived) the existing entry is returned untouched so the UI
 * can tell you that you've already dug this one.
 *
 * NOTE: this only writes to local storage. It never follows the artist or touches your
 * Spotify library — the app doesn't even request the scopes that would allow that.
 */
export async function addToCrate(db: CrateDB, input: AddInput, now = new Date()): Promise<AddResult> {
  return db.transaction('rw', db.crate, db.outbox, async () => {
    const existing = await db.crate.get(input.artist.id);
    if (existing) return { result: 'exists', entry: existing };
    const ts = now.toISOString();
    const entry: CrateEntry = {
      artistId: input.artist.id,
      name: input.artist.name,
      imageUrl: input.artist.imageUrl ?? input.discovery?.albumImageUrl,
      spotifyUrl: input.artist.spotifyUrl ?? spotifyArtistUrl(input.artist.id),
      genres: input.artist.genres?.length ? input.artist.genres : undefined,
      status: 'to_explore',
      notes: '',
      origin: input.origin,
      discovery: input.discovery,
      ...(input.via ? { via: input.via } : {}),
      addedAt: ts,
      updatedAt: ts,
      statusChangedAt: ts,
    };
    await db.crate.add(entry);
    await enqueue(db, 'putCrate', entry.artistId);
    return { result: 'added', entry };
  });
}

export async function setStatus(db: CrateDB, artistId: string, status: Status, now = new Date()) {
  const ts = now.toISOString();
  const patch: Partial<CrateEntry> = { status, updatedAt: ts, statusChangedAt: ts };
  if (status === 'explored') patch.exploredAt = ts;
  if (status === 'archived') patch.archivedAt = ts;
  await patchEntry(db, artistId, () => patch);
}

export async function setNotes(db: CrateDB, artistId: string, notes: string, now = new Date()) {
  await patchEntry(db, artistId, () => ({ notes, updatedAt: now.toISOString() }));
}

/** Refresh stored artist metadata (e.g. a better image) without touching user data. */
export async function refreshArtistMeta(db: CrateDB, artist: ArtistInfo) {
  if (!(await db.crate.get(artist.id))) return;
  await patchEntry(db, artist.id, (existing) => {
    const patch: Partial<CrateEntry> = {};
    if (artist.imageUrl && artist.imageUrl !== existing.imageUrl) patch.imageUrl = artist.imageUrl;
    if (artist.name && artist.name !== existing.name) patch.name = artist.name;
    if (artist.genres?.length && artist.genres.join() !== existing.genres?.join()) patch.genres = artist.genres;
    return patch;
  });
}

export async function removeFromCrate(db: CrateDB, artistId: string) {
  await db.transaction('rw', db.crate, db.releases, db.outbox, async () => {
    await db.crate.delete(artistId);
    await db.releases.where('artistId').equals(artistId).delete();
    await enqueue(db, 'deleteCrate', artistId);
  });
}

export function releaseKey(artistId: string, releaseId: string) {
  return `${artistId}:${releaseId}`;
}

async function upsertRelease(
  db: CrateDB,
  artistId: string,
  release: Release,
  patch: Partial<ReleaseProgress>,
  now: Date,
) {
  const key = releaseKey(artistId, release.id);
  const ts = now.toISOString();
  await db.transaction('rw', db.releases, db.outbox, async () => {
    const existing = await db.releases.get(key);
    const base: ReleaseProgress = existing ?? {
      key,
      artistId,
      releaseId: release.id,
      name: release.name,
      kind: release.kind,
      releaseDate: release.releaseDate,
      imageUrl: release.imageUrl,
      explored: false,
      notes: '',
      updatedAt: ts,
    };
    await db.releases.put({ ...base, ...patch, updatedAt: ts });
    await enqueue(db, 'putRelease', key);
  });
}

export async function setReleaseExplored(
  db: CrateDB,
  artistId: string,
  release: Release,
  explored: boolean,
  now = new Date(),
) {
  await upsertRelease(
    db,
    artistId,
    release,
    { explored, exploredAt: explored ? now.toISOString() : undefined },
    now,
  );
}

export async function setReleaseNotes(
  db: CrateDB,
  artistId: string,
  release: Release,
  notes: string,
  now = new Date(),
) {
  await upsertRelease(db, artistId, release, { notes }, now);
}

// ---------- Query helpers (pure) ----------

export type SortKey = 'added_desc' | 'added_asc' | 'name' | 'updated_desc';

export const SORT_LABEL: Record<SortKey, string> = {
  added_desc: 'Newest first',
  added_asc: 'Oldest first',
  name: 'A–Z',
  updated_desc: 'Recently touched',
};

export interface CrateQuery {
  text?: string;
  statuses?: Status[];
  sort?: SortKey;
}

function haystack(e: CrateEntry) {
  return [
    e.name,
    e.notes,
    e.discovery?.trackName,
    e.discovery?.albumName,
    ...(e.genres ?? []),
  ]
    .filter(Boolean)
    .join(' \u0000 ')
    .toLocaleLowerCase();
}

export function queryCrate(entries: CrateEntry[], q: CrateQuery): CrateEntry[] {
  const text = q.text?.trim().toLocaleLowerCase();
  let out = entries;
  if (q.statuses?.length) out = out.filter((e) => q.statuses!.includes(e.status));
  if (text) {
    const terms = text.split(/\s+/);
    out = out.filter((e) => {
      const h = haystack(e);
      return terms.every((t) => h.includes(t));
    });
  }
  const sorted = [...out];
  switch (q.sort ?? 'added_desc') {
    case 'added_desc':
      sorted.sort((a, b) => b.addedAt.localeCompare(a.addedAt));
      break;
    case 'added_asc':
      sorted.sort((a, b) => a.addedAt.localeCompare(b.addedAt));
      break;
    case 'name':
      sorted.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
      break;
    case 'updated_desc':
      sorted.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      break;
  }
  return sorted;
}

/** The date an artist left the active queue (for the Explored history timeline). */
export function closedAt(e: CrateEntry): string {
  if (e.status === 'archived') return e.archivedAt ?? e.statusChangedAt;
  if (e.status === 'explored') return e.exploredAt ?? e.statusChangedAt;
  return e.statusChangedAt;
}
