import { useEffect, useState } from 'react';
import { ErrorBanner } from '../components/States';
import { useToast } from '../components/Toast';
import { resetSource } from '../lib/runtime';
import { getInvite, getSpotifyClientId, setInvite, setSpotifyClientId } from '../lib/settings';
import { friendlyError } from '../spotify/errors';
import { liteConfig } from './api';
import { isSignedIn, redirectUri, signOut, startSignIn, takeSignInResult } from './auth';

const DASHBOARD = 'https://developer.spotify.com/dashboard';

function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const toast = useToast();
  return (
    <button
      className="btn btn-sm"
      onClick={() =>
        navigator.clipboard?.writeText(text).then(
          () => toast('Copied.'),
          () => toast('Couldn’t copy: select it and copy by hand.'),
        )
      }
    >
      {label}
    </button>
  );
}

/** Lite's first-run: make a Spotify app, paste its Client ID, sign in. Then shows status. */
export function LiteSetup() {
  const toast = useToast();
  const [clientId, setClientId] = useState(getSpotifyClientId());
  const [invite, setInviteField] = useState(getInvite());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [server, setServer] = useState<{ enabled: boolean; lastfm: boolean } | null>(null);
  const signedIn = isSignedIn() && !!getSpotifyClientId();
  const savedId = getSpotifyClientId();

  useEffect(() => {
    const r = takeSignInResult();
    if (r === 'connected') toast('Spotify connected. Your recent plays are loading.');
    else if (r) setError(r);
    liteConfig().then(setServer, () => setServer(null));
  }, [toast]);

  const idOk = /^[0-9a-f]{32}$/i.test(clientId.trim());

  const connect = async () => {
    setBusy(true);
    setError(null);
    try {
      setSpotifyClientId(clientId);
      await startSignIn();
    } catch (e) {
      setError(friendlyError(e));
      setBusy(false);
    }
  };

  const disconnect = () => {
    if (!confirm('Sign out of Spotify on this device? Your crate stays here.')) return;
    signOut();
    resetSource();
    window.location.reload();
  };

  const saveInvite = () => {
    setInvite(invite);
    resetSource();
    toast(invite.trim() ? 'Invite saved. Genre digging and Listen next are on.' : 'Invite removed.');
  };

  if (signedIn) {
    return (
      <section className="panel" aria-labelledby="lite-h">
        <h2 id="lite-h">Spotify</h2>
        {error && <ErrorBanner message={error} />}
        <dl className="kv">
          <dt>Spotify</dt>
          <dd>Connected</dd>
          <dt>Discovery</dt>
          <dd>{!getInvite() ? 'Off: needs an invite code' : server && !server.enabled ? 'Server has it switched off' : 'On'}</dd>
        </dl>
        <div className="button-row">
          <button className="btn btn-sm" onClick={() => void startSignIn().catch((e) => setError(friendlyError(e)))}>
            Reconnect
          </button>
          <button className="btn btn-sm btn-ghost" onClick={disconnect}>
            Sign out
          </button>
        </div>
        <InviteField value={invite} onChange={setInviteField} onSave={saveInvite} />
      </section>
    );
  }

  return (
    <section className="panel lite-setup" aria-labelledby="lite-h">
      <h2 id="lite-h">Set up Crate Digger</h2>
      <p>
        Crate Digger reads what you play on Spotify. To do that, you make your own free Spotify “app” (it takes about two minutes) and
        paste its ID here. Everything stays on this device.
      </p>
      {error && <ErrorBanner message={error} />}

      <ol className="steps">
        <li>
          <strong>Open the Spotify developer dashboard</strong> and log in with your normal Spotify account.
          <div className="button-row">
            <a className="btn btn-sm btn-primary" href={DASHBOARD} target="_blank" rel="noreferrer">
              Open Spotify dashboard
            </a>
          </div>
        </li>
        <li>
          Tap <strong>Create app</strong>. Give it any name and description (like “Crate Digger”).
        </li>
        <li>
          Under <strong>Redirect URIs</strong>, paste this address exactly and tap Add:
          <div className="copy-row">
            <code>{redirectUri()}</code>
            <CopyButton text={redirectUri()} />
          </div>
        </li>
        <li>
          Under “Which API/SDKs are you planning to use?”, tick <strong>Web API</strong>. Agree to the terms and tap <strong>Save</strong>.
        </li>
        <li>
          On your new app’s page, copy the <strong>Client ID</strong> and paste it here. (You don’t need the Client secret.)
          <input
            className="field"
            style={{ marginTop: 8 }}
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            placeholder="32 letters and numbers"
            autoComplete="off"
            spellCheck={false}
            aria-label="Spotify Client ID"
          />
          {clientId.trim() && !idOk && <p className="meta">That doesn’t look like a Client ID yet: it’s 32 letters and numbers.</p>}
        </li>
        <li>
          <button className="btn btn-primary" disabled={!idOk || busy} onClick={() => void connect()}>
            {busy ? 'Opening Spotify…' : savedId ? 'Connect Spotify' : 'Save and connect Spotify'}
          </button>
        </li>
      </ol>
      <p className="meta">
        Spotify asks the person who makes the app to have Premium. If you see “You are not registered for this application”, the
        address in step 3 doesn’t match exactly.
      </p>
      <InviteField value={invite} onChange={setInviteField} onSave={saveInvite} />
    </section>
  );
}

function InviteField({ value, onChange, onSave }: { value: string; onChange: (v: string) => void; onSave: () => void }) {
  const saved = getInvite();
  return (
    <details style={{ marginTop: 14 }} open={!saved}>
      <summary className="meta">Invite code {saved ? '(saved)' : '(came with your share link)'}</summary>
      <p className="meta" style={{ marginTop: 8 }}>
        The invite turns on genre digging, similar artists and Listen next. Your share link fills it in for you.
      </p>
      <div className="copy-row">
        <input
          className="field"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete="off"
          spellCheck={false}
          aria-label="Invite code"
        />
        <button className="btn btn-sm" onClick={onSave} disabled={value.trim() === saved}>
          Save
        </button>
      </div>
    </details>
  );
}

/** For the owner (full app): the link to send friends. */
export function SharePanel({ getCode }: { getCode: () => Promise<{ code: string | null }> }) {
  const [link, setLink] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const show = () =>
    getCode().then(
      ({ code }) => (code ? setLink(`${window.location.origin}/app/lite/index.html?invite=${encodeURIComponent(code)}`) : setError(new Error('Sharing needs an APP_KEY of 16+ characters on the server.'))),
      setError,
    );
  return (
    <section className="panel" aria-labelledby="share-h">
      <h2 id="share-h">Share with friends</h2>
      <p>
        Friends get <strong>Crate Digger Lite</strong>: they sign in with their own Spotify app, and their crate stays on their phone.
        Genre digging and Listen next use your server and your Last.fm key.
      </p>
      {error != null && <ErrorBanner message={friendlyError(error)} />}
      {link ? (
        <>
          <div className="copy-row">
            <code>{link}</code>
            <CopyButton text={link} />
          </div>
          <p className="meta">Only send it to people you trust: anyone with the link can use your discovery server.</p>
        </>
      ) : (
        <button className="btn btn-sm" onClick={() => void show()}>
          Show share link
        </button>
      )}
    </section>
  );
}
