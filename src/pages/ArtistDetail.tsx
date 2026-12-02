import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { Artwork } from '../components/Artwork';
import { DigGenres } from '../components/DigGenres';
import { SimilarArtists } from '../components/SimilarArtists';
import { IconBack, IconCheck, IconExternal, IconPlus, IconRefresh } from '../components/icons';
import { StatusPicker } from '../components/Status';
import { ErrorBanner, SkeletonRows } from '../components/States';
import { useToast } from '../components/Toast';
import { useSaveArtist } from '../components/useCrate';
import {
  refreshArtistMeta,
  removeFromCrate,
  setNotes,
  setReleaseExplored,
  setReleaseNotes,
  setStatus,
  spotifyArtistUrl,
} from '../lib/crate';
import { db } from '../lib/db';
import { formatDate, relativeTime, releaseYear } from '../lib/format';
import { getSource, loadArtistPage } from '../lib/runtime';
import {
  RELEASE_KIND_LABEL,
  STATUS_LABEL,
  type ArtistInfo,
  type Release,
  type ReleaseKind,
  type ReleaseProgress,
} from '../lib/types';
import { friendlyError } from '../spotify/errors';

const KIND_ORDER: ReleaseKind[] = ['album', 'ep', 'single', 'compilation'];
const COLLAPSE_AFTER = 6;

interface PageData {
  artist: ArtistInfo;
  releases: Release[];
  stale: boolean;
  error?: unknown;
}

