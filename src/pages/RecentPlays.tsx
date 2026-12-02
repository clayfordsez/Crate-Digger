import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { ArtistChip } from '../components/ArtistChip';
import { Artwork } from '../components/Artwork';
import { IconRefresh } from '../components/icons';
import { EmptyState, ErrorBanner, SkeletonRows } from '../components/States';
import { useCrateMap, useSaveArtist } from '../components/useCrate';
import { db } from '../lib/db';
import { relativeTime } from '../lib/format';
import { groupPlays, isOffAlbum, mergePlays, type PlayGroup } from '../lib/plays';
import { currentMode, getCloudApi, getSource, requestSync } from '../lib/runtime';
import { IS_LITE } from '../lib/settings';
import type { CrateEntry, Discovery, NowPlaying, Play } from '../lib/types';
import { AuthRequiredError, NetworkError, friendlyError } from '../spotify/errors';

const NOW_PLAYING_POLL_MS = 30_000;

function discoveryOf(p: { track: Play['track']; playedAt?: string }): Discovery {
  return {
    trackId: p.track.id,
    trackName: p.track.name,
    albumId: p.track.album.id,
    albumName: p.track.album.name,
    albumImageUrl: p.track.album.imageUrl,
    playedAt: p.playedAt,
  };
}

type Filter = 'all' | 'off_album';

