# Crate Digger

**Discover now. Dig deeper later.**

Crate Digger is a personal music-discovery queue. It collects **all** of your Spotify listening
history, including the tracks Spotify autoplays after an album ends. It lets you save
interesting artists to a private **Crate**: from your history, from search, or with one tap on an
**Android home-screen widget** while a song is playing. You come back later to explore their
discography, take notes and track what you've already dug.

It never follows artists or modifies your Spotify library; it only requests read-only permissions.

## Get your own copy

Crate Digger is single-user: everyone runs their own copy, with their own free Zoho Catalyst
project and their own Spotify developer app. Nothing is shared, and your listening data stays in
your own account.

You need:
- a **Spotify Premium** account (Spotify requires it for whoever owns the developer app);
- a free **Zoho** account (for Catalyst);
- a free **GitHub** account.

Then:
1. Click **Use this template → Create a new repository** at the top of this page. Make it
   **Private** and give it any name.
2. Follow **[SETUP.md](SETUP.md)** in your new repository. It takes about an hour, all in a browser.

### Let Claude walk you through it

Paste the prompt below into Claude, and replace `<your-github-name>/<your-repo>` first. If
Claude can control your browser (Claude in Chrome), it does most of the clicking. Otherwise it
guides you one step at a time. Either way, you type the passwords yourself.

<details>
<summary><b>Setup prompt for Claude</b> (click to expand, then copy)</summary>

```text
Help me set up Crate Digger, a personal Spotify history app, from my GitHub repository
https://github.com/<your-github-name>/<your-repo>. I'm not a developer: explain every step in
plain language, one small part at a time, and tell me exactly what to click and type.

SOURCE OF TRUTH
- Follow SETUP.md in that repository. Open it in my browser if you can. If you can't read it,
  ask me to paste it.
- The setup: a Zoho Catalyst project, one NoSQL table, a Catalyst deploy token, a Spotify
  developer app, GitHub Actions secrets and variables, the "Deploy to Catalyst" workflow, a
  Catalyst cron job, then a test in the web app.

HOW TO WORK
- If you have browser tools (e.g. Claude in Chrome), do the clicking yourself in a new tab.
  Otherwise give me numbered steps, and wait for me to report back after each part.
- Label which steps need a terminal. They run in a GitHub Codespace in the browser, so nothing
  needs installing. Work laptops and office networks often block Codespaces ("site can't be
  reached" on *.github.dev). If that happens, tell me to do that step on a personal laptop or
  phone.
- Work out my Zoho data centre from the Catalyst console's address: .com = us, .in = in,
  .eu = eu, .com.au = au. Use it in every --dc option.
- Stop and ask me before deleting or overwriting anything that already exists, and whenever a
  screen doesn't match what you expected. Ask me to describe the screen or send a screenshot.

SECRETS (strict)
- CATALYST_TOKEN, APP_KEY, SPOTIFY_CLIENT_SECRET, DISCOGS_TOKEN and LASTFM_API_KEY (both optional) are passwords. Never ask me to paste them
  into this chat. Never type them, repeat them or put them anywhere except the GitHub secret
  form. Take me to the right form and let me paste each one myself.
- APP_KEY: tell me to generate 32+ letters and numbers in my password manager and save it there.
- The Zoho login code from `zcatalyst-cli login` goes only into the Codespace terminal.
- IDs, the app's web address and the Spotify Client ID are not secret. I can share them with you.

KNOWN SNAGS
- The Zoho login code expires quickly. If login says "LOGIN FAILURE", run it again and paste
  the code straight away. The link should be on my data centre's domain (e.g. accounts.zoho.in).
- `token:generate` prints the token after "Token generated successfully :". Have me save it in
  my password manager first, then in GitHub. If it's lost, just generate a new one.
- The app's web address (PUBLIC_URL) usually appears in Catalyst (Web Client Hosting) only after
  the first deploy. Deploy once without it, then set PUBLIC_URL, the Spotify redirect URI
  (PUBLIC_URL + /server/api/auth/callback) and the Spotify settings, then deploy again.
- Any change to a GitHub secret or variable needs a new deploy before the app sees it.
- A green deploy run means it works: it tests the server, the app key and the storage table.
  On a red run, have me open the failed step and paste the error lines (they contain no secrets).
  "socket hang up" is Zoho being slow: the workflow already retries 3 times, so just run it
  again later.
- If the app says the key is rejected right after a deploy, have me close and reopen the app
  tab (it caches itself) and paste the key again.
- When creating the Catalyst job pool, choose 256 MB of memory.

DONE WHEN
- The deploy workflow is green.
- In the app (PUBLIC_URL/app/), Settings shows Spotify Connected, and "Run storage self-test"
  says passed.
- The poll-spotify cron exists, and "Last check" in Settings updates within about 15 minutes.
Then give me a short summary of what we set up, with no passwords.
```

