/**
 * Local dev server with in-memory storage: `npm run server:dev`.
 *
 * Without SPOTIFY_CLIENT_ID/SECRET it serves the fictional demo catalogue, so the whole
 * cloud flow (pairing, history, sync, widget tagging) can be tried with no accounts.
 * App key defaults to "dev-key-dev-key-dev-key" — enter it in the app's Settings along
 * with Backend URL http://127.0.0.1:8787.
 */
import { createServer } from 'node:http';
import { DemoSource } from '../src/demo/source';
import { handle } from './app';
import { MemoryKv } from './kv';
import { nodeDeps, readBody, sendResponse, toApiRequest } from './http';
import { pollOnce } from './poll';
import { Repo } from './repo';

const kv = new MemoryKv();
const port = Number(process.env.PORT || 8787);
const env: import('./app').Env = {
  APP_KEY: 'dev-key-dev-key-dev-key',
  ALLOWED_ORIGINS: 'http://127.0.0.1:5173,http://127.0.0.1:4173',
  PUBLIC_URL: `http://127.0.0.1:${port}`,
  ...process.env,
};
const fake = !env.SPOTIFY_CLIENT_ID || !env.SPOTIFY_CLIENT_SECRET;
const source = fake ? new DemoSource(50) : undefined;

if (fake) {
  const repo = new Repo(kv);
  await repo.saveTokens({ accessToken: 'demo', refreshToken: 'demo', expiresAt: Date.now() + 864e5, scope: 'demo', connectedAt: new Date().toISOString() });
  await pollOnce(repo, source!);
}

createServer(async (req, res) => {
  const out = await handle(toApiRequest(req, await readBody(req)), { kv, env, deps: nodeDeps, source });
  sendResponse(res, out);
}).listen(port, '127.0.0.1', () =>
  console.log(`crate-digger api on http://127.0.0.1:${port}/server/api ${fake ? '(demo catalogue)' : ''}`),
);
