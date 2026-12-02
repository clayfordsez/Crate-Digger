import { useEffect, useId, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { normalizeGenre } from '../lib/discover';
import { IconSearch } from './icons';

/** Path of a genre page, keeping the artist we started from (for kindred spirits). */
export function genrePath(genre: string, from?: { mbid?: string; name?: string }) {
  const p = new URLSearchParams();
  if (from?.mbid) p.set('fromMbid', from.mbid);
  if (from?.name) p.set('fromName', from.name);
  const qs = p.toString();
  return `/genre/${encodeURIComponent(normalizeGenre(genre))}${qs ? `?${qs}` : ''}`;
}

/** Free-text genre box with suggestions from MusicBrainz's genre list (loaded on first focus). */
export function GenreInput({ from, placeholder = 'Type a genre, e.g. dub' }: { from?: { mbid?: string; name?: string }; placeholder?: string }) {
  const navigate = useNavigate();
  const listId = useId();
  const [value, setValue] = useState('');
  const [names, setNames] = useState<readonly string[] | null>(null);
  const [wantNames, setWantNames] = useState(false);

  useEffect(() => {
    if (!wantNames || names) return;
    let live = true;
    void import('../lib/genre-names').then((m) => live && setNames(m.GENRE_NAMES));
    return () => {
      live = false;
    };
  }, [wantNames, names]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (value.trim()) navigate(genrePath(value, from));
  };

  return (
    <form className="genre-input" onSubmit={submit} role="search">
      <div className="search-field" style={{ flex: 1 }}>
        <IconSearch />
        <input
          className="field"
          type="search"
          list={listId}
          placeholder={placeholder}
          value={value}
          onFocus={() => setWantNames(true)}
          onChange={(e) => setValue(e.target.value)}
          aria-label="Genre"
          autoCapitalize="none"
        />
      </div>
      <datalist id={listId}>{names?.map((n) => <option key={n} value={n} />)}</datalist>
      <button className="btn btn-primary" type="submit" disabled={!value.trim()}>
        Dig
      </button>
    </form>
  );
}
