import type { Lineage } from '../../src/lib/discover';
import { normalizeGenre } from '../../src/lib/discover';
import { fetchJson, type SourceDeps } from './fetch';

const API = 'https://en.wikipedia.org/w/api.php?format=json&formatversion=2&';
const enc = encodeURIComponent;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Title with "music"/"(…)" qualifiers removed, for comparing against a genre name. */
export const bareTitle = (t: string) => normalizeGenre(t.replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+music$/i, ''));

/** Strip citations and comments so they can't leak into field values. */
export function stripNoise(w: string) {
  return w
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<ref[^>]*\/>/gi, '')
    .replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '')
    .replace(/\{\{\s*(?:sfn|efn|refn|cn|citation needed|harvnb)[^{}]*\}\}/gi, '');
}

/** The raw text of an infobox parameter (up to the next "| name =" or the infobox end). */
function param(infobox: string, name: string): string | null {
  const re = new RegExp(`\\|\\s*${name}\\s*=([\\s\\S]*?)(?=\\n\\s*\\|\\s*[\\w ]+?\\s*=|\\n\\}\\})`, 'i');
  return re.exec(infobox)?.[1] ?? null;
}

/** "{{hlist|[[Reggae]]|[[ska]]}}", bullet lists, comma lists → ["reggae", "ska"]. */
export function listValues(raw: string | null): string[] {
  if (!raw) return [];
  const text = raw
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\{\{\s*(?:hlist|flatlist|unbulleted list|ubl|plainlist)\s*\|?/gi, '')
    .replace(/\{\{[^{}]*\}\}/g, '')
    .replace(/[{}]/g, '');
  const seen = new Set<string>();
  return text
    .split(/\||\n|\*|,|·|•|<br\s*\/?>/i)
    .map((s) => s.replace(/'''?/g, '').replace(/\(.*?\)/g, '').trim())
    .filter((s) => s && !s.includes('=') && s.length < 40)
    .map(normalizeGenre)
    .filter((s) => (seen.has(s) ? false : (seen.add(s), true)));
}

const INFOBOX = /\{\{\s*Infobox music genre([\s\S]*?)\n\}\}/i;

export class Wikipedia {
  private readonly deps: SourceDeps;
  constructor(deps: SourceDeps) {
    this.deps = deps;
  }

  private async infobox(title: string): Promise<{ title: string; box: string } | null> {
    const r = await fetchJson<{ parse?: { title: string; wikitext: string } }>(
      this.deps,
      `${API}action=parse&prop=wikitext&section=0&redirects=1&page=${enc(title)}`,
    ).catch(() => null);
    const m = r?.parse && INFOBOX.exec(stripNoise(r.parse.wikitext));
    return m && r?.parse ? { title: r.parse.title, box: m[1] } : null;
  }

  /** Find the genre's article: likely titles first, then a search that must match the name. */
  private async findArticle(genre: string) {
    const g = cap(normalizeGenre(genre));
    for (const t of [`${g} music`, g, `${g} (music)`, `${g} (music genre)`, `${g} (genre)`]) {
      const hit = await this.infobox(t);
      if (hit && bareTitle(hit.title) === normalizeGenre(genre)) return hit;
    }
    const s = await fetchJson<{ query?: { search: { title: string }[] } }>(
      this.deps,
      `${API}action=query&list=search&srlimit=5&srsearch=${enc(`${genre} music genre`)}`,
    ).catch(() => null);
    for (const { title } of s?.query?.search ?? []) {
      if (bareTitle(title) !== normalizeGenre(genre)) continue; // "steppers" must not land on "Bassline"
      const hit = await this.infobox(title);
      if (hit) return hit;
    }
    return null;
  }

  async lineage(genre: string): Promise<Lineage | null> {
    const hit = await this.findArticle(genre);
    if (!hit) return null;
    const summary = await fetchJson<{ extract?: string }>(
      this.deps,
      `https://en.wikipedia.org/api/rest_v1/page/summary/${enc(hit.title.replace(/ /g, '_'))}`,
    ).catch(() => null);
    const self = normalizeGenre(genre);
    const field = (...names: string[]) =>
      [...new Set(names.flatMap((n) => listValues(param(hit.box, n))))].filter((v) => v !== self);
    return {
      title: hit.title,
      url: `https://en.wikipedia.org/wiki/${enc(hit.title.replace(/ /g, '_'))}`,
      summary: summary?.extract ? trimSummary(summary.extract) : undefined,
      origins: field('stylistic_origins'),
      derivatives: field('derivatives', 'derivative_forms'),
      subgenres: field('subgenres'),
      fusions: field('fusiongenres', 'fusion_genres'),
    };
  }
}

/** First ~3 sentences. */
export function trimSummary(s: string, max = 480) {
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const end = cut.lastIndexOf('. ');
  return end > 120 ? cut.slice(0, end + 1) : `${cut.trimEnd()}…`;
}
