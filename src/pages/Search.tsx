import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Artwork } from '../components/Artwork';
import { IconBack, IconPlus, IconSearch } from '../components/icons';
import { EmptyState, ErrorBanner, SkeletonRows } from '../components/States';
import { GenreInput } from '../components/GenreInput';
import { useCrateMap, useSaveArtist } from '../components/useCrate';
import { getDiscovery, getSource } from '../lib/runtime';
import { STATUS_LABEL, type ArtistInfo } from '../lib/types';
import { friendlyError } from '../spotify/errors';

export function Search() {
  const source = getSource();
  const navigate = useNavigate();
  const crate = useCrateMap();
  const { save, busy } = useSaveArtist();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<ArtistInfo[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const query = q.trim();
    if (!query || !source) {
      setResults(null);
      setError(null);
      return;
    }
    let cancelled = false;
    const id = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const r = await source.searchArtists(query);
        if (!cancelled) setResults(r);
      } catch (e) {
        if (!cancelled) setError(e);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(id);
    };
  }, [q, source, attempt]);

  return (
    <div className="page">
      <div className="back-row" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
        <button className="icon-btn" onClick={() => navigate(-1)} aria-label="Back">
          <IconBack />
        </button>
      </div>
      <header className="page-header" style={{ paddingTop: 0 }}>
        <div>
          <p className="eyebrow">Manual dig</p>
          <h1>Find an artist</h1>
        </div>
      </header>
      {!source ? (
        <EmptyState title="Search needs Spotify" actions={<Link className="btn btn-primary" to="/settings">Open settings</Link>}>
          Connect Spotify or switch on demo mode to search for artists.
        </EmptyState>
      ) : (
        <>
          <div className="search-field">
            <IconSearch />
            <input
              className="field"
              type="search"
              autoFocus
              placeholder="Artist name"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              aria-label="Search Spotify artists"
            />
          </div>
          {source.kind === 'spotify' && (
            <p className="meta" style={{ marginTop: 6 }}>
              Spotify returns at most 10 matches for personal (Development Mode) apps — be specific.
            </p>
          )}
          {error != null && <ErrorBanner message={friendlyError(error)} onRetry={() => setAttempt((a) => a + 1)} />}
          {loading && !results ? (
            <SkeletonRows count={4} />
          ) : results && results.length === 0 ? (
            <EmptyState title="No match">Try a different spelling.</EmptyState>
          ) : (
            <ul className="crate-list" style={{ marginTop: 8 }}>
              {results?.map((a) => {
                const entry = crate.get(a.id);
                return (
                  <li key={a.id} className="crate-card" style={{ cursor: 'default' }}>
                    <Link to={`/artist/${a.id}`} style={{ display: 'contents', color: 'inherit' }}>
                      <Artwork src={a.imageUrl} alt="" round />
                      <div className="body">
                        <div className="name">{a.name}</div>
                        <div className="meta">
                          {entry ? STATUS_LABEL[entry.status] : a.genres?.slice(0, 2).join(' · ') || 'Artist'}
                        </div>
                      </div>
                    </Link>
                    {entry ? (
                      <span className="led" data-status={entry.status} aria-label={STATUS_LABEL[entry.status]} />
                    ) : (
                      <button
                        className="icon-btn"
                        disabled={busy.has(a.id)}
                        onClick={() => void save(a, 'search')}
                        aria-label={`Save ${a.name} to crate`}
                      >
                        <IconPlus />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
      {getDiscovery() && (
        <>
          <h2 className="section-title">Dig into a genre</h2>
          <p className="meta">Roots, essentials, kindred spirits and new releases for any genre.</p>
          <GenreInput />
        </>
      )}
    </div>
  );
}