export function RecentPlays() {
  const mode = currentMode();
  const source = getSource();
  const crate = useCrateMap();
  const { save, busy } = useSaveArtist();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [now, setNow] = useState<NowPlaying | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [limit, setLimit] = useState(300);
  const [olderState, setOlderState] = useState<'idle' | 'loading' | 'done'>('idle');
  const cloud = getCloudApi();

  const plays = useLiveQuery(() => db.plays.orderBy('playedAt').reverse().limit(limit).toArray(), [limit], undefined);

  const loadOlder = async () => {
    if (!cloud || !plays?.length) return;
    setOlderState('loading');
    try {
      const r = await cloud.plays({ before: plays[plays.length - 1].playedAt, limit: 200 });
      await mergePlays(db, r.plays);
      setLimit((l) => l + r.plays.length);
      setOlderState(r.plays.length < 200 ? 'done' : 'idle');
    } catch (e) {
      setError(e);
      setOlderState('idle');
    }
  };

  /**
   * `manual` is true when the user tapped refresh. Automatic refreshes (on open, on returning to
   * the app) don't show a "couldn't reach" banner when cached history is already on screen:
   * a slow backend then just means slightly older data, not an error.
   */
  const refresh = useCallback(async (manual = false) => {
    if (!source) return;
    setLoading(true);
    if (manual) setError(null);
    try {
      const [recent, np] = await Promise.all([source.getRecentlyPlayed(), source.getNowPlaying().catch(() => null)]);
      await mergePlays(db, recent);
      setNow(np);
      void requestSync();
      setError(null);
    } catch (e) {
      const quiet = !manual && e instanceof NetworkError && (await db.plays.count()) > 0;
      if (!quiet) setError(e);
    } finally {
      setLoading(false);
      setLoadedOnce(true);
    }
  }, [source]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Light polling of "currently playing" while the app is visible.
  useEffect(() => {
    if (!source) return;
    const tick = () => {
      if (document.visibilityState !== 'visible') return;
      source
        .getNowPlaying()
        .then(setNow)
        .catch(() => {});
    };
    const id = setInterval(tick, NOW_PLAYING_POLL_MS);
    const onVis = () => document.visibilityState === 'visible' && void refresh();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [source, refresh]);

  const groups = useMemo(() => {
    const list = plays ?? [];
    const filtered = filter === 'off_album' ? list.filter(isOffAlbum) : list;
    return groupPlays(filtered);
  }, [plays, filter]);

  if (mode === 'disconnected') {
    return (
      <div className="page">
        <Header />
        <EmptyState
          title="Nothing on the turntable"
          actions={
            <>
              <Link className="btn btn-primary" to="/settings">
                Set up
              </Link>
              <Link className="btn" to="/settings#demo">
                Try demo mode
              </Link>
            </>
          }
        >
          {IS_LITE
            ? 'Connect your Spotify account to turn your listening history into a discovery feed — or take the demo for a spin.'
            : 'Connect this device to your Crate Digger backend to turn your listening history into a discovery feed — or take the demo for a spin.'}
        </EmptyState>
      </div>
    );
  }

  const authError = error instanceof AuthRequiredError;

  return (
    <div className="page">
      <Header
        right={
          <button
            className={`icon-btn ${loading ? 'spinning' : ''}`}
            onClick={() => void refresh(true)}
            disabled={loading}
            aria-label="Refresh listening history"
          >
            <IconRefresh />
          </button>
        }
        demo={mode === 'demo'}
      />

      {error != null && (
        <ErrorBanner
          message={friendlyError(error)}
          onRetry={authError ? undefined : () => void refresh(true)}
          action={
            authError ? (
              <Link className="btn btn-sm" to="/settings">
                Reconnect
              </Link>
            ) : undefined
          }
        />
      )}

      {now && <NowPlayingCard now={now} crate={crate} save={save} busy={busy} />}

      <div className="chips" role="group" aria-label="Filter plays" style={{ marginTop: 16 }}>
        <button className="chip" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
          Everything
        </button>
        <button className="chip" aria-pressed={filter === 'off_album'} onClick={() => setFilter('off_album')}>
          Off-album only
        </button>
      </div>
      {filter === 'off_album' && (
        <p className="meta" style={{ margin: '6px 0 0' }}>
          Tracks not played from their own album — autoplay, radio, playlists. Spotify doesn’t flag autoplay directly, so
          this is a best guess.
        </p>
      )}

      <h2 className="section-title">Played recently</h2>

      {plays === undefined || (!loadedOnce && loading && !plays.length) ? (
        <SkeletonRows />
      ) : groups.length === 0 ? (
        <EmptyState title={filter === 'off_album' ? 'No off-album plays' : 'No plays yet'}>
          {filter === 'off_album'
            ? 'Everything recent was deliberate album listening.'
            : 'Play something on Spotify, then pull fresh history with the refresh button.'}
        </EmptyState>
      ) : (
        <ul className="play-list">
          {groups.map((g) => (
            <GroupRow key={g.kind === 'single' ? g.play.playedAt : g.plays[0].playedAt} group={g} crate={crate} save={save} busy={busy} />
          ))}
        </ul>
      )}
      {plays && plays.length > 0 && cloud && olderState !== 'done' && (
        <button className="btn btn-block" style={{ marginTop: 16 }} onClick={() => void loadOlder()} disabled={olderState === 'loading'}>
          {olderState === 'loading' ? 'Digging…' : 'Load older plays'}
        </button>
      )}
      {plays && plays.length > 0 && (
        <p className="meta" style={{ textAlign: 'center', marginTop: 20 }}>
          {cloud
            ? olderState === 'done'
              ? 'That’s the start of your saved history.'
              : 'Your backend checks Spotify every 15 minutes and keeps every play it sees.'
            : 'Demo listening history.'}
        </p>
      )}
    </div>
  );
}

function Header({ right, demo }: { right?: React.ReactNode; demo?: boolean }) {
  return (
    <header className="page-header">
      <div>
        <p className="eyebrow">
          Side A {demo && <span className="mode-pill">Demo</span>}
        </p>
        <h1>Recent Plays</h1>
      </div>
      {right}
    </header>
  );
}

type SaveFn = ReturnType<typeof useSaveArtist>['save'];

interface RowProps {
  crate: Map<string, CrateEntry>;
  save: SaveFn;
  busy: Set<string>;
}

function NowPlayingCard({ now, crate, save, busy }: RowProps & { now: NowPlaying }) {
  return (
    <section className="now-playing" aria-label="Now playing">
      <Artwork src={now.track.album.imageUrl} alt={`${now.track.album.name} cover`} eager />
      <div className="body">
        <p className="eyebrow" style={{ margin: 0 }}>
          {now.isPlaying ? (
            <>
              <span className="vu" aria-hidden>
                <i />
                <i />
                <i />
              </span>
              Now playing
            </>
          ) : (
            'Paused'
          )}
          {isOffAlbum(now) && <span className="hint-tag">Off-album</span>}
        </p>
        <div className="track-title">{now.track.name}</div>
        <div className="subtle">{now.track.album.name}</div>
        <div className="artist-chips">
          {now.track.artists.map((a) => (
            <ArtistChip
              key={a.id}
              artist={a}
              entry={crate.get(a.id)}
              busy={busy.has(a.id)}
              onSave={save}
              origin="now_playing"
              discovery={{ ...discoveryOf(now), playedAt: new Date().toISOString() }}
            />
          ))}
        </div>
      </div>
    </section>
  );
}

function GroupRow({ group, crate, save, busy }: RowProps & { group: PlayGroup }) {
  const [open, setOpen] = useState(false);
  if (group.kind === 'single') {
    const p = group.play;
    return (
      <li className="play-row">
        <Artwork src={p.track.album.imageUrl} alt={`${p.track.album.name} cover`} />
        <div className="body">
          <div className="track-title">
            {p.track.name}
          </div>
          <div className="subtle">
            {p.track.album.name}
          </div>
          <div className="meta">
            {relativeTime(p.playedAt)}
            {isOffAlbum(p) && <span className="hint-tag">Off-album</span>}
          </div>
          <div className="artist-chips">
            {p.track.artists.map((a) => (
              <ArtistChip
                key={a.id}
                artist={a}
                entry={crate.get(a.id)}
                busy={busy.has(a.id)}
                onSave={save}
                origin="history"
                discovery={discoveryOf(p)}
              />
            ))}
          </div>
        </div>
      </li>
    );
  }
  const first = group.plays[group.plays.length - 1];
  const last = group.plays[0];
  const artists = new Map(group.plays.flatMap((p) => p.track.artists).map((a) => [a.id, a]));
  return (
    <li className="session">
      <div className="session-head">
        <div className="sleeve-stack">
          <Artwork src={last.track.album.imageUrl} alt={`${last.track.album.name} cover`} size={60} />
        </div>
        <div className="body" style={{ minWidth: 0, flex: 1 }}>
          <div className="track-title">{last.track.album.name}</div>
          <div className="meta">
            Album session · {group.plays.length} tracks · {relativeTime(first.playedAt)}
          </div>
          <div className="artist-chips">
            {[...artists.values()].map((a) => (
              <ArtistChip
                key={a.id}
                artist={a}
                entry={crate.get(a.id)}
                busy={busy.has(a.id)}
                onSave={save}
                origin="history"
                discovery={discoveryOf(last)}
              />
            ))}
          </div>
          <button className="link-btn" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            {open ? 'Hide tracks' : 'Show tracks'}
          </button>
        </div>
      </div>
      {open && (
        <ol className="session-tracks">
          {[...group.plays].reverse().map((p) => (
            <li key={p.playedAt}>
              <span>{p.track.name}</span>
              <span className="meta">{relativeTime(p.playedAt)}</span>
            </li>
          ))}
        </ol>
      )}
    </li>
  );
}
