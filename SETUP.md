# Setting up Crate Digger on Zoho Catalyst

These steps take about 20 minutes. Do them once, in order. Everything works from a browser;
step 3 uses a GitHub Codespace, so there's nothing to install.

You'll collect these values along the way:

| Name | Where it goes | Secret? |
| --- | --- | --- |
| `CATALYST_TOKEN` | GitHub secret | **yes** |
| `APP_KEY` | GitHub secret, and typed once into the app | **yes** |
| `SPOTIFY_CLIENT_SECRET` | GitHub secret | **yes** |
| `DISCOGS_TOKEN` (optional) | GitHub secret | **yes** |
| `LASTFM_API_KEY` (optional) | GitHub secret | **yes** |
| `LASTFM_USER` (optional) | GitHub variable | no |
| `CATALYST_PROJECT_ID`, `CATALYST_ORG_ID`, `CATALYST_DC` | GitHub variables | no |
| `SPOTIFY_CLIENT_ID`, `PUBLIC_URL`, `NOSQL_TABLE` | GitHub variables | no |

Never paste secrets into chats, issues or commits.

---

## 1. Create the Catalyst project

1. Open the Catalyst console and sign in with your Zoho account:
   - **https://console.catalyst.zoho.com** for the US data centre
   - or the `.in`, `.eu`, `.com.au` (etc.) equivalent for your account's data centre
2. **Create a new project** called `CrateDigger`.
3. Note your **data centre** (`us`, `in`, `eu`, `au`, …) → this is `CATALYST_DC`.
4. Find the project's **Project ID** → `CATALYST_PROJECT_ID`. It's under **Settings → General** in the
   project. Find your **Org ID** → `CATALYST_ORG_ID`. It's shown in the org/profile menu, or under
   **Settings**.
5. Find the project's app domain. It looks like
   `https://<project-name>-<org-id>.development.catalystserverless.com` (or `.in` etc.), e.g.
   `https://crate-digger-12345678901.development.catalystserverless.in`. That's `PUBLIC_URL`, with
   no trailing slash. It's shown under **Web Client Hosting**, but often only after the first
   deploy. If so, leave `PUBLIC_URL` and the Spotify step until after step 6, then deploy again.

The project name itself doesn't matter (e.g. `Crate-Digger` works too). Everything uses the
Project ID.

## 2. Create the database table

In the project, go to **Cloud Scale → NoSQL** and **create a table**:

- **Table name:** `cratedigger`
- **Partition key:** `pk` (type **String**)
- **Sort key:** `sk` (type **String**)

That one table holds everything: crate, notes, play history and the Spotify login.

> Why NoSQL rather than Data Store? The Data Store development environment caps tables at
> 5,000 rows, and play history will exceed that within months.

## 3. Generate a deploy token (one time, no install needed)

The token lets GitHub Actions deploy for you. The Catalyst CLI needs Node.js, so run it in a
**GitHub Codespace**, a terminal in your browser that already has Node:

