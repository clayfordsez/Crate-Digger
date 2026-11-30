import { Link } from 'react-router';
import { formatDate } from '../lib/format';
import type { CrateEntry } from '../lib/types';
import { Artwork } from './Artwork';
import { StatusLabel } from './Status';
import { IconChevron } from './icons';

export function CrateCard({ entry, dateLabel, date }: { entry: CrateEntry; dateLabel?: string; date?: string }) {
  const d = entry.discovery;
  return (
    <li>
      <Link className="crate-card" to={`/artist/${entry.artistId}`}>
        <Artwork src={entry.imageUrl} alt="" />
        <div className="body">
          <StatusLabel status={entry.status} />
          <div className="name">{entry.name}</div>
          <div className="meta">
            {dateLabel ?? 'Dug'} {formatDate(date ?? entry.addedAt)}
            {d?.trackName ? ` · via “${d.trackName}”` : entry.origin === 'search' ? ' · added by search' : ''}
          </div>
          {entry.notes && <div className="note">{entry.notes}</div>}
        </div>
        <IconChevron className="chev" />
      </Link>
    </li>
  );
}
