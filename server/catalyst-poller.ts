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
    if (r.ok) context.closeWithSuccess();
    else context.closeWithFailure();
  } catch (e) {
    console.error('[crate-digger] poll fatal', e);
    context.closeWithFailure();
  }
}
