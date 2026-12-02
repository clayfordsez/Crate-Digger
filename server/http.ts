import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ApiRequest, ApiResponse } from './app';
import type { Deps } from './spotify';

/** Outbound calls (Spotify) give up after this, so a hung upstream can't hang the request. */
const UPSTREAM_TIMEOUT_MS = 10_000;

export const nodeDeps: Deps = {
  fetch: (input, init) => globalThis.fetch(input, { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS), ...init }),
  now: () => Date.now(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};

const MAX_BODY = 5 * 1024 * 1024;

export function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return resolve(undefined);
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('Request body too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve(undefined);
      try {
        resolve(JSON.parse(raw));
      } catch {
        resolve(undefined);
      }
    });
    req.on('error', reject);
  });
}

export function toApiRequest(req: IncomingMessage, body: unknown): ApiRequest {
  const url = new URL(req.url ?? '/', 'http://local');
  const headers: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(req.headers)) headers[k.toLowerCase()] = Array.isArray(v) ? v[0] : v;
  return { method: req.method ?? 'GET', path: url.pathname, query: url.searchParams, headers, body };
}

export function sendResponse(res: ServerResponse, out: ApiResponse) {
  res.writeHead(out.status, out.headers ?? {});
  if (out.body !== undefined) res.write(typeof out.body === 'string' ? out.body : JSON.stringify(out.body));
  res.end();
}
