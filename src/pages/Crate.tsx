import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { CrateCard } from '../components/CrateCard';
import { IconPlus, IconSearch } from '../components/icons';
import { EmptyState, SkeletonRows } from '../components/States';
import { queryCrate, SORT_LABEL, type SortKey } from '../lib/crate';
import { db } from '../lib/db';
import { requestSync } from '../lib/runtime';
import { STATUS_LABEL, STATUSES, type Status } from '../lib/types';

type Filter = 'active' | Status;
const FILTERS: Filter[] = ['active', ...STATUSES];

export function Crate() {
  const entries = useLiveQuery(() => db.crate.toArray(), []);
  // Pick up artists tagged from the widget (or another device) as soon as you look.
  useEffect(() => void requestSync(), []);
  const [text, setText] = useState('');
  const [filter, setFilter] = useState<Filter>('active');
  const [sort, setSort] = useState<SortKey>('added_desc');

  const counts = useMemo(() => {
    const c: Record<Filter, number> = { active: 0, to_explore: 0, exploring: 0, explored: 0, archived: 0 };
    for (const e of entries ?? []) {
      c[e.status]++;
      if (e.status === 'to_explore' || e.status === 'exploring') c.active++;
    }
    return c;
  }, [entries]);

  const list = useMemo(
    () =>
      queryCrate(entries ?? [], {
        text,
        statuses: filter === 'active' ? ['to_explore', 'exploring'] : [filter],
        sort,
      }),
    [entries, text, filter, sort],
  );

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Side B · {counts.active} waiting</p>
          <h1>My Crate</h1>
        </div>
        <Link className="icon-btn" to="/search" aria-label="Add an artist by search">
          <IconPlus />
        </Link>
      </header>

      <div className="toolbar">
        <div className="search-field">
          <IconSearch />
          <input
            className="field"
            type="search"
            placeholder="Search name, notes, track…"
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-label="Search your crate"
          />
        </div>
        <select className="field" value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Sort">
          {(Object.keys(SORT_LABEL) as SortKey[]).map((k) => (
            <option key={k} value={k}>
              {SORT_LABEL[k]}
            </option>
          ))}
        </select>
      </div>

      <div className="chips" role="group" aria-label="Filter by status">
        {FILTERS.map((f) => (
          <button key={f} className="chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>
            {f !== 'active' && <span className="led" data-status={f} />}
            {f === 'active' ? 'Up next' : STATUS_LABEL[f]}
            <span className="count">{counts[f]}</span>
          </button>
        ))}
      </div>

      {entries === undefined ? (
        <SkeletonRows />
      ) : entries.length === 0 ? (
        <EmptyState
          title="Your crate is empty"
          actions={
            <>
              <Link className="btn btn-primary" to="/">
                Browse recent plays
              </Link>
              <Link className="btn" to="/search">
                Search for an artist
              </Link>
            </>
          }
        >
          Tap the amber + next to any artist in your listening history to save them for later.
        </EmptyState>
      ) : list.length === 0 ? (
        <EmptyState title="Nothing in this bin">
          {text ? `No artists match “${text}”.` : 'No artists with this status yet.'}
        </EmptyState>
      ) : (
        <ul className="crate-list" style={{ marginTop: 8 }}>
          {list.map((e) => (
            <CrateCard key={e.artistId} entry={e} />
          ))}
        </ul>
      )}
    </div>
  );
}
