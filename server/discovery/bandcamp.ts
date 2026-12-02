import { USER_AGENT, type SourceDeps } from './fetch';

/**
 * Genre tags artists put on their own Bandcamp releases. New independent bands are nearly
 * always on Bandcamp long before anyone tags them elsewhere. There is no API, so this reads
 * the public release page (MusicBrainz gives us the band's Bandcamp address).
 */
export class Bandcamp {
  private readonly deps: SourceDeps;
  constructor(deps: SourceDeps) {
    this.deps = deps;
  }

  private async page(url: string): Promise<string | null> {
    const res = await this.deps.fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' } });
    return res.ok ? res.text() : null;
  }

  /** Tags from the band's newest release page (or its home page when that is a release). */
  async tags(bandcampUrl: string): Promise<string[]> {
    const home = new URL(bandcampUrl);
    if (!/(^|\.)bandcamp\.com$/.test(home.hostname)) return [];
    const html = await this.page(`${home.origin}/music`);
    if (!html) return [];
    let tags = parseTags(html);
    if (!tags.length) {
      const first = /href="((?:https:\/\/[^"]+)?\/(?:album|track)\/[^"?#]+)/.exec(html)?.[1];
      if (first) {
        const rel = await this.page(new URL(first, home.origin).toString());
        if (rel) tags = parseTags(rel);
      }
    }
    return tags;
  }
}

export function parseTags(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<a[^>]*class="tag"[^>]*>([^<]+)<\/a>/g)) {
    const t = decode(m[1]).trim().toLowerCase();
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

const decode = (s: string) =>
  s.replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
