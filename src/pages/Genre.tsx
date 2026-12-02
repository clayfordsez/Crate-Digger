import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { genrePath } from '../components/GenreInput';
import { IconBack, IconCheck, IconExternal, IconPlus, IconRefresh } from '../components/icons';
import { EmptyState, ErrorBanner, SkeletonRows } from '../components/States';
import { useToast } from '../components/Toast';
import { describeExisting } from '../components/useCrate';
import { removeFromCrate } from '../lib/crate';
import { db } from '../lib/db';
import {
  allMusicSearchUrl,
  artistKey,
  countryName,
  rymGenreSearchUrl,
  SOURCE_LABEL,
  spotifySearchUrl,
  type DiscoveredArtist,
  type DiscoveredRelease,
  type DiscoverSource,
  type GenrePage,
} from '../lib/discover';
import { useLiveQuery } from 'dexie-react-hooks';
import { getCloudApi } from '../lib/runtime';
import type { CrateEntry } from '../lib/types';
import { friendlyError } from '../spotify/errors';

const titleCase = (s: string) => s.replace(/\b\p{L}/gu, (c) => c.toUpperCase());

export function Genre() {
  const { name: raw = '' } = useParams();
  const genre = decodeURIComponent(raw);
  const [params, setParams] = useSearchParams();
  const country = params.get('country') ?? undefined;
  const fromMbid = params.get('fromMbid') ?? undefined;
  const fromName = params.get('fromName') ?? undefined;
  const navigate = useNavigate();
  const api = getCloudApi();

  const [page, setPage] = useState<GenrePage | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(
    async (refresh = false) => {
      if (!api) return;
      setLoading(true);
      setError(null);
      try {
        setPage(await api.genrePage({ name: genre, country, fromMbid, fromName, refresh }));
      } catch (e) {
        setError(e);
      } finally {
        setLoading(false);
      }
    },
    [api, genre, country, fromMbid, fromName],
  );

  useEffect(() => {
    setPage(null);
    void load();
  }, [load]);

  const crate = useLiveQuery(() => db.crate.toArray(), [], [] as CrateEntry[]);
  const savedByName = useMemo(() => new Map(crate.map((e) => [artistKey(e.name), e] as const)), [crate]);

  const setCountry = (c?: string) => {
    const p = new URLSearchParams(params);
    if (c) p.set('country', c);
    else p.delete('country');
    setParams(p, { replace: true });
  };

  if (!api) {
    return (
      <div className="page">
        <EmptyState title="Genre digging needs your backend" actions={<Link className="btn btn-primary" to="/settings">Open settings</Link>}>
          Connect this device to your Crate Digger server to explore genres.
        </EmptyState>
      </div>
    );
  }

  const countries = [...new Set([...(page?.countries ?? []), ...(country ? [country] : [])])];
  const via = (section: string) => `via ${genre}${country ? ` (${countryName(country)})` : ''} → ${section}${fromName ? ` (from ${fromName})` : ''}`;

  return (
    <div className="page genre-page">
      <div className="back-row" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
        <button className="icon-btn" onClick={() => navigate(-1)} aria-label="Back">
          <IconBack />
        </button>
        <button className={`icon-btn ${loading ? 'spinning' : ''}`} onClick={() => void load(true)} disabled={loading} aria-label="Refresh genre">
          <IconRefresh />
        </button>
      </div>
      <header className="page-header" style={{ paddingTop: 0 }}>
        <div>
          <p className="eyebrow">Genre dig{fromName ? ` · from ${fromName}` : ''}</p>
          <h1>{titleCase(genre)}</h1>
        </div>
      </header>

      {(countries.length > 0 || country) && (
        <div className="chips" role="group" aria-label="Filter by country">
          <button className="chip" aria-pressed={!country} onClick={() => setCountry()}>
            Everywhere
          </button>
          {countries.map((c) => (
            <button key={c} className="chip" aria-pressed={country === c} onClick={() => setCountry(c)}>
              {countryName(c)}
            </button>
          ))}
        </div>
      )}

      {error != null && <ErrorBanner message={friendlyError(error)} onRetry={() => void load()} />}
      {page && page.unavailable.length > 0 && (
        <div className="banner info">
          <span>
            {page.unavailable.map((s) => SOURCE_LABEL[s]).join(' and ')} didn&rsquo;t answer this time, so some sections may be thin. Tap
            refresh to try again.
          </span>
        </div>
      )}

      {loading && !page ? (
        <>
          <p className="meta" style={{ marginTop: 16 }}>
            Digging through the archives… a first visit to a genre can take 15 seconds.
          </p>
          <SkeletonRows count={6} />
        </>
      ) : page ? (
        <>
          <Lineage page={page} from={{ mbid: fromMbid, name: fromName }} />

          <Section title="The essentials" hint="Artists who define the genre: tagged by listeners on MusicBrainz and Last.fm, weighted by ListenBrainz listeners and Discogs collectors.">
            {page.essentials.length ? (
              <ArtistList artists={page.essentials} via={via('essentials')} saved={savedByName} />
            ) : (
              <p className="meta">No artists are tagged {genre} yet{country ? ` in ${countryName(country)}` : ''}. Try a broader genre from the family tree above.</p>
            )}
          </Section>

          <Section
            title="Kindred spirits"
            hint={page.kindredOf ? `Artists that people who listen to ${page.kindredOf} also play (Last.fm and ListenBrainz).` : undefined}
          >
            {page.kindred.length ? (
              <ArtistList artists={page.kindred} via={via('kindred spirits')} saved={savedByName} />
            ) : (
              <p className="meta">
                {fromName
                  ? `There isn't enough listening data about ${fromName} yet. Try one of the essentials: save them, open them in your crate and dig from there.`
                  : 'Start from an artist (their page → Dig into their genres) to see who sounds like them.'}
              </p>
            )}
          </Section>

          <Section title="New blood" hint="Releases from the past year tagged with this genre (MusicBrainz), plus what collectors are buying (Discogs).">
            {page.newReleases.length ? (
              <ReleaseList releases={page.newReleases} via={via('new blood')} saved={savedByName} />
            ) : (
              <p className="meta">Nothing tagged {genre} from the past year yet.</p>
            )}
          </Section>

          <p className="meta" style={{ marginTop: 24 }}>
            Built {new Date(page.fetchedAt).toLocaleDateString()} from {builtFrom(page)}.
          </p>
        </>
      ) : null}
    </div>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="section-title">{title}</h2>
      {hint && <p className="meta section-hint">{hint}</p>}
      {children}
    </section>
  );
}

