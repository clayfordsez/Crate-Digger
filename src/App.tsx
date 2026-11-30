import { useEffect, useState } from 'react';
import { HashRouter, NavLink, Route, Routes } from 'react-router';
import { IconArchive, IconCrate, IconDial, IconRecord } from './components/icons';
import { ToastProvider } from './components/Toast';
import { EmptyState } from './components/States';
import { currentMode, resetSource, seedDemo } from './lib/runtime';
import { getClientId } from './lib/settings';
import { ArtistDetail } from './pages/ArtistDetail';
import { Crate } from './pages/Crate';
import { Explored } from './pages/Explored';
import { RecentPlays } from './pages/RecentPlays';
import { Search } from './pages/Search';
import { Settings } from './pages/Settings';
import { completeLogin } from './spotify/auth';
import { friendlyError } from './spotify/errors';

const TABS = [
  { to: '/', label: 'Recent', icon: IconRecord, end: true },
  { to: '/crate', label: 'Crate', icon: IconCrate },
  { to: '/explored', label: 'Explored', icon: IconArchive },
  { to: '/settings', label: 'Settings', icon: IconDial },
];

function TabBar() {
  return (
    <nav className="tabbar" aria-label="Primary">
      <ul>
        {TABS.map(({ to, label, icon: Icon, end }) => (
          <li key={to}>
            <NavLink to={to} end={end} className={({ isActive }) => (isActive ? 'active' : '')}>
              <Icon />
              {label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Handles the OAuth redirect (?code=…) before the router renders. */
function useBoot() {
  const [state, setState] = useState<{ ready: boolean; error?: string }>({ ready: false });
  useEffect(() => {
    (async () => {
      const search = window.location.search;
      if (search.includes('code=') || search.includes('error=')) {
        try {
          await completeLogin(search, getClientId());
          resetSource();
        } catch (e) {
          setState({ ready: true, error: friendlyError(e) });
        } finally {
          // Strip ?code= from the URL so a refresh doesn't replay it.
          window.history.replaceState(null, '', window.location.pathname + '#/');
        }
      }
      if (currentMode() === 'demo') await seedDemo().catch(() => {});
      setState((s) => ({ ...s, ready: true }));
    })();
  }, []);
  return state;
}

export function App() {
  const boot = useBoot();
  if (!boot.ready) {
    return (
      <div className="app">
        <EmptyState title="Dropping the needle…" />
      </div>
    );
  }
  return (
    <HashRouter>
      <ToastProvider>
        <div className="app">
          {boot.error && (
            <div className="page">
              <div className="banner" role="alert" style={{ marginTop: 16 }}>
                {boot.error}
              </div>
            </div>
          )}
          <main>
            <Routes>
              <Route path="/" element={<RecentPlays />} />
              <Route path="/crate" element={<Crate />} />
              <Route path="/search" element={<Search />} />
              <Route path="/explored" element={<Explored />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="/artist/:id" element={<ArtistDetail />} />
              <Route path="*" element={<EmptyState title="Wrong groove">That page doesn’t exist.</EmptyState>} />
            </Routes>
          </main>
          <TabBar />
        </div>
      </ToastProvider>
    </HashRouter>
  );
}
