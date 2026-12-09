# WoW Forever · Alnoor kebabish guild tracker

A website that shows, for every member of the **Alnoor kebabish** guild on WoW Forever (EU):

- Current level and levels gained over the last 24 h / 7 days / 30 days (ranking)
- Level progression chart
- Each character's professions with their skill level (and points gained in the period)
- A "who can craft what?" view grouped by profession
- A "Wall of shame" deaths leaderboard (lifetime deaths + deaths in the period)

Members are discovered automatically from the **guild roster** in the Blizzard API, so nobody has to be
added by hand.

## How it works

```
GitHub Actions (hourly) ──> /api/update ──> Blizzard API ──> Turso (libSQL database)
                                                                   │
Browser ──> static page (public/) ──> /api/summary, /api/history ──┘ (reads only)
```

- **`/api/update`** fetches the guild roster, then each member's profile, professions and achievement statistics (for the death count), and writes
  everything to the database in one batch. It is protected by `CRON_SECRET`.
- **`/api/status`, `/api/summary`, `/api/history`** only read from the database, so visitors never
  trigger Blizzard calls. Responses are not cached, so an update shows up immediately.
- A history row is only stored when a level or profession skill changes, so the database stays small.
- The Blizzard Client Secret only exists on the server.

| Piece | File |
|---|---|
| Vercel functions | `api/status.js`, `api/summary.js`, `api/history.js`, `api/update.js` |
| OAuth client + Blizzard API calls (`profile-forever-eu`) | `src/blizzard.js` |
| Update job | `src/updater.js` |
| Database (libSQL: local file or Turso) | `src/db.js` |
| Local server (Express, same handlers) | `src/server.js` |
| Frontend (HTML + JS + Chart.js) | `public/` |
| Hourly trigger | `.github/workflows/update.yml` |
| Vercel config (static output + daily backup cron) | `vercel.json` |

## Run locally

Requires **Node.js 22.13+**.

```powershell
npm install
Copy-Item .env.example .env   # then fill in BLIZZARD_CLIENT_ID / BLIZZARD_CLIENT_SECRET
npm run update                # one update now
npm start                     # http://localhost:3000, updates every hour while running
npm run demo                  # fictional data, no credentials needed
```

With `TURSO_DATABASE_URL` empty, data goes to the local file `data/tracker.db`.
Set it to your Turso URL to work against the production database.

## Deploy to Vercel

### 1. Create the Turso database

1. Sign up at https://turso.tech (free tier) and create a database, e.g. `wow-tracker`, in an EU region.
2. Copy the **database URL** (`libsql://wow-tracker-<your-org>.turso.io`).
3. Create a **database token** and copy it.

The tables are created automatically on first use.

### 2. Push the project to GitHub

Create an empty **private** repository on GitHub, then:

```powershell
git init
git add .
git commit -m "WoW Forever guild tracker"
git branch -M main
git remote add origin https://github.com/<you>/<repo>.git
git push -u origin main
```

`.env` and `data/` are in `.gitignore`, so your secrets and local database are not uploaded.

### 3. Import it in Vercel

1. https://vercel.com/new → import the repository. `vercel.json` already sets everything; no build command needed.
2. Before deploying, add these **Environment Variables**:

| Name | Value |
|---|---|
| `BLIZZARD_CLIENT_ID` | from develop.battle.net |
| `BLIZZARD_CLIENT_SECRET` | from develop.battle.net |
| `TURSO_DATABASE_URL` | `libsql://...turso.io` |
| `TURSO_AUTH_TOKEN` | Turso token |
| `CRON_SECRET` | a long random string (you can reuse the one in your local `.env`) |
| `GUILD_NAME` | `Alnoor kebabish` (optional, this is the default) |

3. Deploy and note the URL, e.g. `https://wow-forever-tracker.vercel.app`.

### 4. Turn on the hourly update (GitHub Actions)

In the GitHub repo → **Settings → Secrets and variables → Actions**:

- **Secrets** tab → `CRON_SECRET` = the same value as in Vercel
- **Variables** tab → `SITE_URL` = your Vercel URL (no trailing slash)

Then **Actions → Hourly guild update → Run workflow** once. That run fills the database
and starts the next run itself an hour later, so the hourly updates keep going even when
GitHub drops the cron trigger (which it often does on a public repository). The cron
schedule stays in the workflow only as a backstop: if that chain ever stops, the next
scheduled run that GitHub does deliver starts it again.

`vercel.json` also schedules a daily Vercel Cron as a backup, which works on the free Hobby plan.
On Vercel Pro you could change its schedule to hourly and skip GitHub Actions.

### Trigger an update by hand

```powershell
curl.exe -H "Authorization: Bearer <CRON_SECRET>" https://<your-site>.vercel.app/api/update
```

## API limitations (WoW Forever)

- The Forever API is not officially documented; the `*-forever-eu` namespaces are the ones the community uses.
- In Forever **routes have no realm**: characters are `name-surname` (e.g. `yeri-mahasaptilan`), guilds are just the slug.
- Only **level 10+** characters that have **logged out** at least once appear. Data refreshes on logout.
- If a character's profile is unavailable, it is shown with the level from the guild roster but without professions.
- Check the API terms of use (linked from https://develop.battle.net) regarding data storage.
  That is why history older than `RETENTION_DAYS` (30 by default) is deleted.
