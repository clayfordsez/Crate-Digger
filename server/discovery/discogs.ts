import { fetchJson, type SourceDeps } from './fetch';

/**
 * Discogs database search (needs a free personal access token). Styles are Discogs' fixed
 * sub-genre list ("Dub", "Roots Reggae", "Shoegaze", …), so a genre only matches when it
 * is also a Discogs style.
 */
export interface DiscogsResult {
  id: number;
  type: string;
  title: string;
  year?: string;
  country?: string;
  format?: string[];
  community?: { have?: number; want?: number };
}

/** Discogs country names differ from ISO codes for a few big ones. */
const COUNTRY: Record<string, string> = { GB: 'UK', US: 'US', JM: 'Jamaica', DE: 'Germany', FR: 'France', JP: 'Japan', NL: 'Netherlands', IT: 'Italy', CA: 'Canada', AU: 'Australia' };

/** "Jah Shaka (2) - Commandments Of Dub" → artist "Jah Shaka", title "Commandments Of Dub". */
export function splitTitle(t: string): { artist: string; title: string } {
  const i = t.indexOf(' - ');
  if (i < 0) return { artist: '', title: t };
  return { artist: t.slice(0, i).replace(/\*$/, '').replace(/\s*\(\d+\)$/, '').trim(), title: t.slice(i + 3).trim() };
}

/** "uk garage" → "UK Garage"; "roots reggae" → "Roots Reggae". */
export function styleName(genre: string) {
  return genre
    .split(' ')
    .map((w) => (w.length <= 2 ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');
}

export class Discogs {
  private readonly deps: SourceDeps;
  private readonly token: string;
  constructor(deps: SourceDeps, token: string) {
    this.deps = deps;
    this.token = token;
  }

  private search(params: Record<string, string>) {
    const qs = new URLSearchParams({ per_page: '100', ...params });
    return fetchJson<{ results: DiscogsResult[] }>(this.deps, `https://api.discogs.com/database/search?${qs}`, {
      headers: { Authorization: `Discogs token=${this.token}` },
    }).then((r) => r.results ?? []);
  }

  /** Most-collected releases in a style (optionally one country), newest years optional. */
  releases(style: string, { country, year }: { country?: string; year?: number } = {}) {
    const p: Record<string, string> = { type: 'release', style: styleName(style), sort: 'have', sort_order: 'desc' };
    if (country) p.country = COUNTRY[country] ?? country;
    if (year) p.year = String(year);
    return this.search(p);
  }
}
