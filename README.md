# Crate Digger

**Discover now. Dig deeper later.**

Crate Digger is a personal music-discovery queue. It reads your Spotify listening history,
including the tracks Spotify autoplays after an album ends, and lets you save any artist to a
private **Crate** with one tap. You can come back to them later, explore their discography,
take notes and keep a history of what you've already investigated.

It's a mobile-first installable web app (PWA) styled after a record store and vintage hi-fi.
It **never follows artists or modifies your Spotify library**: it doesn't even request the
permissions that would allow that.

---

## Features

| Area | What it does |
| --- | --- |
| **Recent Plays** | Your last plays with artwork and timestamps, plus a live **Now Playing** card. Full-album listening collapses into one "Album session" row, so autoplay discoveries stand out. An **Off-album only** filter shows just the likely discoveries. Every artist has a one-tap amber **+**. Artists you've already dug show their status light instead. |
| **My Crate** | Your queue: artist image, date discovered, the track and album that led you there, a Spotify link, notes and status (**To Explore → Exploring → Explored → Archived**). Search across names, notes and the discovery track. Filter by status; sort by newest, oldest, A–Z or recently touched. Manual **search & add**. |
| **Artist page** | Artist info, **Studio Albums / EPs / Singles / Compilations** with artwork and release dates, **Listen in Spotify** links, **Mark heard** per release, per-release notes, artist notes and a progress bar. It caches data for offline viewing. |
| **Explored** | Discovery history: explored and archived artists grouped by month, with counts. A "Have I dug this artist before?" search covers everything. Re-saving a known artist shows when you explored or archived them instead of creating a duplicate. |
| **Settings** | Connect or disconnect Spotify, **demo mode**, JSON **export/import** backup, a request for persistent storage, and a plain-English list of the Spotify limitations. |

---

## What Spotify's API allows (researched November 2026)

Spotify tightened its Web API several times. The design follows what is available **today**
to a personal app:

**OAuth**
- The implicit grant flow, plain-HTTP redirect URIs and `localhost` redirects were **removed on
  27 Nov 2025**. Crate Digger uses **Authorization Code with PKCE**, which needs no client secret.
- Local development must use a loopback IP (`http://127.0.0.1:5173/`), **not** `localhost`.

**Development Mode (Feb 2026 changes)**
- These took effect for new apps from 11 Feb 2026, and for existing apps from 9 Mar 2026.
  Spotify postponed some endpoint changes for existing apps.
- The app owner needs **Spotify Premium**, and at most **5 allow-listed users** are permitted.
  For a single-user app that's fine.
- **Removed:** batch `GET /artists?ids=` and `GET /albums?ids=`, artist **top tracks**,
  **related artists**, **recommendations** and browse/new releases.
- **Search** is capped at **10 results**.
- Artist `followers` and `popularity`, album `label` and probably artist `genres` are no
  longer returned. The app treats all of them as optional.

**Endpoints this app uses**

| Endpoint | Purpose | Scope |
| --- | --- | --- |
| `GET /me/player/recently-played?limit=50` | Discovery feed | `user-read-recently-played` |
| `GET /me/player/currently-playing` | Now Playing card | `user-read-currently-playing` |
| `GET /search?type=artist&limit=10` | Manual add | — |
| `GET /artists/{id}` | Artist image and info on save and on the artist page | — |
| `GET /artists/{id}/albums?include_groups=album,single,compilation&market=from_token` | Discography (paged by 10) | — |

Only two scopes are requested, and both are read-only. Nothing in the app can write to Spotify.

**Can autoplay be told apart from intentional listening? Not reliably.**
Spotify has no "autoplay" or "recommended" flag. The only signal is each play's `context`,
meaning where it was played from (album, playlist, artist, or `null`). That field is
often `null` even for deliberate plays, such as Liked Songs or some clients.

So Crate Digger uses **recent listening history as the discovery feed**, with a soft heuristic:
- A play is "on-album" only when its context is *that track's own album*.
- Everything else (null, playlists, radio and station URIs, artist pages) is tagged **Off-album**.
- Runs of three or more on-album plays collapse into an **Album session**. The autoplayed tracks
  that follow an album appear as individual rows, which is exactly where you'd look.

**Other limitations**
- `recently-played` returns only the **last 50 plays**. Crate Digger keeps a local log of every
  play it sees (up to 3,000), so the feed grows the more often you open the app. Plays that
  happen while the app is closed and get pushed past 50 are lost; Spotify offers no way to
  page further back.
