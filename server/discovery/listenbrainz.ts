import { fetchJson, type SourceDeps } from './fetch';

// Dataset name from https://labs.api.listenbrainz.org/similar-artists (listening-session based).
const SIMILAR_ALGORITHM = 'session_based_days_7500_session_300_contribution_5_threshold_10_limit_100_filter_True_skip_30';

export interface LbSimilar {
  artist_mbid: string;
  name: string;
  comment?: string;
  score: number;
}

export class ListenBrainz {
  private readonly deps: SourceDeps;
  constructor(deps: SourceDeps) {
    this.deps = deps;
  }

  /** Distinct listener counts by artist MBID (missing artists are simply absent). */
  async listeners(mbids: string[]): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    for (let i = 0; i < mbids.length; i += 250) {
      const rows = await fetchJson<{ artist_mbid: string; total_user_count: number | null }[]>(
        this.deps,
        'https://api.listenbrainz.org/1/popularity/artist',
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ artist_mbids: mbids.slice(i, i + 250) }) },
      );
      for (const r of rows) if (r.total_user_count) out.set(r.artist_mbid, r.total_user_count);
    }
    return out;
  }

  async similar(mbid: string): Promise<LbSimilar[]> {
    return fetchJson<LbSimilar[]>(
      this.deps,
      `https://labs.api.listenbrainz.org/similar-artists/json?artist_mbids=${mbid}&algorithm=${SIMILAR_ALGORITHM}`,
    );
  }
}
