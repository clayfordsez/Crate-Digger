import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router';
import { addToCrate, removeFromCrate } from '../lib/crate';
import { db } from '../lib/db';
import { formatDate } from '../lib/format';
import { getSource } from '../lib/runtime';
import { STATUS_LABEL, type ArtistInfo, type ArtistRef, type CrateEntry, type Discovery, type Origin } from '../lib/types';
import { useToast } from './Toast';

/** Live map of artistId → crate entry, used to badge artists everywhere. */
export function useCrateMap(): Map<string, CrateEntry> {
  return (
    useLiveQuery(async () => new Map((await db.crate.toArray()).map((e) => [e.artistId, e] as const)), [], undefined) ??
    new Map()
  );
}

export function describeExisting(e: CrateEntry) {
  if (e.status === 'archived') return `${e.name} is archived (${formatDate(e.archivedAt ?? e.statusChangedAt)})`;
  if (e.status === 'explored') return `You explored ${e.name} on ${formatDate(e.exploredAt ?? e.statusChangedAt)}`;
  return `${e.name} is already in your crate · ${STATUS_LABEL[e.status]}`;
}

/** One-tap save with duplicate protection, best-effort artist image lookup and undo. */
export function useSaveArtist() {
  const toast = useToast();
  const navigate = useNavigate();
  const [busy, setBusy] = useState<Set<string>>(new Set());

  const save = useCallback(
    async (artist: ArtistRef | ArtistInfo, origin: Origin, discovery?: Discovery) => {
      if (busy.has(artist.id)) return;
      const existing = await db.crate.get(artist.id);
      if (existing) {
        toast(describeExisting(existing), { label: 'View', run: () => navigate(`/artist/${artist.id}`) });
        return;
      }
      setBusy((b) => new Set(b).add(artist.id));
      try {
        let info: Partial<ArtistInfo> = artist;
        if (!('imageUrl' in artist && artist.imageUrl)) {
          // Recently-played only carries simplified artists (no image) — fetch the full one.
          // Batch /artists?ids= is unavailable in Development Mode, so this is one call per save.
          try {
            info = (await getSource()?.getArtist(artist.id)) ?? artist;
          } catch {
            /* save anyway; album art is used as the fallback image */
          }
        }
        const res = await addToCrate(db, { artist: { ...info, id: artist.id, name: info.name ?? artist.name }, origin, discovery });
        if (res.result === 'added') {
          toast(`Added ${res.entry.name} to your crate`, {
            label: 'Undo',
            run: () => void removeFromCrate(db, res.entry.artistId),
          });
        } else {
          toast(describeExisting(res.entry));
        }
      } catch (e) {
        toast(`Couldn't save: ${e instanceof Error ? e.message : 'unknown error'}`);
      } finally {
        setBusy((b) => {
          const n = new Set(b);
          n.delete(artist.id);
          return n;
        });
      }
    },
    [busy, toast, navigate],
  );

  return { save, busy };
}