- **EPs:** Spotify has no EP type; EPs come back as `single`. Following Spotify's release rules
  (singles have 1–3 tracks, EPs 4–6), any "single" with 4 or more tracks is shown as an EP. This
  is a heuristic.
- **"Studio albums":** Spotify doesn't distinguish studio from live albums. Live releases
  labelled `album` appear under Studio Albums, and compilations get their own section.
- Saving from history costs one `GET /artists/{id}` call, because batch lookup is gone. That's
  negligible for one user.
- Genres and follower counts appear only if Spotify still returns them for your app.

---

## Architecture and stack choices

```
Browser (installed PWA)
 ├─ React 19 + TypeScript UI (Vite)
 ├─ Spotify OAuth: Authorization Code + PKCE (no secret, no backend)
 ├─ Spotify Web API calls straight from the browser (CORS-enabled)
 └─ IndexedDB via Dexie: crate, release progress, play log, artist cache
Static hosting (GitHub Pages / Cloudflare Pages / Netlify): free
```

**Why no backend?** For a single-user app, PKCE lets the browser talk to Spotify directly with
no client secret to protect. That removes the server, the database, secret management and
hosting cost: the whole app is static files on free hosting.

**Why IndexedDB?** It's real persistent storage that works offline and survives reloads. The
installed PWA can ask the browser to mark it **persistent** (exempt from eviction).

The trade-off is that data lives **on one device**. Use **Settings → Export backup** for
backups or to move devices; import merges records, and the newer copy of each wins. If
cross-device sync becomes important later, everything goes through `src/lib/crate.ts` and
Dexie, so a sync backend could be added behind it. Cloudflare D1 or Supabase free tiers
would both work.

| Choice | Reason |
| --- | --- |
| Vite + React + TS | Fast, standard, typed; small static output |
| Dexie | Thin IndexedDB wrapper with live queries, so the UI updates instantly |
| react-router (hash routing) | Works on any static host and sub-path with no rewrite rules |
| vite-plugin-pwa | Generates the manifest and service worker; app shell and artwork are cached offline |
| Self-hosted fonts (Fraunces, IBM Plex Mono) | No third-party font requests; work offline |
| Vitest + Testing Library + fake-indexeddb | Fast unit and UI tests without a browser |

All dependencies are free and open source; no paid services are involved.

Tokens are stored in `localStorage`. This is standard for a PKCE public client on a personal
device. They can only read your listening activity, and **Disconnect** removes them.

---

## Local setup

Requirements: Node.js 20+ (22 recommended).

```bash
npm install
npm run dev          # serves http://127.0.0.1:5173/
```

Open **http://127.0.0.1:5173/**, not `localhost`, because Spotify rejects `localhost` redirects.

### Try it without Spotify (demo mode)

Go to **Settings → Demo mode**. It loads fictional listening history (two album sessions
followed by autoplay) and a seeded demo crate. Demo data lives in a **separate database**, so
it never mixes with your real crate. Toggle it off to go back.

### Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Dev server on 127.0.0.1:5173 |
| `npm test` | Unit and UI tests (Vitest) |
| `npm run lint` | ESLint |
| `npm run typecheck` | TypeScript |
| `npm run build` | Production build to `dist/` |
| `npm run preview` | Serve the production build on 127.0.0.1:5173 |
| `npm run check` | All of the above, in order |

---

## Connecting your Spotify account

1. Go to **https://developer.spotify.com/dashboard** and log in. The app owner needs
   **Spotify Premium** under the 2026 Development Mode rules.
2. **Create app**:
   - *App name:* Crate Digger. *Description:* anything.
   - *Redirect URIs:* add **every** URL you'll open the app from, exactly, including the trailing slash:
     - `http://127.0.0.1:5173/` for local development
     - your deployed URL, e.g. `https://<you>.github.io/crate-digger/`
   - *Which API/SDKs are you planning to use?* Tick **Web API**.
   - Accept the terms and **Save**.
3. Open the app's **Settings** in the dashboard and copy the **Client ID**. There is no need
   for the client secret; never put it anywhere.
4. In the dashboard's **User Management** tab, add the name and email of your Spotify account.
   This is required in Development Mode, even for the owner's own account in some cases.
   Skipping it causes `403` errors.
5. In Crate Digger, open **Settings**, paste the Client ID and tap **Connect Spotify**. Approve
   the two read-only permissions. You'll land back on **Recent Plays**.

   Alternatively, put the Client ID in `.env.local` as `VITE_SPOTIFY_CLIENT_ID=...` (copy from
   `.env.example`) or set it as a build variable. The Client ID is a public identifier, not a
   secret.