export function ArtistDetail() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const source = getSource();
  const { save, busy } = useSaveArtist();
  const entry = useLiveQuery(() => db.crate.get(id), [id]);
  const progressList = useLiveQuery(() => db.releases.where('artistId').equals(id).toArray(), [id]);
  const progress = useMemo(
    () => new Map((progressList ?? []).map((p) => [p.releaseId, p] as const)),
    [progressList],
  );
  const [data, setData] = useState<PageData | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(
    async (force = false) => {
      setLoading(true);
      setError(null);
      try {
        const res = await loadArtistPage(source, id, { force });
        setData(res);
        await refreshArtistMeta(db, res.artist);
      } catch (e) {
        setError(e);
      } finally {
        setLoading(false);
      }
    },
    [id, source],
  );

  useEffect(() => {
    setData(null);
    void load();
  }, [load]);

  const name = data?.artist.name ?? entry?.name ?? '';
  const image = data?.artist.imageUrl ?? entry?.imageUrl;
  const spotifyUrl = data?.artist.spotifyUrl ?? entry?.spotifyUrl ?? spotifyArtistUrl(id);
  const genres = data?.artist.genres ?? entry?.genres;

  const byKind = useMemo(() => {
    const m = new Map<ReleaseKind, Release[]>();
    for (const r of data?.releases ?? []) {
      if (!m.has(r.kind)) m.set(r.kind, []);
      m.get(r.kind)!.push(r);
    }
    return m;
  }, [data]);

  const mainReleases = (byKind.get('album')?.length ?? 0) + (byKind.get('ep')?.length ?? 0);
  const mainExplored = [...(byKind.get('album') ?? []), ...(byKind.get('ep') ?? [])].filter(
    (r) => progress.get(r.id)?.explored,
  ).length;

  const remove = async () => {
    if (!entry) return;
    if (!window.confirm(`Remove ${entry.name} and all notes about them? Archiving keeps your history instead.`)) return;
    await removeFromCrate(db, id);
    toast(`Removed ${entry.name}`);
    navigate('/crate');
  };

  return (
    <div className="page">
      <div className="artist-hero">
        <div className="back-row">
          <button className="icon-btn" onClick={() => navigate(-1)} aria-label="Back">
            <IconBack />
          </button>
          <button
            className={`icon-btn ${loading ? 'spinning' : ''}`}
            onClick={() => void load(true)}
            disabled={loading || !source}
            aria-label="Refresh from Spotify"
          >
            <IconRefresh />
          </button>
        </div>
        <Artwork className="hero-art" src={image} alt={name ? `${name}` : 'Artist'} round eager />
        {name ? <h1>{name}</h1> : <div className="skeleton" style={{ height: 34, width: '60%', margin: '0 auto 8px' }} />}
        <p className="meta tags">
          {genres?.length ? genres.slice(0, 4).join(' · ') : null}
          {data?.artist.followers != null && ` · ${data.artist.followers.toLocaleString()} followers`}
        </p>
      </div>

      <div className="stack" style={{ marginTop: 16 }}>
        <a className="btn btn-primary btn-block" href={spotifyUrl} target="_blank" rel="noreferrer">
          <IconExternal width={18} height={18} /> Listen in Spotify
        </a>
        {entry === undefined ? null : entry ? (
          <StatusPicker value={entry.status} onChange={(s) => void setStatus(db, id, s).then(() => toast(`Marked ${STATUS_LABEL[s]}`))} />
        ) : (
          <button
            className="btn btn-block"
            disabled={!name || busy.has(id)}
            onClick={() => data && void save(data.artist, 'search')}
          >
            <IconPlus width={16} height={16} /> Save to crate
          </button>
        )}
      </div>

      {error != null && (
        <ErrorBanner message={friendlyError(error)} onRetry={source ? () => void load(true) : undefined} />
      )}
      {data?.stale && (
        <div className="banner info">
          <span>
            Showing saved details{data.error ? ` — ${friendlyError(data.error)}` : ' (offline)'}.
          </span>
        </div>
      )}

      {entry?.via && !entry.discovery && (
        <>
          <h2 className="section-title">How you found them</h2>
          <p className="meta">
            Dug {formatDate(entry.addedAt)} {entry.via}
          </p>
        </>
      )}

      {entry?.discovery && (
        <>
          <h2 className="section-title">How you found them</h2>
          <div className="discovery-card">
            <Artwork src={entry.discovery.albumImageUrl} alt="" />
            <div style={{ minWidth: 0 }}>
              <div className="track-title">{entry.discovery.trackName ?? 'Unknown track'}</div>
              <div className="subtle">{entry.discovery.albumName}</div>
              <div className="meta">
                Dug {formatDate(entry.addedAt)}
                {entry.discovery.playedAt && ` · heard ${relativeTime(entry.discovery.playedAt)}`}
              </div>
            </div>
          </div>
        </>
      )}

      {entry && (
        <>
          <h2 className="section-title">Notes</h2>
          <NotesField
            key={id}
            initial={entry.notes}
            placeholder="First impressions, where to start, who they remind you of…"
            onSave={(v) => setNotes(db, id, v)}
            label={`Notes about ${entry.name}`}
          />
        </>
      )}

      <DigGenres artistId={id} name={data?.artist.name ?? entry?.name ?? ''} />

      <SimilarArtists name={data?.artist.name ?? entry?.name ?? ''} />

      <h2 className="section-title">Discography</h2>
      {mainReleases > 0 && (
        <div style={{ marginBottom: 6 }}>
          <div className="meta">
            {mainExplored} of {mainReleases} albums & EPs explored
          </div>
          <div className="progress" aria-hidden>
            <div style={{ width: `${(mainExplored / mainReleases) * 100}%` }} />
          </div>
        </div>
      )}
      {!data && loading ? (
        <SkeletonRows count={3} />
      ) : data && data.releases.length === 0 ? (
        <p className="subtle">Spotify lists no releases for this artist.</p>
      ) : (
        KIND_ORDER.filter((k) => byKind.get(k)?.length).map((k) => (
          <ReleaseSection
            key={k}
            kind={k}
            releases={byKind.get(k)!}
            progress={progress}
            artistId={id}
          />
        ))
      )}

      {entry && (
        <div style={{ marginTop: 40 }}>
          <button className="btn btn-danger btn-block" onClick={() => void remove()}>
            Remove from Crate Digger
          </button>
          <p className="meta" style={{ textAlign: 'center' }}>
            Never touches your Spotify library or follows.
          </p>
        </div>
      )}
    </div>
  );
}

