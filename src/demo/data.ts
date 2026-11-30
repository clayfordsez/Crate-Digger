import type { ArtistInfo, Play, Release, TrackInfo } from '../lib/types';
import { classifyRelease } from '../spotify/mapping';
import { demoArt } from './art';

/* All artists, albums and tracks below are fictional. */

interface DemoArtist {
  id: string;
  name: string;
  genres: string[];
  releases: { name: string; type: 'album' | 'single' | 'compilation'; year: number; tracks: string[] }[];
}

const t = (...names: string[]) => names;

export const DEMO_ARTISTS: DemoArtist[] = [
  {
    id: 'demo-velvet-marrow',
    name: 'Velvet Marrow',
    genres: ['slowcore', 'dream pop'],
    releases: [
      { name: 'Low Tide Parlour', type: 'album', year: 2021, tracks: t('Porchlight', 'Salt in the Gears', 'Low Tide Parlour', 'Bramble', 'Ninth Floor Window', 'Copper Wire', 'Lamplighter', 'Undertow Waltz', 'Ferryman', 'Hush Now') },
      { name: 'Glasshouse Psalms', type: 'album', year: 2018, tracks: t('Glasshouse', 'Psalm for a Radiator', 'Orchard Fire', 'Mercy Street Lights', 'The Long Room', 'Ashgrove') },
      { name: 'Paper Lanterns', type: 'single', year: 2023, tracks: t('Paper Lanterns', 'Paper Lanterns (Demo)') },
      { name: 'The Attic Sessions', type: 'single', year: 2020, tracks: t('Attic I', 'Attic II', 'Attic III', 'Attic IV', 'Attic V') },
    ],
  },
  {
    id: 'demo-lantern-coop',
    name: 'The Lantern Cooperative',
    genres: ['afrobeat', 'jazz funk'],
    releases: [
      { name: 'Market Day Ritual', type: 'album', year: 2022, tracks: t('Market Day', 'Brass for the Butcher', 'Okra Song', 'Night Bus to Ikeja', 'Counting Coins', 'Rainmaker', 'Ritual (Reprise)') },
      { name: 'Live at the Union Hall', type: 'compilation', year: 2024, tracks: t('Intro / Tuning', 'Market Day (Live)', 'Rainmaker (Live)', 'Encore') },
      { name: 'Copper & Kola', type: 'single', year: 2019, tracks: t('Copper & Kola', 'Kola Dub', 'Copper (Instrumental)', 'Sunday Horns') },
    ],
  },
  {
    id: 'demo-saltwater-hymnal',
    name: 'Saltwater Hymnal',
    genres: ['folk', 'chamber folk'],
    releases: [
      { name: 'Keel & Compass', type: 'album', year: 2020, tracks: t('Keel', 'Widow’s Walk', 'Compass Rose', 'Herring Run', 'Lighthouse Keeper’s Daughter', 'Drift', 'Ballast', 'Harbour Bells', 'Home Port') },
      { name: 'Foghorn', type: 'single', year: 2022, tracks: t('Foghorn') },
    ],
  },
  {
    id: 'demo-mira-tolvanen',
    name: 'Mira Tolvanen',
    genres: ['ambient', 'modern classical'],
    releases: [
      { name: 'Birch Static', type: 'album', year: 2023, tracks: t('Birch Static', 'Snowmelt', 'Transmitter', 'Kettle Hum', 'Frost on the Aerial', 'Pale Lake') },
      { name: 'Field Recordings Vol. 1', type: 'single', year: 2021, tracks: t('Ferry Deck', 'Train Yard', 'Sauna Stove', 'Rain on Tin', 'Midsummer Insects') },
      { name: 'Kettle Hum (Rework)', type: 'single', year: 2024, tracks: t('Kettle Hum (Rework)') },
    ],
  },
  {
    id: 'demo-dust-ballroom',
    name: 'Dust Ballroom',
    genres: ['post-punk', 'darkwave'],
    releases: [
      { name: 'Concrete Valentines', type: 'album', year: 2019, tracks: t('Concrete Valentine', 'Neon Abbey', 'Static Kiss', 'Parking Structure', 'Mannequin Hymn', 'Last Tram', 'Sodium Glow', 'Exit Wound Waltz') },
      { name: 'Vacant Lots', type: 'album', year: 2016, tracks: t('Vacant Lots', 'Chainlink', 'Overpass', 'Graveyard Shift', 'Vandal Heart') },
      { name: 'Sodium Glow EP', type: 'single', year: 2018, tracks: t('Sodium Glow', 'Fluorescent', 'Nightshift', 'Sodium Glow (Dub)') },
    ],
  },
  {
    id: 'demo-kestrel-pine',
    name: 'Kestrel Pine',
    genres: ['americana', 'alt-country'],
    releases: [
      { name: 'Two-Lane Gospel', type: 'album', year: 2022, tracks: t('Two-Lane Gospel', 'Mile Marker 40', 'Cattle Guard', 'Diner Coffee', 'County Fair', 'Gravel & Grace', 'Last Exit Before Dark') },
      { name: 'Cattle Guard', type: 'single', year: 2022, tracks: t('Cattle Guard', 'Cattle Guard (Acoustic)') },
    ],
  },
  {
    id: 'demo-analog-sister',
    name: 'Analog Sister',
    genres: ['krautrock', 'motorik'],
    releases: [
      { name: 'Autobahn Lullabies', type: 'album', year: 2017, tracks: t('Motor City Lullaby', 'Kilometre Zero', 'Oscillate', 'Fuel Gauge', 'Tunnel Vision', 'Rest Stop') },
      { name: 'Repeater', type: 'album', year: 2021, tracks: t('Repeater', 'Loop Pedal Sunrise', 'Phase', 'Tape Hiss Romance', 'Feedback Garden') },
    ],
  },
  {
    id: 'demo-quiet-fourths',
    name: 'The Quiet Fourths',
    genres: ['jazz', 'spiritual jazz'],
    releases: [
      { name: 'Modal Weather', type: 'album', year: 2015, tracks: t('Modal Weather', 'Barometer', 'Isobar Blues', 'Monsoon Changes', 'Clear Skies by Morning') },
      { name: 'Sketches for Upright Bass', type: 'single', year: 2019, tracks: t('Sketch No. 1', 'Sketch No. 2', 'Sketch No. 3', 'Sketch No. 4', 'Sketch No. 5', 'Sketch No. 6') },
    ],
  },
  {
    id: 'demo-hollow-coast',
    name: 'Hollow Coast',
    genres: ['shoegaze'],
    releases: [
      { name: 'Seafoam Cathedral', type: 'album', year: 2024, tracks: t('Seafoam Cathedral', 'Riptide Choir', 'Kelp Forest', 'Bioluminescence', 'Breakwater', 'Gull Static', 'Low Pressure System') },
    ],
  },
];

