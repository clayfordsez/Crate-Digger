# Setting up Crate Digger on Zoho Catalyst

These steps take about 20 minutes. Do them once, in order. Everything works from a browser;
step 3 uses a GitHub Codespace, so there's nothing to install.

You'll collect these values along the way:

| Name | Where it goes | Secret? |
| --- | --- | --- |
| `CATALYST_TOKEN` | GitHub secret | **yes** |
| `APP_KEY` | GitHub secret, and typed once into the app | **yes** |
| `SPOTIFY_CLIENT_SECRET` | GitHub secret | **yes** |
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
   `https://cratedigger-XXXXXXXX.development.catalystserverless.com` (or `.in` etc.). That's
   `PUBLIC_URL`, with no trailing slash. It's shown under **Web Client Hosting** or in the project's
   overview.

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
2. In the terminal that opens, run:

   ```bash
   npx zcatalyst-cli login --no-localhost --dc us   # use your DC: us, in, eu, au, …
   ```

   It prints a link. Open it, sign in to Zoho, approve, and paste the code it shows back into
   the **terminal**, never anywhere else.
3. Then run:

   ```bash
   npx zcatalyst-cli token:generate --dc us
   ```

   Copy the printed token into the GitHub **secret** `CATALYST_TOKEN` (step 5).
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
- `APP_KEY`: make up a long random string, 32+ characters. A password manager's generator is
  ideal. This is the password your phone and widget use to talk to your backend.
- `SPOTIFY_CLIENT_SECRET`: from step 4.

**Variables** tab:
- `CATALYST_PROJECT_ID`, `CATALYST_ORG_ID`, `CATALYST_DC`: from step 1.
- `SPOTIFY_CLIENT_ID`: from step 4.
- `PUBLIC_URL`: from step 1.
- `NOSQL_TABLE`: `cratedigger`. Optional; this is the default.

## 6. Deploy

Go to **Actions → Deploy to Catalyst → Run workflow**. Every push to `main` redeploys automatically.
The workflow ends with a smoke test of `/server/api/health` and `/app/`.

## 7. Schedule the history collector (every 15 minutes)

In the Catalyst console, open **Job Scheduling**:

1. **Job Pools → Create**: a *Function* job pool, e.g. `crate-digger-pool`.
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
5. Install it: tap **⋮ → Add to Home screen / Install app**.

## 9. Install the widget

1. On your phone, open the repo's **Releases** page and download the latest
   `crate-digger-widget-….apk`. Open it and allow installing from your browser when asked.
2. In the Crate Digger web app: **Settings → Android widget → Pair widget**, then confirm.
3. Long-press the home screen → **Widgets → Crate Digger** → drag it out.
4. Tap the amber **+** while a song plays to save that artist. Tap the rest of the widget to
   open your crate.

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
| Storage self-test fails | Check the NoSQL table name and keys: `pk` and `sk`, both String. |
| Spotify "INVALID_CLIENT: Invalid redirect URI" | The dashboard Redirect URI must equal `PUBLIC_URL/server/api/auth/callback` exactly. |
| 403 from Spotify | Add your account under **User Management**; the owner needs Premium. |
| Widget says "App key rejected" | Re-pair from the web app's Settings (the key changed). |
| Widget says "Reconnect Spotify" | Open the app → Settings → Reconnect Spotify. |
| "Last check" is old in Settings | The cron isn't running. Check step 7 and the job's logs in the console. |