</details>

**Setting it up? Follow [SETUP.md](SETUP.md).**

---

## What's in the box

| Part | What it does |
| --- | --- |
| **Android widget** (`android/`) | A small home-screen widget. Tap **+** to save the artist of the song playing now; tap the rest to open the app. A native Java app with no libraries, distributed as an APK via GitHub Releases. |
| **Web app** (`src/`) | The installable app (PWA): Recent Plays, My Crate, artist exploration, Explored history and Settings. It works offline and syncs with the backend. |
| **Backend** (`server/`) | Zoho Catalyst functions. `api` is the REST API, Spotify OAuth and widget tagging. `poller` is a job run every 15 minutes that stores new plays. Data lives in one Catalyst NoSQL table. |

### Features

- **Full listening history.** The backend stores every play it sees. Recent Plays pages back
  through all of it (**Load older plays**), collapses full-album listening into one row and tags
  likely autoplay discoveries as **Off-album**.
- **One-tap saving** from history, Now Playing, search or the widget, with duplicate protection.
  Re-saving an artist you've already explored or archived tells you when, instead of adding them
  again.
- **The Crate:** image, discovery date, the track and album that led you there, Spotify link,
  notes and status (To Explore → Exploring → Explored → Archived), with search, filters and sorting.
- **Artist page:** albums, EPs, singles and compilations with artwork and dates, **Listen in
  Spotify**, **Mark heard** per release, notes per release and per artist.
- **Genre digging:** on an artist's page, **Find their genres**, then pick one, or type any
  genre under Search. A genre page has four sections:
  - **Roots & lineage:** where the genre came from and where it led (Wikipedia), with links
    out to AllMusic and Rate Your Music for deep dives.
  - **The essentials:** the artists who define it, ranked by how strongly listeners tag them
    (MusicBrainz, and Last.fm with a key), how many people play them (ListenBrainz) and, with a
    Discogs token, how many collectors own their records.
  - **Kindred spirits:** artists that fans of the artist you started from also play
    (Last.fm with a key, and ListenBrainz).
  - **New blood:** releases from the past year.
  
  Narrow any page to a country (e.g. dub → UK). Saving an artist from a genre page notes how
  you found them, e.g. "via dub (United Kingdom) → kindred spirits (from Cheshire Cat)".
  Pages are cached for 3 days, and the first visit to a genre takes up to ~20 seconds.
- **Listen next** (its own tab): for "what do I want to listen to?" moments. It offers concrete
  albums and artists to press play on, each with a reason and genre tags, in four sections:
  - **Pick up where you left off:** the next album you haven't heard from artists you're
    exploring or saved.
  - **Because you've been playing…:** more of your recent artists, and artists like them.
  - **From your digs:** new artists similar to several in your crate.
  - **Fresh in your genres:** recent releases in the genres you play most.
  
  Filter by genre, shuffle, or tap ✕ ("not for me"). Genre pages get a "Listen next" strip of
  the genre's essential albums and songs, and artist pages list similar artists, each with an
  album to start on. The picks rebuild in the background every couple of hours (Last.fm key
  recommended).
