import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { CrateCard } from '../components/CrateCard';
import { IconSearch } from '../components/icons';
import { EmptyState, SkeletonRows } from '../components/States';
import { closedAt, queryCrate } from '../lib/crate';
import { db } from '../lib/db';
import { requestSync } from '../lib/runtime';
import { formatMonth } from '../lib/format';
import type { CrateEntry, Status } from '../lib/types';

type Filter = 'both' | 'explored' | 'archived' | 'everything';

/**
 * Discovery history: everything you've finished with (explored or archived), newest first,
 * grouped by month — plus "everything" so you can check whether you've ever dug an artist.
 */
export function Explored() {
  const entries = useLiveQuery(() => db.crate.toArray(), []);
  // Pick up artists tagged from the widget (or another device) as soon as you look.
  useEffect(() => void requestSync(), []);
  const releasesHeard = useLiveQuery(() => db.releases.filter((r) => r.explored).count(), []);
  const [text, setText] = useState('');
  const [filter, setFilter] = useState<Filter>('both');

  const stats = useMemo(() => {
    const s = { explored: 0, archived: 0 };
    for (const e of entries ?? []) if (e.status === 'explored' || e.status === 'archived') s[e.status]++;
    return s;
  }, [entries]);

  const groups = useMemo(() => {
    const statuses: Status[] | undefined =
      filter === 'both' ? ['explored', 'archived'] : filter === 'everything' ? undefined : [filter];
    const list = queryCrate(entries ?? [], { text, statuses }).sort((a, b) => closedAt(b).localeCompare(closedAt(a)));
    const out: { month: string; items: CrateEntry[] }[] = [];
    for (const e of list) {
      const m = formatMonth(closedAt(e));
      if (out.at(-1)?.month !== m) out.push({ month: m, items: [] });
      out.at(-1)!.items.push(e);
    }
    return out;
  }, [entries, text, filter]);

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <p className="eyebrow">The back catalogue</p>
          <h1>Explored</h1>
        </div>
      </header>

      <div className="stats">
        <div>
          <strong>{stats.explored}</strong>
          <span>Explored</span>
        </div>
        <div>
          <strong>{stats.archived}</strong>
          <span>Archived</span>
        </div>
        <div>
          <strong>{releasesHeard ?? 0}</strong>
          <span>Releases heard</span>
        </div>
      </div>

      <div className="search-field" style={{ marginBottom: 10 }}>
        <IconSearch />
        <input
          className="field"
          type="search"
          placeholder="Have I dug this artist before?"
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label="Search discovery history"
        />
      </div>
      <div className="chips" role="group" aria-label="Filter history">
        {(
          [
            ['both', 'Finished'],
            ['explored', 'Explored'],
            ['archived', 'Archived'],
            ['everything', 'Everything'],
          ] as [Filter, string][]
        ).map(([f, label]) => (
          <button key={f} className="chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>
            {label}
          </button>
        ))}
      </div>

      {entries === undefined ? (
        <SkeletonRows />
      ) : groups.length === 0 ? (
        <EmptyState title={text ? 'Never dug' : 'No history yet'}>
          {text
            ? `“${text}” isn’t in your history — fresh territory.`
            : 'Artists you mark Explored or Archived land here, so you never re-dig the same crate by accident.'}
        </EmptyState>
      ) : (
        groups.map((g) => (
          <section key={g.month} className="month-group">
            <h3>{g.month}</h3>
            <ul className="crate-list">
              {g.items.map((e) => (
                <CrateCard
                  key={e.artistId}
                  entry={e}
                  dateLabel={e.status === 'archived' ? 'Archived' : e.status === 'explored' ? 'Explored' : 'Updated'}
                  date={closedAt(e)}
                />
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}
