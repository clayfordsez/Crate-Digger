import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { CloudApi, type BackendStatus } from '../cloud/api';
import type { SyncState } from '../cloud/sync';
import { ErrorBanner } from '../components/States';
import { useToast } from '../components/Toast';
import { exportBackup, importBackup, parseBackup } from '../lib/backup';
import { db } from '../lib/db';
import { relativeTime, formatDate } from '../lib/format';
import { currentMode, getCloudApi, onSyncState, requestSync } from '../lib/runtime';
import { LiteSetup, SharePanel } from '../lite/LiteSetup';
import { IS_LITE, getAppKey, getBackendUrl, isDemoMode, setAppKey, setBackendUrl, setDemoMode, widgetPairingLink } from '../lib/settings';
import { friendlyError } from '../spotify/errors';

const APK_URL = import.meta.env.VITE_APK_URL as string | undefined;

export function Settings() {
  const toast = useToast();
  const mode = currentMode();
  const demo = isDemoMode();
  const [params, setParams] = useSearchParams();
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const counts = useLiveQuery(async () => ({
    crate: await db.crate.count(),
    releases: await db.releases.count(),
    plays: await db.plays.count(),
    pending: await db.outbox.count(),
  }));

  // Result of the Spotify sign-in round trip (the backend redirects here).
  const spotifyError = params.get('spotify_error');
  useEffect(() => {
    if (params.get('spotify') === 'connected') {
      toast('Spotify connected. Listening history is being collected.');
      setParams({}, { replace: true });
    }
  }, [params, setParams, toast]);

  useEffect(() => {
    navigator.storage?.persisted?.().then(setPersisted).catch(() => setPersisted(null));
    if (location.hash.endsWith('#demo')) document.getElementById('demo')?.scrollIntoView();
  }, []);

  const toggleDemo = () => {
    setDemoMode(!demo);
    window.location.reload(); // demo uses a separate database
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
      const api = getCloudApi();
      const r = api ? await api.importBackup(backup) : await importBackup(db, backup);
      if (api) await requestSync();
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

      {spotifyError && (
        <ErrorBanner
          message={`Spotify sign-in failed: ${spotifyError}`}
          action={
            <button className="btn btn-sm btn-ghost" onClick={() => setParams({}, { replace: true })}>
              Dismiss
            </button>
          }
        />
      )}

      {!demo && (IS_LITE ? <LiteSetup /> : mode === 'cloud' ? <CloudPanel /> : <PairPanel />)}

      {mode === 'cloud' && <SharePanel getCode={() => getCloudApi()!.liteInvite()} />}

      {mode === 'cloud' && (
        <section className="panel" aria-labelledby="widget-h">
          <h2 id="widget-h">Android widget</h2>
          <p>
            Install the Crate Digger widget app, then tap <strong>Pair widget</strong> on this phone. Add the widget to
            your home screen and tap it while something is playing to save that artist.
          </p>
          <div className="button-row">
            <a className="btn btn-sm btn-primary" href={widgetPairingLink()}>
              Pair widget
            </a>
            {APK_URL && (
              <a className="btn btn-sm" href={APK_URL} target="_blank" rel="noreferrer">
                Download widget app
              </a>
            )}
          </div>
        </section>
      )}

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
          {mode === 'cloud'
            ? 'Your crate and full listening history live in your Zoho Catalyst project. This device keeps a copy for offline use.'
            : mode === 'lite' || (IS_LITE && !demo)
              ? 'Your crate and listening history live only in this browser. Export a backup now and then, and before switching phones.'
              : demo
              ? 'Demo data lives only on this device.'
              : 'Not connected to a backend: data lives only on this device.'}
        </p>
        <dl className="kv">
          <dt>Artists</dt>
          <dd>{counts?.crate ?? '–'}</dd>
          <dt>Release notes</dt>
          <dd>{counts?.releases ?? '–'}</dd>
          <dt>Plays here</dt>
          <dd>{counts?.plays ?? '–'}</dd>
          {mode === 'cloud' && (
            <>
              <dt>Unsynced</dt>
              <dd>{counts?.pending ?? '–'}</dd>
            </>
          )}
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
          <li>
            {IS_LITE
              ? 'Spotify only exposes your last 50 plays. Crate Digger saves them whenever it’s open, so open it every day or so to keep your history complete.'
              : 'Spotify only exposes your last 50 plays. The backend checks every 15 minutes and keeps everything it sees.'}
          </li>
          <li>Spotify doesn’t mark autoplay. “Off-album” is a hint based on where a track was played from.</li>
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

/** First-run: enter the app key (and backend URL when not served by Catalyst). */
function PairPanel() {
  const [url, setUrl] = useState(getBackendUrl());
  const [key, setKey] = useState(getAppKey());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sameOrigin = import.meta.env.VITE_CLOUD === '1';

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const base = (url || window.location.origin).trim();
      await new CloudApi(base, key.trim()).status();
      setBackendUrl(base);
      setAppKey(key);
      window.location.reload();
    } catch (e) {
      setError(friendlyError(e));
      setBusy(false);
    }
  };

  return (
    <section className="panel" aria-labelledby="pair-h">
      <h2 id="pair-h">Connect this device</h2>
      <p>Enter the app key you set as the <code>APP_KEY</code> secret when deploying. It stays on this device.</p>
      {!sameOrigin && (
        <>
          <label className="label" htmlFor="burl">
            Backend URL
          </label>
          <input
            id="burl"
            className="field"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://your-project.catalystserverless.com"
            autoComplete="off"
            spellCheck={false}
            style={{ marginBottom: 12 }}
          />
        </>
      )}
      <label className="label" htmlFor="akey">
        App key
      </label>
      <input
        id="akey"
        className="field"
        type="password"
        value={key}
        onChange={(e) => setKey(e.target.value)}
        autoComplete="current-password"
        spellCheck={false}
      />
      {error && <ErrorBanner message={error} />}
      <button
        className="btn btn-primary btn-block"
        style={{ marginTop: 12 }}
        disabled={busy || key.trim().length < 16}
        onClick={() => void save()}
      >
        {busy ? 'Checking…' : 'Connect'}
      </button>
    </section>
  );
}

