/**
 * Catalyst Job function entry ("poller"). Triggered every 15 minutes by a Job Scheduling
 * cron. Stores any new plays so history grows beyond Spotify's 50-play window.
 */
import { zcAuth } from '@zcatalyst/auth';
import { NoSqlKv } from './nosql-kv';
import { pollOnce } from './poll';
import { Repo } from './repo';
import { spotifySource } from './spotify';
import { nodeDeps } from './http';
import { makeSources } from './discovery/genre';
import { refreshListenNextIfStale } from './listen-next';

interface JobContext {
  closeWithSuccess: () => void;
  closeWithFailure: () => void;
}

export default async function poller(_jobRequest: unknown, context: JobContext) {
  try {
    const app = await zcAuth.init(context as never);
    const repo = new Repo(new NoSqlKv(app, process.env.NOSQL_TABLE || 'cratedigger'));
    const { SPOTIFY_CLIENT_ID: clientId, SPOTIFY_CLIENT_SECRET: clientSecret, PUBLIC_URL } = process.env;
    const source =
      clientId && clientSecret
        ? spotifySource(
            { clientId, clientSecret, redirectUri: `${(PUBLIC_URL ?? '').replace(/\/+$/, '')}/server/api/auth/callback` },
            repo,
            nodeDeps,
          )
        : null;
    const r = await pollOnce(repo, source);
    console.log('[crate-digger] poll', JSON.stringify(r));
    // Keep "Listen next" ready so the tab opens instantly. Best effort: never fails the poll.
    try {
      const { LASTFM_API_KEY, DISCOGS_TOKEN } = process.env;
      const src = makeSources(
        { fetch: nodeDeps.fetch, sleep: nodeDeps.sleep, now: nodeDeps.now },
        { lastfmKey: LASTFM_API_KEY, discogsToken: DISCOGS_TOKEN },
      );
      const rebuilt = await refreshListenNextIfStale({ src, repo, spotify: source, now: Date.now() }, 240_000);
      if (rebuilt) console.log('[crate-digger] listen-next rebuilt');
    } catch (e) {
      console.warn('[crate-digger] listen-next refresh failed', e);
    }
    await warmApi(PUBLIC_URL);
    if (r.ok) context.closeWithSuccess();
    else context.closeWithFailure();
  } catch (e) {
    console.error('[crate-digger] poll fatal', e);
    context.closeWithFailure();
  }
}

/**
 * Ping the api function so it is less likely to be asleep (a slow "cold start") when the app is
 * next opened. Best effort: never fails the poll.
 */
async function warmApi(publicUrl: string | undefined) {
  if (!publicUrl) return;
  try {
    await fetch(`${publicUrl.replace(/\/+$/, '')}/server/api/health`, { signal: AbortSignal.timeout(10_000) });
  } catch {
    // ignore
  }
}
