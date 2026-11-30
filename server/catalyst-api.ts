/**
 * Catalyst Advanced I/O function entry ("api"). Served at /server/api/*.
 * Bundled by scripts/build-catalyst.mjs into catalyst/functions/api/index.js.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { zcAuth } from '@zcatalyst/auth';
import { handle } from './app';
import { NoSqlKv } from './nosql-kv';
import { nodeDeps, readBody, sendResponse, toApiRequest } from './http';

export default async function api(req: IncomingMessage, res: ServerResponse) {
  try {
    // Follows the Catalyst CLI template: the request carries the project credentials.
    const app = await zcAuth.init(req as never);
    const kv = new NoSqlKv(app, process.env.NOSQL_TABLE || 'cratedigger');
    const body = await readBody(req);
    const out = await handle(toApiRequest(req, body), { kv, env: process.env, deps: nodeDeps });
    sendResponse(res, out);
  } catch (e) {
    console.error('[crate-digger] fatal', e);
    sendResponse(res, { status: 500, body: { error: e instanceof Error ? e.message : 'Internal error' }, headers: { 'Content-Type': 'application/json' } });
  }
}