**Troubleshooting**

| Symptom | Fix |
| --- | --- |
| `INVALID_CLIENT: Invalid redirect URI` | The URI shown in Settings → Spotify must match a dashboard Redirect URI **exactly** (scheme, host, port, path and trailing slash). |
| `INVALID_CLIENT: Insecure redirect URI` | Use `http://127.0.0.1:…` locally and HTTPS when deployed. `localhost` isn't allowed. |
| `403` / "Spotify refused the request" | Add your account under **User Management**; confirm the owner has Premium. |
| "Your Spotify session has ended" | The refresh token was revoked or expired. Tap **Connect Spotify** again. |
| Rate-limit banner | The app retries short waits automatically. For long ones, wait and tap refresh. |

---

## Deployment (free)

The app is static. Any static host works; pick one.

### Option A: GitHub Pages (workflow included)

1. Push this repository to GitHub.
2. Go to **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. Optional: under **Settings → Secrets and variables → Actions → Variables**, add the
   repository variable `SPOTIFY_CLIENT_ID`. It's a public value, so it's a variable rather than
   a secret.
4. Push to `main`. `.github/workflows/deploy-pages.yml` tests, builds with
   `BASE_PATH=/<repo-name>/` and deploys.
5. Add `https://<you>.github.io/<repo-name>/` as a Redirect URI in the Spotify dashboard.

### Option B: Cloudflare Pages or Netlify

- Build command: `npm run build`. Output directory: `dist`.
- Environment variable (optional): `VITE_SPOTIFY_CLIENT_ID`.
- If served from a sub-path, also set `BASE_PATH=/sub/path/`.
- Add the site URL (with trailing slash) as a Spotify Redirect URI.

No rewrite rules are needed thanks to hash routing.

### Install on Android

Open the deployed HTTPS URL in **Chrome**, then tap **⋮ → Add to Home screen** (or **Install
app**). It launches full-screen, works offline for your crate, and once installed the browser
will usually grant persistent storage. Tap **Settings → Keep data safe** if it's offered.

Connect Spotify from inside the installed app. If Android hands the login to a browser tab,
finish there, then reopen the app. The PKCE state lives in `localStorage`, which is shared
with the installed app for the same origin.

---

## Data and privacy

- All data stays on your device in IndexedDB. There's no server and no analytics.
- **Export backup** downloads a JSON file with your crate and per-release notes.
  **Import backup** merges it, and the newest copy of each record wins.
- **Disconnect** deletes the stored tokens. You can also revoke access at
  https://www.spotify.com/account/apps/.
- `.env*` files are git-ignored. No credentials are committed, and PKCE means there's no secret
  to leak.

---

## Project layout

```
src/
  App.tsx              routes, tab bar, OAuth redirect handling
  pages/               RecentPlays, Crate, Search, ArtistDetail, Explored, Settings
  components/          artwork, status lights & picker, artist chips, toasts, states
  lib/
    types.ts           domain model (CrateEntry, ReleaseProgress, Play, …)
    db.ts              Dexie schema (real vs demo database)
    crate.ts           add (dedupe), status, notes, release progress, query/sort
    plays.ts           play log, off-album heuristic, album-session grouping
    backup.ts          export / import / validation
    runtime.ts         picks Spotify vs demo source, demo seed, artist page cache
  spotify/
    auth.ts            PKCE, token storage, refresh (single-flight, rotation-safe)
    client.ts          401 refresh-retry, 429 Retry-After, 5xx retry, 403 guidance
    mapping.ts         Spotify JSON → domain; EP classification; dedupe
    source.ts          the five endpoints used
  demo/                fictional artists, generated artwork, mock source
```

## Tests

`npm test` runs 47 tests:

- **Crate:** dedupe (including archived artists and concurrent double-taps), status timestamps,
  release progress, cascade delete, search, filter and sort.
- **Play log:** merge and cap, the off-album heuristic, album-session grouping.
- **Spotify client:** 401 refresh-and-retry, 429 short and long waits, 5xx retry, 403 message,
  network errors, 204 handling.
- **Auth:** PKCE challenge, read-only scopes, state mismatch, declined consent, refresh
  rotation and single-flight, revoked refresh token.
- **Mapping:** EP and single classification, removed-field tolerance, local files and episodes
  skipped, release dedupe.
- **Source:** album pagination, search limit, endpoints used.
- **Artist cache:** fresh, stale and offline fallback.
- **UI (demo mode):** one-tap save from history and the duplicate guard, archived artists
  flagged in the feed, crate filtering, marking a release heard, changing status.