function Lineage({ page, from }: { page: GenrePage; from: { mbid?: string; name?: string } }) {
  const l = page.lineage;
  const group = (label: string, items: string[]) =>
    items.length > 0 && (
      <div className="lineage-group">
        <div className="hint-tag">{label}</div>
        <div className="chips wrap">
          {items.map((g) => (
            <Link key={g} className="chip" to={genrePath(g, from)}>
              {g}
            </Link>
          ))}
        </div>
      </div>
    );
  return (
    <Section title="Roots & lineage">
      {l ? (
        <>
          {l.summary && <p className="lineage-summary">{l.summary}</p>}
          {group('Grew out of', l.origins)}
          {group('Led to', l.derivatives)}
          {group('Subgenres', l.subgenres)}
          {group('Fusions', l.fusions)}
        </>
      ) : (
        <p className="meta">Wikipedia has no genre article for {page.genre}. The deep-dive links below may know more.</p>
      )}
      <div className="button-row" style={{ marginTop: 10 }}>
        {l && (
          <a className="btn btn-sm" href={l.url} target="_blank" rel="noreferrer">
            <IconExternal width={14} height={14} /> Wikipedia
          </a>
        )}
        <a className="btn btn-sm" href={allMusicSearchUrl(page.genre)} target="_blank" rel="noreferrer">
          <IconExternal width={14} height={14} /> AllMusic
        </a>
        <a className="btn btn-sm" href={rymGenreSearchUrl(page.genre)} target="_blank" rel="noreferrer">
          <IconExternal width={14} height={14} /> Rate Your Music
        </a>
      </div>
    </Section>
  );
}

/** Save a discovered artist: the server finds them on Spotify and records how you found them. */
function useDiscoverSave() {
  const api = getCloudApi();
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

function SaveButton({ name, entry, busy, onSave }: { name: string; entry?: CrateEntry; busy: boolean; onSave: () => void }) {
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

function ArtistList({ artists, via, saved }: { artists: DiscoveredArtist[]; via: string; saved: Map<string, CrateEntry> }) {
  const { save, busy } = useDiscoverSave();
  return (
    <ul className="crate-list dig-list">
      {artists.map((a) => {
        const entry = saved.get(artistKey(a.name));
        const meta = [a.country && countryName(a.country), a.comment].filter(Boolean).join(' · ');
        return (
          <li key={a.mbid ?? a.name} className="crate-card dig-row">
            <div className="body">
              <div className="name">{a.name}</div>
              {meta && <div className="meta">{meta}</div>}
              {a.reason && <div className="meta reason">{a.reason}</div>}
              <div className="dig-links">
                <a href={a.spotifyId ? `https://open.spotify.com/artist/${a.spotifyId}` : spotifySearchUrl(a.name)} target="_blank" rel="noreferrer">
                  Spotify
                </a>
                <a href={allMusicSearchUrl(a.name)} target="_blank" rel="noreferrer">
                  AllMusic
                </a>
              </div>
            </div>
            <SaveButton name={a.name} entry={entry} busy={busy.has(artistKey(a.name))} onSave={() => void save(a, via)} />
          </li>
        );
      })}
    </ul>
  );
}

function ReleaseList({ releases, via, saved }: { releases: DiscoveredRelease[]; via: string; saved: Map<string, CrateEntry> }) {
  const { save, busy } = useDiscoverSave();
  return (
    <ul className="crate-list dig-list">
      {releases.map((r) => {
        const first = r.artist.split(/ (?:&|and|feat\.?|ft\.?|x|vs\.?|,) /i)[0];
        const entry = saved.get(artistKey(first));
        const meta = [r.date, r.kind, r.collectors ? `${r.collectors.toLocaleString('en')} collectors` : null].filter(Boolean).join(' · ');
        return (
          <li key={`${r.artist}|${r.title}`} className="crate-card dig-row">
            <div className="body">
              <div className="name">{r.title}</div>
              <div className="subtle">{r.artist}</div>
              <div className="meta">{meta}</div>
              <div className="dig-links">
                <a href={spotifySearchUrl(`${first} ${r.title}`)} target="_blank" rel="noreferrer">
                  Play on Spotify
                </a>
              </div>
            </div>
            <SaveButton
              name={first}
              entry={entry}
              busy={busy.has(artistKey(first))}
              onSave={() => void save({ name: first, mbid: r.artist === first ? r.artistMbid : undefined }, `${via}: ${r.title}`)}
            />
          </li>
        );
      })}
    </ul>
  );
}

function builtFrom(page: GenrePage) {
  const used = new Set<DiscoverSource>(['wikipedia', 'musicbrainz']);
  for (const a of [...page.essentials, ...page.kindred, ...page.newReleases]) a.sources.forEach((x) => used.add(x));
  page.unavailable.forEach((x) => used.delete(x));
  const names = [...used].map((x) => SOURCE_LABEL[x]);
  return names.join(', ').replace(/, ([^,]*)$/, ' and $1');
}