function CloudPanel() {
  const toast = useToast();
  const api = getCloudApi()!;
  const [status, setStatus] = useState<BackendStatus | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [sync, setSync] = useState<SyncState>('idle');

  const load = useCallback(async () => {
    try {
      setStatus(await api.status());
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => onSyncState((s) => setSync(s)), []);

  const connect = async () => {
    try {
      const { url } = await api.startAuth();
      window.location.assign(url);
    } catch (e) {
      toast(friendlyError(e));
    }
  };

  const disconnect = async () => {
    if (!confirm('Disconnect Spotify? History collection stops until you reconnect. Your crate is kept.')) return;
    await api.disconnect().catch((e) => toast(friendlyError(e)));
    void load();
  };

  const forget = () => {
    if (!confirm('Remove the app key from this device? Your data stays in the cloud.')) return;
    setAppKey('');
    window.location.reload();
  };

  const s = status?.stats;
  return (
    <section className="panel" aria-labelledby="cloud-h">
      <h2 id="cloud-h">Cloud &amp; Spotify</h2>
      {error != null && <ErrorBanner message={friendlyError(error)} onRetry={() => void load()} />}
      {status && (
        <>
          <dl className="kv">
            <dt>Spotify</dt>
            <dd>
              {status.connected
                ? `Connected${status.connectedAt ? ` · ${formatDate(status.connectedAt)}` : ''}`
                : status.spotifyConfigured
                  ? 'Not connected'
                  : 'Server is missing Spotify credentials'}
            </dd>
            <dt>Last check</dt>
            <dd>
              {s?.lastPollAt ? `${relativeTime(s.lastPollAt)}${s.lastPollOk === false ? ` — failed: ${s.lastPollError}` : ''}` : 'never'}
            </dd>
            <dt>Plays kept</dt>
            <dd>{(s?.totalPlays ?? 0).toLocaleString()}</dd>
            <dt>Sync</dt>
            <dd>{sync === 'syncing' ? 'syncing…' : sync === 'offline' ? 'offline — will retry' : sync === 'error' ? 'error — will retry' : 'up to date'}</dd>
          </dl>
          {!!s?.gaps?.length && (
            <p>
              ⚠ {s.gaps.length} possible gap{s.gaps.length > 1 ? 's' : ''} in history (more than 50 plays between checks).
              Latest: {formatDate(s.gaps[s.gaps.length - 1].from)}.
            </p>
          )}
          <div className="button-row">
            <button className="btn btn-sm btn-primary" onClick={() => void connect()} disabled={!status.spotifyConfigured}>
              {status.connected ? 'Reconnect Spotify' : 'Connect Spotify'}
            </button>
            <button className="btn btn-sm" onClick={() => void requestSync().then(load)}>
              Sync now
            </button>
            {status.connected && (
              <button className="btn btn-sm btn-ghost" onClick={() => void disconnect()}>
                Disconnect Spotify
              </button>
            )}
          </div>
          <details style={{ marginTop: 14 }}>
            <summary className="meta">Setup details</summary>
            <dl className="kv" style={{ marginTop: 10 }}>
              <dt>Redirect URI</dt>
              <dd>
                <code>{status.redirectUri}</code>
              </dd>
              <dt>Backend</dt>
              <dd>
                <code>{api.base}</code>
              </dd>
            </dl>
            <div className="button-row">
              <button
                className="btn btn-sm"
                onClick={() =>
                  void api
                    .selfTest()
                    .then((r) =>
                      toast(r.ok ? 'Storage self-test passed.' : `Self-test failed: ${Object.entries(r.checks).filter(([, v]) => v !== 'ok').map(([k, v]) => `${k}: ${v}`).join('; ')}`),
                    )
                    .catch((e) => toast(friendlyError(e)))
                }
              >
                Run storage self-test
              </button>
              <button className="btn btn-sm btn-ghost" onClick={forget}>
                Forget app key on this device
              </button>
            </div>
          </details>
        </>
      )}
    </section>
  );
}