export const demoArtistUrl = (id: string) => `https://open.spotify.com/search/${encodeURIComponent(id)}`;

export function demoArtistInfo(a: DemoArtist): ArtistInfo {
  return {
    id: a.id,
    name: a.name,
    imageUrl: demoArt(`artist:${a.id}`, true),
    spotifyUrl: `https://open.spotify.com/search/${encodeURIComponent(a.name)}`,
    genres: a.genres,
  };
}

function albumId(a: DemoArtist, i: number) {
  return `${a.id}-r${i}`;
}

export function demoReleases(a: DemoArtist): Release[] {
  return a.releases
    .map((r, i) => ({
      id: albumId(a, i),
      name: r.name,
      kind: classifyRelease(r.type, undefined, r.tracks.length),
      releaseDate: `${r.year}-0${(i % 9) + 1}-1${i % 9}`,
      totalTracks: r.tracks.length,
      imageUrl: demoArt(albumId(a, i)),
      spotifyUrl: `https://open.spotify.com/search/${encodeURIComponent(`${a.name} ${r.name}`)}`,
    }))
    .sort((x, y) => y.releaseDate.localeCompare(x.releaseDate));
}

function track(a: DemoArtist, ri: number, ti: number, feat?: DemoArtist): TrackInfo {
  const r = a.releases[ri];
  return {
    id: `${albumId(a, ri)}-t${ti}`,
    name: r.tracks[ti],
    durationMs: 150_000 + ((ti * 37_000) % 160_000),
    artists: [{ id: a.id, name: a.name }, ...(feat ? [{ id: feat.id, name: feat.name }] : [])],
    album: { id: albumId(a, ri), name: r.name, imageUrl: demoArt(albumId(a, ri)) },
  };
}

const byId = (id: string) => DEMO_ARTISTS.find((a) => a.id === id)!;

/**
 * A realistic evening: two deliberate full-album sessions, each followed by Spotify
 * autoplay drifting into other artists (context: null), plus a playlist dip.
 */
export function demoPlays(now = new Date()): Play[] {
  const plays: Play[] = [];
  let clock = now.getTime() - 4 * 60_000;
  const push = (tr: TrackInfo, context: Play['context']) => {
    plays.push({ playedAt: new Date(clock).toISOString(), track: tr, context });
    clock -= tr.durationMs + 5_000;
  };
  const vm = byId('demo-velvet-marrow');
  const lc = byId('demo-lantern-coop');
  const sh = byId('demo-saltwater-hymnal');
  const mt = byId('demo-mira-tolvanen');
  const db_ = byId('demo-dust-ballroom');
  const kp = byId('demo-kestrel-pine');
  const as = byId('demo-analog-sister');
  const qf = byId('demo-quiet-fourths');
  const hc = byId('demo-hollow-coast');

  // newest first: autoplay after Velvet Marrow album
  push(track(hc, 0, 1), null);
  push(track(mt, 0, 2), null);
  push(track(sh, 0, 4), null);
  // full album session
  for (let i = vm.releases[0].tracks.length - 1; i >= 0; i--) {
    push(track(vm, 0, i), { type: 'album', uri: `spotify:album:${albumId(vm, 0)}` });
  }
  // earlier: a playlist
  push(track(kp, 0, 0), { type: 'playlist', uri: 'spotify:playlist:demo-roadtrip' });
  push(track(as, 1, 2, qf), { type: 'playlist', uri: 'spotify:playlist:demo-roadtrip' });
  // autoplay after Dust Ballroom album
  push(track(lc, 0, 3), null);
  push(track(qf, 0, 0), null);
  push(track(as, 0, 1), null);
  for (let i = db_.releases[0].tracks.length - 1; i >= 0; i--) {
    push(track(db_, 0, i), { type: 'album', uri: `spotify:album:${albumId(db_, 0)}` });
  }
  return plays;
}

export function demoNowPlaying() {
  const lc = byId('demo-lantern-coop');
  return { isPlaying: true, progressMs: 61_000, track: track(lc, 2, 0), context: null };
}

export { byId as demoArtistById };
