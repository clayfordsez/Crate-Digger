import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { IconRefresh, IconShuffle } from '../components/icons';
import { PickList } from '../components/Picks';
import { EmptyState, ErrorBanner, SkeletonRows } from '../components/States';
import { useToast } from '../components/Toast';
import { db } from '../lib/db';
import { artistKey } from '../lib/discover';
import type { ListenNext as Model, Pick } from '../lib/listen';
import { getCloudApi, getDiscovery, getSource } from '../lib/runtime';
import { mergePlays } from '../lib/plays';
import { IS_LITE, storageKey } from '../lib/settings';
import type { CrateEntry } from '../lib/types';
import { friendlyError } from '../spotify/errors';

const SAVED_KEY = storageKey('listenNext');
const PER_SECTION = 5;

function loadSaved(): Model | null {
  try {
    const raw = localStorage.getItem(SAVED_KEY);
    return raw ? (JSON.parse(raw) as Model) : null;
  } catch {
    return null;
  }
}
function save(m: Model) {
  try {
    localStorage.setItem(SAVED_KEY, JSON.stringify(m));
  } catch {
    /* storage full or blocked: fine, it's only a head start */
  }
}

/** Keeps the strongest picks near the top while still mixing things up. */
function deal(picks: Pick[], seed: number) {
  if (!seed) return picks;
  let x = seed;
  const rand = () => ((x = (x * 9301 + 49297) % 233280) / 233280);
  return picks
    .map((p, i) => ({ p, k: i + rand() * picks.length * 0.9 }))
    .sort((a, b) => a.k - b.k)
    .map((v) => v.p);
}

export function ListenNext() {
  const api = getDiscovery();
  const toast = useToast();
  const [model, setModel] = useState<Model | null>(() => loadSaved());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [genre, setGenre] = useState<string | null>(null);
  const [seed, setSeed] = useState(0);
  const [hidden, setHidden] = useState<Set<string>>(new Set());

  const load = useCallback(
    async (refresh = false) => {
      if (!api) return;
      setLoading(true);
      setError(null);
      try {
        // Pull in what was just played so the picks reflect it.
        const cloud = getCloudApi();
        if (cloud) await cloud.sync().catch(() => {});
        else {
          const recent = await getSource()?.getRecentlyPlayed().catch(() => null);
          if (recent) await mergePlays(db, recent);
        }
        const m = await api.listenNext(refresh);
        setModel(m);
        save(m);
      } catch (e) {
        setError(e);
      } finally {
        setLoading(false);
      }
    },
    [api],
  );
  useEffect(() => void load(), [load]);

  const crate = useLiveQuery(() => db.crate.toArray(), [], [] as CrateEntry[]);
  const saved = useMemo(() => new Map(crate.map((e) => [artistKey(e.name), e] as const)), [crate]);

  if (!api) {
    return (
      <div className="page">
        <EmptyState title={IS_LITE ? 'Listen next needs an invite' : 'Listen next needs your backend'} actions={<Link className="btn btn-primary" to="/settings">Open settings</Link>}>
          {IS_LITE
            ? 'Connect Spotify and open the share link you were sent to get listening suggestions.'
            : 'Connect this device to your Crate Digger server to get listening suggestions.'}
        </EmptyState>
      </div>
    );
  }

  const hide = (p: Pick) => {
    setHidden((h) => new Set(h).add(p.key));
    api.hidePick(p.key).then(
      () => toast(`Got it. ${p.kind === 'artist' ? p.artist : p.title} won't come up again.`),
      (e) => toast(friendlyError(e)),
    );
  };

  const sections = (model?.sections ?? []).map((s) => ({
    ...s,
    picks: deal(
      s.picks.filter((p) => !hidden.has(p.key) && (!genre || p.genres.includes(genre))),
      seed && seed + s.id.length,
    ),
  }));
  const nothing = model && sections.every((s) => !s.picks.length);

  return (
    <div className="page listen-page">
      <header className="page-header">
        <div>
          <p className="eyebrow">What to put on right now</p>
          <h1>Listen next</h1>
        </div>
        <div className="button-row" style={{ flexWrap: 'nowrap' }}>
          <button className="icon-btn" onClick={() => setSeed(Math.floor(Math.random() * 1e6) + 1)} aria-label="Shuffle the picks" disabled={!model}>
            <IconShuffle />
          </button>
          <button className={`icon-btn ${loading ? 'spinning' : ''}`} onClick={() => void load(true)} disabled={loading} aria-label="Rebuild picks">
            <IconRefresh />
          </button>
        </div>
      </header>

      {model && model.genres.length > 0 && (
        <div className="chips" role="group" aria-label="Pick a mood">
          <button className="chip" aria-pressed={!genre} onClick={() => setGenre(null)}>
            All
          </button>
          {model.genres.map((g) => (
            <button key={g.name} className="chip" aria-pressed={genre === g.name} onClick={() => setGenre(genre === g.name ? null : g.name)}>
              {g.name}
            </button>
          ))}
        </div>
      )}

      {error != null && <ErrorBanner message={friendlyError(error)} onRetry={() => void load()} />}
      {model?.partial && (
        <div className="banner info">
          <span>Still getting to know some of your artists. More picks will appear within the hour, or tap refresh.</span>
        </div>
      )}
      {model?.notes?.map((n) => (
        <div key={n} className="banner info">
          <span>{n}</span>
        </div>
      ))}

      {!model && loading ? (
        <>
          <p className="meta" style={{ marginTop: 16 }}>
            Going through your plays and your crate… the very first time takes up to 20 seconds.
          </p>
          <SkeletonRows count={6} />
        </>
      ) : nothing ? (
        <EmptyState title={genre ? `Nothing for ${genre} right now` : 'Nothing to suggest yet'}>
          {genre
            ? 'Try another mood, or All.'
            : 'Listen to some music and save a few artists to your crate; picks build from both.'}
        </EmptyState>
      ) : (
        sections.map(
          (s) =>
            s.picks.length > 0 && (
              <section key={s.id}>
                <h2 className="section-title">{s.title}</h2>
                <p className="meta section-hint">{s.hint}</p>
                <PickList
                  key={`${s.id}|${genre}|${seed}`}
                  picks={s.picks}
                  show={PER_SECTION}
                  saved={saved}
                  onHide={hide}
                  via={(p) => `via Listen next → ${s.title.replace('…', '')}: ${p.reason}`.slice(0, 200)}
                />
              </section>
            ),
        )
      )}

      {model && (
        <p className="meta" style={{ marginTop: 24 }}>
          Picks from {new Date(model.builtAt).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}. They refresh by
          themselves every couple of hours.
        </p>
      )}
    </div>
  );
}
