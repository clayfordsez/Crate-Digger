import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { removeFromCrate } from '../lib/crate';
import { db } from '../lib/db';
import { artistKey } from '../lib/discover';
import { getDiscovery } from '../lib/runtime';
import type { CrateEntry } from '../lib/types';
import { friendlyError } from '../spotify/errors';
import { IconCheck, IconPlus } from './icons';
import { useToast } from './Toast';
import { describeExisting } from './useCrate';

/** Save a discovered artist: the server finds them on Spotify and records how you found them. */
export function useDiscoverSave() {
  const api = getDiscovery();
  const toast = useToast();
  const navigate = useNavigate();
  const [busy, setBusy] = useState<Set<string>>(new Set());

  const save = async (a: { name: string; mbid?: string; spotifyId?: string }, via: string) => {
    const k = artistKey(a.name);
    if (!api || busy.has(k)) return;
    setBusy((b) => new Set(b).add(k));
    try {
      const r = await api.discoverAdd({ ...a, via });
      await db.crate.put(r.entry);
      if (r.result === 'added') {
        toast(`Added ${r.entry.name} to your crate`, { label: 'Undo', run: () => void removeFromCrate(db, r.entry.artistId) });
      } else {
        toast(describeExisting(r.entry), { label: 'View', run: () => navigate(`/artist/${r.entry.artistId}`) });
      }
    } catch (e) {
      toast(friendlyError(e));
    } finally {
      setBusy((b) => {
        const n = new Set(b);
        n.delete(k);
        return n;
      });
    }
  };
  return { save, busy };
}

export function SaveButton({ name, entry, busy, onSave }: { name: string; entry?: CrateEntry; busy: boolean; onSave: () => void }) {
  if (entry) {
    return (
      <Link className="icon-btn" to={`/artist/${entry.artistId}`} aria-label={`${name} is in your crate`}>
        <IconCheck />
      </Link>
    );
  }
  return (
    <button className={`icon-btn ${busy ? 'spinning' : ''}`} disabled={busy} onClick={onSave} aria-label={`Save ${name} to crate`}>
      <IconPlus />
    </button>
  );
}

