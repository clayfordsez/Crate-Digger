import { useEffect, useState } from 'react';
import { HashRouter, NavLink, Route, Routes } from 'react-router';
import { IconArchive, IconCrate, IconDial, IconHeadphones, IconRecord } from './components/icons';
import { ToastProvider } from './components/Toast';
import { EmptyState } from './components/States';
import { bootLite } from './lite/auth';
import { currentMode, seedDemo, startCloudSync, startLitePolling } from './lib/runtime';
import { IS_LITE } from './lib/settings';
import { ArtistDetail } from './pages/ArtistDetail';
import { Crate } from './pages/Crate';
import { Explored } from './pages/Explored';
import { Genre } from './pages/Genre';
import { ListenNext } from './pages/ListenNext';
import { RecentPlays } from './pages/RecentPlays';
import { Search } from './pages/Search';
import { Settings } from './pages/Settings';

const TABS = [
  { to: '/', label: 'Recent', icon: IconRecord, end: true },
  { to: '/listen', label: 'Listen', icon: IconHeadphones },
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

/** Seeds demo data or starts background cloud sync before the first render. */
function useBoot() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    (async () => {
      if (IS_LITE) await bootLite().catch(() => {});
      const mode = currentMode();
      if (mode === 'demo') await seedDemo().catch(() => {});
      if (mode === 'cloud') startCloudSync();
      if (mode === 'lite') startLitePolling();
      setReady(true);
    })();
  }, []);
  return ready;
}

export function App() {
  const ready = useBoot();
  if (!ready) {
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
          <main>
            <Routes>
              <Route path="/" element={<RecentPlays />} />
              <Route path="/listen" element={<ListenNext />} />
              <Route path="/crate" element={<Crate />} />
              <Route path="/search" element={<Search />} />
              <Route path="/explored" element={<Explored />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="/artist/:id" element={<ArtistDetail />} />
              <Route path="/genre/:name" element={<Genre />} />
              <Route path="*" element={<EmptyState title="Wrong groove">That page doesn’t exist.</EmptyState>} />
            </Routes>
          </main>
          <TabBar />
        </div>
      </ToastProvider>
    </HashRouter>
  );
}