function ReleaseSection({
  kind,
  releases,
  progress,
  artistId,
}: {
  kind: ReleaseKind;
  releases: Release[];
  progress: Map<string, ReleaseProgress>;
  artistId: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? releases : releases.slice(0, COLLAPSE_AFTER);
  return (
    <section>
      <h3 className="eyebrow" style={{ margin: '22px 0 10px' }}>
        {RELEASE_KIND_LABEL[kind]} · {releases.length}
      </h3>
      <div className="release-grid">
        {shown.map((r) => (
          <ReleaseCard key={r.id} release={r} progress={progress.get(r.id)} artistId={artistId} />
        ))}
      </div>
      {releases.length > COLLAPSE_AFTER && (
        <button className="link-btn" onClick={() => setExpanded((e) => !e)}>
          {expanded ? 'Show fewer' : `Show all ${releases.length}`}
        </button>
      )}
    </section>
  );
}

function ReleaseCard({ release, progress, artistId }: { release: Release; progress?: ReleaseProgress; artistId: string }) {
  const explored = !!progress?.explored;
  const [noteOpen, setNoteOpen] = useState(false);
  return (
    <article className={`release ${explored ? 'is-explored' : ''}`}>
      <a href={release.spotifyUrl} target="_blank" rel="noreferrer" aria-label={`Listen to ${release.name} in Spotify`}>
        <Artwork src={release.imageUrl} alt={`${release.name} cover`}>
          {explored && (
            <span className="explored-badge" aria-hidden>
              <IconCheck />
            </span>
          )}
        </Artwork>
      </a>
      <div className="title">{release.name}</div>
      <div className="meta">
        {releaseYear(release.releaseDate)} · {release.totalTracks} {release.totalTracks === 1 ? 'track' : 'tracks'}
      </div>
      {progress?.notes && !noteOpen && <div className="release-note">“{progress.notes}”</div>}
      <div className="release-actions">
        <button
          className="btn btn-sm toggle-explored"
          aria-pressed={explored}
          onClick={() => void setReleaseExplored(db, artistId, release, !explored)}
          aria-label={explored ? `Mark ${release.name} unexplored` : `Mark ${release.name} explored`}
        >
          {explored ? <IconCheck width={14} height={14} /> : null}
          {explored ? 'Heard' : 'Mark heard'}
        </button>
        <button className="btn btn-sm btn-ghost" style={{ flex: 'none' }} onClick={() => setNoteOpen((o) => !o)} aria-expanded={noteOpen}>
          Note
        </button>
      </div>
      {noteOpen && (
        <NotesField
          initial={progress?.notes ?? ''}
          placeholder="Standout tracks, vibe…"
          onSave={(v) => setReleaseNotes(db, artistId, release, v)}
          label={`Notes about ${release.name}`}
          compact
        />
      )}
    </article>
  );
}

/** Autosaving textarea (debounced; also flushes on blur and unmount). */
function NotesField({
  initial,
  onSave,
  placeholder,
  label,
  compact,
}: {
  initial: string;
  onSave: (v: string) => Promise<unknown>;
  placeholder: string;
  label: string;
  compact?: boolean;
}) {
  const [value, setValue] = useState(initial);
  const [state, setState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const latest = useRef({ value, saved: initial, onSave });
  latest.current.value = value;
  latest.current.onSave = onSave;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    const { value: v, saved, onSave: save } = latest.current;
    if (v === saved) return;
    setState('saving');
    await save(v);
    latest.current.saved = v;
    setState('saved');
  }, []);

  useEffect(() => () => void flush(), [flush]);

  return (
    <div>
      <textarea
        className="field"
        style={compact ? { minHeight: 72, fontSize: '0.9rem' } : undefined}
        value={value}
        placeholder={placeholder}
        aria-label={label}
        onChange={(e) => {
          setValue(e.target.value);
          setState('idle');
          clearTimeout(timer.current);
          timer.current = setTimeout(() => void flush(), 700);
        }}
        onBlur={() => void flush()}
      />
      <div className="meta" style={{ minHeight: 18 }} aria-live="polite">
        {state === 'saving' ? 'Saving…' : state === 'saved' ? 'Saved' : ''}
      </div>
    </div>
  );
}