1. On the repo's GitHub page: **Code → Codespaces → Create codespace on main**.
   Work laptops and office networks often block Codespaces (`*.github.dev`, "site can't be
   reached"). Use a personal computer or phone for this step; everything else works anywhere.
2. In the terminal that opens, run:

   ```bash
   npx zcatalyst-cli login --no-localhost --dc us   # use your DC: us, in, eu, au, …
   ```

   It prints a link. Open it, sign in to Zoho, approve, and paste the code it shows back into
   the **terminal**, never anywhere else.
   - The link's domain should match your DC (e.g. `accounts.zoho.in` for `--dc in`).
   - The code expires within a minute or two. Copy it whole and paste it straight away. If you
     get "Unable to get the refresh_token from Zoho - LOGIN FAILURE", just run the login again.
3. Then run:

   ```bash
   npx zcatalyst-cli token:generate --dc us
   ```

   It prints `✔ Token generated successfully :` followed by the token (a long string, usually
   starting `1000.`). Copy just the token, put it in your password manager straight away, then
   into the GitHub **secret** `CATALYST_TOKEN` (step 5). If you lose it, run `token:generate`
   again; you get a new one.
4. Delete the codespace afterwards (**Code → Codespaces → ⋯ → Delete**). Personal accounts get
   free monthly Codespaces hours, and this uses a few minutes.

The token doesn't expire until you revoke it (`npx zcatalyst-cli token:revoke`). On a computer with
Node.js you can run the same two commands locally instead.

## 4. Configure the Spotify app

1. Go to https://developer.spotify.com/dashboard. The app owner needs Premium.
2. Create an app, or edit your existing one:
   - **Redirect URI:** `PUBLIC_URL` + `/server/api/auth/callback`
     (e.g. `https://cratedigger-XXXXXXXX.development.catalystserverless.com/server/api/auth/callback`)
   - Tick **Web API**.
3. Under **User Management**, add your own Spotify account's name and email.
4. Copy the **Client ID** → `SPOTIFY_CLIENT_ID`. Copy the **Client secret** →
   `SPOTIFY_CLIENT_SECRET`. The secret is only ever stored as a GitHub secret and inside your
   Catalyst function.

## 5. Add the GitHub secrets and variables

In the GitHub repo, go to **Settings → Secrets and variables → Actions**.

**Secrets** tab, using **New repository secret**:
- `CATALYST_TOKEN`: from step 3.
- `APP_KEY`: make up a long random string, 32+ characters, letters and numbers only (easier to
  paste and type). A password manager's generator is ideal; save it there too. This is the
  password your phone and widget use to talk to your backend. GitHub never shows a secret again,
  so if you're unsure what you saved, generate a new one, **Update** the secret, and redeploy.
- `SPOTIFY_CLIENT_SECRET`: from step 4.
- `DISCOGS_TOKEN` (optional): makes genre pages smarter by adding what record collectors own and
  buy. Sign in at discogs.com (a free account is fine), open **Settings → Developers**, click
  **Generate new token**, and paste it here. Without it, genre pages still work using Wikipedia,
  MusicBrainz and ListenBrainz.
- `LASTFM_API_KEY` (optional, recommended): Last.fm knows far more artists than the free
  sources, so newer and smaller bands get genres and kindred spirits. Create one at
  last.fm/api/account/create (application name `Crate Digger`; leave the callback URL and
  homepage blank) and paste the **API key**. The shared secret isn't needed.

**Variables** tab:
- `CATALYST_PROJECT_ID`, `CATALYST_ORG_ID`, `CATALYST_DC`: from step 1.
- `SPOTIFY_CLIENT_ID`: from step 4.
- `PUBLIC_URL`: from step 1.
- `NOSQL_TABLE`: `cratedigger`. Optional; this is the default.
- `LASTFM_USER` (optional): your Last.fm username. To have Last.fm count your plays, open
  last.fm → Settings → Applications and connect **Spotify Scrobbling**.

## 6. Deploy

Go to **Actions → Deploy to Catalyst → Run workflow**. Every push to `main` redeploys automatically.
Changing a secret or variable needs a redeploy before the app sees it.

Zoho's upload API sometimes times out ("socket hang up"), so the workflow retries the deploy up
to 3 times. When `PUBLIC_URL` is set, it ends with a smoke test that:
- checks `/server/api/health` and `/app/`;
- calls `/server/api/status` with your real `APP_KEY`;
- runs the storage self-test (`/server/api/health/deep`) and prints each check.

A green run therefore means the backend, the key and the NoSQL table all work.

## 7. Schedule the history collector (every 15 minutes)

In the Catalyst console, open **Job Scheduling**:

1. **Job Pools → Create**: a *Function* job pool, e.g. `crate-digger-pool`. When asked for max
   compute memory, choose 256 MB (the poller is tiny).
2. **Cron → Create**:
   - Name `poll-spotify`, type **Recurring / cron expression**: `*/15 * * * *`
   - Target: **Job Function** `poller` in `crate-digger-pool`

Each run stores any new plays. Spotify only exposes the last 50, and 50 plays is roughly 2.5–3
hours of listening, so every 15 minutes leaves a wide margin. If a gap ever happens (for example
Catalyst was down for hours), the app tells you in **Settings**.

## 8. Open the app and connect Spotify

1. On your phone, open `PUBLIC_URL/app/` in **Chrome**.
2. **Settings** → enter your `APP_KEY` → **Connect**.
3. **Connect Spotify** → approve the two read-only permissions.
4. Under **Setup details**, tap **Run storage self-test**. It should say "passed".
5. Install it: tap **⋮ → Install app** (or **Add to Home screen → Install**). Pick *install*, not
   *create shortcut*: a shortcut opens a new Chrome tab every time. Once it's installed properly,
   Crate Digger shows up in your phone's app drawer and opens in its own window.

## 9. Install the widget

1. On your phone, open the repo's **Releases** page and download the latest
   `crate-digger-widget-….apk`. Open it and allow installing from your browser when asked.
2. In the Crate Digger web app: **Settings → Android widget → Pair widget**, then confirm.
3. Long-press the home screen → **Widgets → Crate Digger** → drag it out.
4. Tap the amber **+** while a song plays to save that artist. Tap the rest of the widget to
   open Crate Digger.

The same download is also the **Crate Digger app**: its icon opens the web app in its own window,
separate from Chrome, signed in with the key you paired. Links to Spotify, AllMusic and so on
open in their own apps. To get back to pairing, long-press the icon → **Widget setup**. (Export
backup still needs Chrome.)

### Optional: a stable signing key for widget updates

Without this, each widget update must be installed after uninstalling the old version.

```bash
keytool -genkeypair -v -keystore cratedigger.jks -alias cratedigger -keyalg RSA -keysize 4096 -validity 36500
base64 -w0 cratedigger.jks   # macOS: base64 -i cratedigger.jks
```

Add the output as the secret `ANDROID_KEYSTORE_BASE64`, and the password as
`ANDROID_KEYSTORE_PASSWORD`. Keep `cratedigger.jks` somewhere safe and don't commit it.

---

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| Deploy fails on "project not found" | Check `CATALYST_PROJECT_ID`, `CATALYST_ORG_ID` and `CATALYST_DC` match the console. |
| Deploy fails: "skipping deploy of target [api] since API Error: socket hang up" on all 3 attempts | Zoho's side is slow. Run the workflow again a little later. |
| `/server/api/health` says `"configured":false` | The api function didn't get the latest settings: the deploy for them failed. Redeploy until green. |
| App says "app key rejected" | Re-enter the key, after closing and reopening the app tab so you have the latest version. If it persists, generate a new key, update the `APP_KEY` secret and redeploy. Clients must send the key in `X-App-Key`: Catalyst answers `Authorization: Bearer …` itself with `INVALID_TOKEN`. |
| Storage self-test fails | Check the NoSQL table name and keys: `pk` and `sk`, both String. |
| Spotify "INVALID_CLIENT: Invalid redirect URI" | The dashboard Redirect URI must equal `PUBLIC_URL/server/api/auth/callback` exactly. |
| 403 from Spotify | Add your account under **User Management**; the owner needs Premium. |
| Widget says "App key rejected" | Re-pair from the web app's Settings (the key changed). Widgets older than v0.2.4 send the key in a header Catalyst blocks: install the latest APK. |
| Widget says "Reconnect Spotify" | Open the app → Settings → Reconnect Spotify. |
| "Last check" is old in Settings | The cron isn't running. Check step 7 and the job's logs in the console. |
