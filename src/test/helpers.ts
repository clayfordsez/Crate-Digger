import { CrateDB } from '../lib/db';
import type { Play, TrackInfo } from '../lib/types';

let n = 0;
export function freshDb() {
  return new CrateDB(`test-${Date.now()}-${n++}`);
}

export function memoryStore() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    map: m,
  };
}

export function track(id: string, albumId: string, artistIds: string[] = ['a1']): TrackInfo {
  return {
    id,
    name: `Track ${id}`,
    durationMs: 200_000,
    artists: artistIds.map((a) => ({ id: a, name: `Artist ${a}` })),
    album: { id: albumId, name: `Album ${albumId}` },
  };
}

export function play(playedAt: string, t: TrackInfo, context: Play['context']): Play {
  return { playedAt, track: t, context };
}

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}
