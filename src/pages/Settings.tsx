import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { useToast } from '../components/Toast';
import { exportBackup, importBackup, parseBackup } from '../lib/backup';
import { db } from '../lib/db';
import { currentMode, resetSource } from '../lib/runtime';
import { getClientId, getRedirectUri, isDemoMode, setClientId, setDemoMode } from '../lib/settings';
import { SCOPES, buildAuthorizeUrl, loadToken, logout } from '../spotify/auth';
import { friendlyError } from '../spotify/errors';

export function Settings() {
  const toast = useToast();
  const mode = currentMode();
  const demo = isDemoMode();
  const token = loadToken();
  const [clientId, setClientIdState] = useState(getClientId());
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const counts = useLiveQuery(async () => ({
    crate: await db.crate.count(),
    releases: await db.releases.count(),
    plays: await db.plays.count(),
  }));
  const redirectUri = getRedirectUri();

  useEffect(() => {
    navigator.storage?.persisted?.().then(setPersisted).catch(() => setPersisted(null));
    if (location.hash.endsWith('#demo')) document.getElementById('demo')?.scrollIntoView();
  }, []);

  const connect = async () => {
    const id = clientId.trim();
    if (!id) {
      toast('Enter your Spotify Client ID first.');
      return;
    }
    setClientId(id);
    window.location.assign(await buildAuthorizeUrl(id, redirectUri));
  };

  const disconnect = () => {
    logout();
    resetSource();
    toast('Disconnected from Spotify. Your crate is untouched.');
    window.location.reload();
  };

  const toggleDemo = () => {
    setDemoMode(!demo);
    // Demo uses a separate database; reload to swap cleanly.
    window.location.reload();
  };

  const doExport = async () => {
    const backup = await exportBackup(db);
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `crate-digger-${backup.exportedAt.slice(0, 10)}${demo ? '-demo' : ''}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const doImport = async (file: File) => {
    try {
      const backup = parseBackup(JSON.parse(await file.text()));
      const r = await importBackup(db, backup);
      toast(`Imported ${r.artists} artists and ${r.releases} release notes.`);
    } catch (e) {
      toast(`Import failed: ${friendlyError(e)}`);
    }
  };

  const requestPersist = async () => {
    const ok = await navigator.storage?.persist?.();
    setPersisted(!!ok);
    toast(ok ? 'Storage marked persistent.' : 'The browser declined — installing the app usually helps.');
  };

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Controls</p>
          <h1>Settings</h1>
        </div>
      </header>

      <section className="panel" aria-labelledby="sp-h">
        <h2 id="sp-h">Spotify</h2>
        {mode === 'spotify' ? (
          <>
            <p>Connected. Crate Digger can only <em>read</em> your listening activity.</p>
            <dl className="kv">
              <dt>Scopes</dt>
              <dd>{token?.scope || SCOPES.join(' ')}</dd>
            </dl>
            <button className="btn btn-block" onClick={disconnect}>
              Disconnect
            </button>
          </>
        ) : (
          <>
            <p>
              Create an app in the Spotify Developer Dashboard, add the redirect URI below, then paste its Client ID.
              No client secret is needed (PKCE).
            </p>
            <label className="label" htmlFor="cid">
              Client ID
            </label>
            <input
              id="cid"
              className="field"
              value={clientId}
              onChange={(e) => setClientIdState(e.target.value)}
              placeholder="32-character Client ID"
              autoComplete="off"
              spellCheck={false}
            />
            <dl className="kv" style={{ marginTop: 12 }}>
              <dt>Redirect URI</dt>
              <dd>
                <code>{redirectUri}</code>
              </dd>
              <dt>Scopes</dt>
              <dd>{SCOPES.join(', ')}</dd>
            </dl>
            {new URL(redirectUri).hostname === 'localhost' && (
              <p style={{ color: 'var(--danger)' }}>
                Spotify rejects “localhost” redirect URIs. Open the app at http://127.0.0.1:5173 instead.
              </p>
            )}
            <button className="btn btn-primary btn-block" onClick={() => void connect()} disabled={demo}>
              Connect Spotify
            </button>
            {demo && <p className="meta" style={{ marginTop: 8 }}>Turn off demo mode to connect.</p>}
          </>
        )}
      </section>

      <section className="panel" id="demo" aria-labelledby="demo-h">
        <div className="switch-row">
          <div>
            <h2 id="demo-h">Demo mode</h2>
            <p style={{ margin: 0 }}>Fictional listening history and a separate demo crate. No Spotify needed.</p>
          </div>
          <button className="switch" role="switch" aria-checked={demo} aria-label="Demo mode" onClick={toggleDemo} />
        </div>
      </section>

      <section className="panel" aria-labelledby="data-h">
        <h2 id="data-h">Your data</h2>
        <p>
          Everything lives on this device (IndexedDB){demo ? ' — currently the demo database' : ''}. Export a backup now
          and then, or to move to another device.
        </p>
        <dl className="kv">
          <dt>Artists</dt>
          <dd>{counts?.crate ?? '–'}</dd>
          <dt>Release notes</dt>
          <dd>{counts?.releases ?? '–'}</dd>
          <dt>Plays logged</dt>
          <dd>{counts?.plays ?? '–'}</dd>
          <dt>Persistent</dt>
          <dd>{persisted == null ? 'unknown' : persisted ? 'yes' : 'not yet'}</dd>
        </dl>
        <div className="button-row">
          <button className="btn btn-sm" onClick={() => void doExport()}>
            Export backup
          </button>
          <button className="btn btn-sm" onClick={() => fileRef.current?.click()}>
            Import backup
          </button>
          {persisted === false && (
            <button className="btn btn-sm" onClick={() => void requestPersist()}>
              Keep data safe
            </button>
          )}
          <button
            className="btn btn-sm btn-ghost"
            onClick={() => {
              if (confirm('Clear the local play log? Your crate is not affected.')) void db.plays.clear();
            }}
          >
            Clear play log
          </button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void doImport(f);
            e.target.value = '';
          }}
        />
      </section>

      <section className="panel" aria-labelledby="lim-h">
        <h2 id="lim-h">What Spotify allows</h2>
        <ul className="limitations">
          <li>Spotify doesn’t mark autoplay plays. “Off-album” is a hint based on where a track was played from.</li>
          <li>Only your last 50 plays are available; Crate Digger keeps a growing local log.</li>
          <li>Personal (Development Mode) apps: up to 5 allow-listed users, Premium owner, 10 search results.</li>
          <li>Related artists, top tracks, genres and follower counts aren’t available to personal apps.</li>
          <li>Saving an artist never follows them or changes your Spotify library.</li>
        </ul>
      </section>

      <p className="meta" style={{ textAlign: 'center', marginTop: 24 }}>
        Crate Digger · Discover now. Dig deeper later.
      </p>
    </div>
  );
}
