import { useNavigate } from 'react-router';
import type { ArtistRef, CrateEntry, Discovery, Origin } from '../lib/types';
import { STATUS_LABEL } from '../lib/types';
import { IconPlus } from './icons';

interface Props {
  artist: ArtistRef;
  entry?: CrateEntry;
  busy?: boolean;
  onSave: (artist: ArtistRef, origin: Origin, discovery?: Discovery) => void;
  origin: Origin;
  discovery?: Discovery;
}

/** Artist name pill: tap to save (amber +) or, if already dug, shows its status and opens it. */
export function ArtistChip({ artist, entry, busy, onSave, origin, discovery }: Props) {
  const navigate = useNavigate();
  if (entry) {
    return (
      <button
        type="button"
        className="artist-chip in-crate"
        onClick={() => navigate(`/artist/${artist.id}`)}
        aria-label={`${artist.name}: ${STATUS_LABEL[entry.status]}. Open`}
      >
        <span className="led" data-status={entry.status} />
        <span className="name">{artist.name}</span>
      </button>
    );
  }
  return (
    <button
      type="button"
      className={`artist-chip ${busy ? 'busy' : ''}`}
      disabled={busy}
      onClick={() => onSave(artist, origin, discovery)}
      aria-label={`Save ${artist.name} to crate`}
    >
      <span className="plus">
        <IconPlus />
      </span>
      <span className="name">{artist.name}</span>
    </button>
  );
}
