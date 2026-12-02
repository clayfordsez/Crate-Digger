import { useState } from 'react';
import { Link } from 'react-router';
import { artistKey } from '../lib/discover';
import { playUrl, type Pick } from '../lib/listen';
import type { CrateEntry } from '../lib/types';
import { genrePath } from './GenreInput';
import { IconClose, IconPlay } from './icons';
import { SaveButton, useDiscoverSave } from './useDiscoverSave';

/** The first credited artist ("A & B", "A feat. B" → "A"): the one we can find on Spotify. */
export const mainArtist = (credit: string) => credit.split(/ (?:&|and|feat\.?|ft\.?|x|vs\.?|,) /i)[0];

const KIND_LABEL = { album: 'Album', track: 'Song', artist: 'Artist' } as const;

export function PickList({
  picks,
  via,
  saved,
  show = 5,
  onHide,
  empty,
}: {
  picks: Pick[];
  /** How you found it, saved with the artist ("via Listen next → …"). */
  via: (p: Pick) => string;
  saved: Map<string, CrateEntry>;
  show?: number;
  onHide?: (p: Pick) => void;
  empty?: React.ReactNode;
}) {
  const [all, setAll] = useState(false);
  const { save, busy } = useDiscoverSave();
  if (!picks.length) return empty ? <p className="meta">{empty}</p> : null;
  const visible = all ? picks : picks.slice(0, show);
  return (
    <>
      <ul className="crate-list pick-list">
        {visible.map((p) => {
          const who = mainArtist(p.artist);
          const entry = saved.get(artistKey(who));
          const title = p.kind === 'artist' ? p.artist : p.title;
          const sub =
            p.kind === 'artist'
              ? p.startWith
                ? `Start with ${p.startWith}`
                : 'Artist'
              : `${KIND_LABEL[p.kind]} · ${p.artist}${p.date ? ` · ${p.date.slice(0, 4)}` : ''}`;
          return (
            <li key={p.key} className="crate-card pick-row">
              {p.imageUrl && <img className="art pick-art" src={p.imageUrl} alt="" loading="lazy" />}
              <div className="body">
                <div className="name">{title}</div>
                <div className="subtle">{sub}</div>
                <div className="meta reason">{p.reason}</div>
                {p.genres.length > 0 && (
                  <div className="pick-tags">
                    {p.genres.map((g) => (
                      <Link key={g} to={genrePath(g)} className="pick-tag">
                        {g}
                      </Link>
                    ))}
                  </div>
                )}
              </div>
              <div className="pick-actions">
                <a className="btn btn-sm play-btn" href={playUrl(p)} target="_blank" rel="noreferrer" aria-label={`Play ${title} on Spotify`}>
                  <IconPlay width={14} height={14} /> Play
                </a>
                <SaveButton
                  name={who}
                  entry={entry}
                  busy={busy.has(artistKey(who))}
                  onSave={() => void save({ name: who, mbid: who === p.artist ? p.mbid : undefined, spotifyId: p.spotifyArtistId }, via(p))}
                />
                {onHide && (
                  <button className="icon-btn hide-btn" onClick={() => onHide(p)} aria-label={`Not for me: hide ${title}`}>
                    <IconClose />
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {picks.length > show && (
        <button className="btn btn-sm show-more" onClick={() => setAll((v) => !v)}>
          {all ? 'Show fewer' : `Show ${picks.length - show} more`}
        </button>
      )}
    </>
  );
}