- **Explored:** your discovery history by month, with "Have I dug this artist before?"
- **Cloud sync:** the server is the source of truth. Offline edits queue locally and sync when
  you're back online; the newest edit wins.
- **Demo mode:** fictional data, with no accounts needed.

---

## What Spotify's API allows (researched November 2026)

Spotify tightened its Web API several times. The design follows what is available **today**
to a personal app:

**OAuth**
- The implicit grant flow, plain-HTTP redirect URIs and `localhost` redirects were **removed on
  27 Nov 2025**. Crate Digger uses the **Authorization Code flow on the server**: the client
  secret and refresh token live only in your Catalyst project, which is what lets the
  15-minute poller run while your phone is asleep.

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
| `GET /artists/{id}` | Artist image and info (on save, widget tag, artist page) | — |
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
- `recently-played` returns only the **last 50 plays**, with no way to page further back.
  The Catalyst backend polls it **every 15 minutes** and stores every new play, so history
  accumulates indefinitely. A gap can only happen if more than ~50 tracks (about 3 hours)
  play between successful polls; the app detects and reports this.
- **EPs:** Spotify has no EP type; EPs come back as `single`. Following Spotify's release rules
  (singles have 1–3 tracks, EPs 4–6), any "single" with 4 or more tracks is shown as an EP. This
  is a heuristic.
- **"Studio albums":** Spotify doesn't distinguish studio from live albums. Live releases
  labelled `album` appear under Studio Albums, and compilations get their own section.
- Saving from history costs one `GET /artists/{id}` call, because batch lookup is gone. That's
  negligible for one user.
- Genres and follower counts appear only if Spotify still returns them for your app.

---

## Share with friends (Crate Digger Lite)

Your server also hosts **Crate Digger Lite** at `/app/lite/index.html`, a version for friends that needs no server of their own.

- **You:** open Settings → *Share with friends* → *Show share link*, and send that link to people you trust.
- **A friend:** opens the link and follows the steps on screen. They make their own free Spotify developer app (Spotify asks that whoever makes it has Premium), add the redirect address shown, and paste its Client ID. Sign-in happens in their browser (PKCE), so no secret is needed.
- **What stays where:** their crate, plays and hidden picks live only in their browser. Genre digging, similar artists and Listen next run on your server with your Last.fm/Discogs keys. Their Listen next request carries their recent plays and crate, which the server uses for that one answer and doesn't store. Shared public lookups (genres, Last.fm tags) are cached for everyone.
- **Limits:** Lite only sees plays while it's open, because Spotify keeps just the last 50. It has no sync between devices and no widget.
- **Invite:** the code comes from your `APP_KEY`. To change it without changing the key, set a `LITE_INVITE_CODE` (8+ characters) in the function's environment.

## Architecture

```
Android widget ──POST /tag──────────┐
                                    ▼
Web app (PWA, /app/) ──REST──▶ Catalyst function "api" (/server/api/*) ──▶ Spotify Web API
  IndexedDB cache + outbox          │  app-key auth · OAuth · crate sync · history
                                    ▼
                      Catalyst NoSQL table "cratedigger" (pk, sk)
                                    ▲
Catalyst cron (*/15) ─▶ job function "poller" ── stores new plays ──▶ Spotify
```

- **One codebase, shared logic.** The backend is TypeScript that reuses the web app's Spotify
  client and mapping code. esbuild bundles it into two dependency-free Catalyst functions
  (`scripts/build-catalyst.mjs`).
- **Single-table storage.** Records are keyed by `(pk, sk)`: `crate/<artistId>`,
  `rel/<artistId>:<releaseId>`, `play#YYYY-MM/<playedAt>`, `config/spotify`,
  `config/stats`. Setup is therefore a single table, history pages efficiently by month,
  and storage sits behind a small interface (`server/kv.ts`) with an in-memory version
  for tests.
- **Auth.** One personal **app key** (a GitHub secret, injected at deploy) authorizes the web app
  and the widget. Spotify credentials never leave the server.
