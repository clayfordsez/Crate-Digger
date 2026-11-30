import type { MusicSource } from '../src/lib/source';
import { monthOf, type PollStats, type Repo } from './repo';

export interface PollResult {
  ok: boolean;
  added: number;
  skipped?: 'not_connected';
  gap?: boolean;
  error?: string;
}

const MAX_GAPS_KEPT = 50;

/**
 * Fetch the latest 50 plays and store any we haven't seen. Run every ~15 minutes by the
 * Catalyst cron so history accumulates far beyond Spotify's 50-play window.
 */
export async function pollOnce(repo: Repo, source: MusicSource | null, now = new Date()): Promise<PollResult> {
  const stats: PollStats = await repo.getStats();
  if (!source || !(await repo.getTokens())) {
    return { ok: true, added: 0, skipped: 'not_connected' };
  }
  try {
    const plays = await source.getRecentlyPlayed();
    const fresh = plays
      .filter((p) => !stats.lastPlayedAt || p.playedAt > stats.lastPlayedAt)
      .sort((a, b) => a.playedAt.localeCompare(b.playedAt));
    await repo.putPlays(fresh);

    let gap = false;
    // Spotify returned a full page and every item is new → plays older than this page,
    // but newer than our last stored play, can't be retrieved.
    if (stats.lastPlayedAt && plays.length >= 50 && fresh.length === plays.length) {
      gap = true;
      stats.gaps = [
        ...(stats.gaps ?? []),
        { from: stats.lastPlayedAt, to: fresh[0].playedAt, detectedAt: now.toISOString() },
      ].slice(-MAX_GAPS_KEPT);
    }
    if (fresh.length) {
      stats.lastPlayedAt = fresh[fresh.length - 1].playedAt;
      const firstMonth = monthOf(fresh[0].playedAt);
      if (!stats.firstPlayMonth || firstMonth < stats.firstPlayMonth) stats.firstPlayMonth = firstMonth;
      stats.totalPlays = (stats.totalPlays ?? 0) + fresh.length;
    }
    stats.lastPollAt = now.toISOString();
    stats.lastPollOk = true;
    stats.lastPollError = undefined;
    await repo.saveStats(stats);
    return { ok: true, added: fresh.length, gap };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    await repo.saveStats({ ...stats, lastPollAt: now.toISOString(), lastPollOk: false, lastPollError: error });
    return { ok: false, added: 0, error };
  }
}
