import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { db } from '../lib/db';
import { artistKey } from '../lib/discover';
import type { Pick } from '../lib/listen';
import { getDiscovery } from '../lib/runtime';
import type { CrateEntry } from '../lib/types';
import { friendlyError } from '../spotify/errors';
import { PickList } from './Picks';
import { ErrorBanner, SkeletonRows } from './States';

/** Artist page "Listen next": Last.fm's similar artists, each with an album to start on. */
export function SimilarArtists({ name }: { name: string }) {
  const api = getDiscovery();
  const [picks, setPicks] = useState<Pick[] | null>(null);
  const [configured, setConfigured] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const crate = useLiveQuery(() => db.crate.toArray(), [], [] as CrateEntry[]);
  const saved = useMemo(() => new Map(crate.map((e) => [artistKey(e.name), e] as const)), [crate]);

  useEffect(() => {
    if (!api || !name) return;
    let live = true;
    setPicks(null);
    setError(null);
    api.similarArtists(name).then(
      (r) => {
        if (!live) return;
        setConfigured(r.configured);
        setPicks(r.artists);
      },
      (e) => live && setError(e),
    );
    return () => {
      live = false;
    };
  }, [api, name, attempt]);

  if (!api || !name || !configured) return null;
  return (
    <>
      <h2 className="section-title">Listen next: similar artists</h2>
      <p className="meta section-hint">Artists that {name}&rsquo;s listeners also play (Last.fm), each with an album to start on.</p>
      {error != null ? (
        <ErrorBanner message={friendlyError(error)} onRetry={() => setAttempt((a) => a + 1)} />
      ) : !picks ? (
        <SkeletonRows count={3} />
      ) : (
        <PickList
          picks={picks}
          show={6}
          saved={saved}
          via={(p) => `via ${name} → similar artists (${p.reason})`}
          empty={`Last.fm doesn't have enough listening data on ${name} yet.`}
        />
      )}
    </>
  );
}