- **Same origin.** Catalyst serves the web app at `/app/` and the API at `/server/api/`, so
  there's no CORS and only one URL to remember.
- **Genre discovery** (`server/discovery/`) draws on open sources: Wikipedia, MusicBrainz,
  ListenBrainz, the tags bands put on their own Bandcamp releases, and optionally Discogs and
  Last.fm. It doesn't use Spotify's recommendations. Results are cached in
  the same table (`cache/…`), and MusicBrainz calls are spaced one per second as its rules ask.
- **Hosting cost.** It runs on your Zoho Catalyst project, and the GitHub Actions workflows
  deploy it. There are no paid third-party services.

### Repository layout

```
src/            web app (React + TypeScript + Vite, Dexie/IndexedDB)
  cloud/        backend client, cloud music source, outbox sync
server/         backend: app.ts (routes), poll.ts, repo.ts, kv.ts + nosql-kv.ts, spotify.ts,
                catalyst-api.ts / catalyst-poller.ts (Catalyst entry points), dev.ts (local)
android/        widget app (Java, AppWidgetProvider + setup activity)
scripts/        build-catalyst.mjs: assembles ./catalyst for `catalyst deploy`
.github/        CI, Catalyst deploy, Android APK release
```

---

## Local development

```bash
npm install
npm run server:dev   # backend on http://127.0.0.1:8787 with in-memory storage + demo catalogue
npm run dev          # web app on http://127.0.0.1:5173
```

In the web app, open **Settings** and enter backend `http://127.0.0.1:8787` with app key
`dev-key-dev-key-dev-key`. That exercises the whole cloud flow (history, sync, tagging) with
no accounts. Simulate a widget tap with:

```bash
curl -X POST -H "X-App-Key: dev-key-dev-key-dev-key" http://127.0.0.1:8787/server/api/tag
```

Use a real Spotify app locally by setting `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET` and
`PUBLIC_URL=http://127.0.0.1:8787`, and register `http://127.0.0.1:8787/server/api/auth/callback`
as a redirect URI.

Android: `cd android && ./gradlew :app:testDebugUnitTest :app:assembleRelease`. This needs the
Android SDK (platform 36) and JDK 17+.

| Command | What it does |
| --- | --- |
| `npm test` | Web and backend tests (Vitest) |
| `npm run lint` / `npm run typecheck` | ESLint / TypeScript |
| `npm run build:catalyst` | Bundle the functions and build the web app into `./catalyst` |
| `npm run check` | Lint, typecheck, test and build |

## Tests

- **Web and backend: 62 tests.**
  - Backend: app-key auth, signed OAuth state, the code exchange, polling with dedupe, cursor and
    gap detection, month-partitioned history paging, widget tagging and dedupe, sync conflict
    rules, import, the storage self-test and CORS.
  - Sync: outbox ordering, offline retry, adopting newer server copies, pulling widget tags.
  - Web app: crate dedupe, statuses, queries, the play heuristic, Spotify client error handling,
    mapping, backup and UI flows in demo mode.
- **Android: 4 tests.** Pairing-link parsing and HTTPS enforcement, and mapping backend responses
  to widget text.

## Known limitations

- **Autoplay detection** is a heuristic (see above). Spotify has no autoplay flag.
- **Only history from when the poller starts** is collected. Spotify's API can't return older
  plays. Spotify's privacy data export (Extended streaming history) could backfill older plays;
  an importer isn't built yet.
- **Catalyst NoSQL** calls were written against the official SDK's types but couldn't be run from
  the development sandbox. Run **Settings → Setup details → Run storage self-test** after your first
  deploy.
- The **widget** has been built and unit-tested, not tried on a physical device by the author.
- The app key is stored in the browser's localStorage and the widget's private app storage.
  That's reasonable for a personal device; anyone holding it can read and edit your crate, so
  rotate it (change the GitHub secret, redeploy, re-pair) if a device is lost.

