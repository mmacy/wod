# WOD Viewer

An alternate, mobile-friendly view of the weekly Workout of the Day for
Emerald City Athletics — Shoreline / Ballinger Village.

**Live**: <https://mmacy.github.io/wod/>

> Unofficial fan project. All workout programming is created and owned by
> [Emerald City Athletics](https://emeraldcitygyms.com/shoreline-ballinger-village/group-class-schedule/)
> and delivered through the SugarWOD widget embedded on the gym's official
> schedule page — that remains the canonical source. This project just
> rearranges the same public data into a layout that's a little easier to
> scan side-by-side. If anyone at ECA or SugarWOD would prefer it taken
> down, open an issue here and I'll do that.

![A week of workouts in seven columns, with today highlighted](assets/screenshot.png)

## Features

- Phones and small tablets show one day at a time, starting with today. Tap another day to switch.
- Wider screens show the whole week, with today highlighted.
- Shows the Fitness and Performance tracks. HYROX is left out. Other posts, such as holiday hours and closures, appear as plain notes on their day. Your track choices persist in `localStorage`.
- **Copy** copies one workout as plain text. **Copy week** copies the visible tracks and notes for the whole week as Markdown.
- Light and dark themes follow the system setting.
- Keyboard: `←` / `→` switch weeks, `t` returns to today.

## How it runs

### Hosted — GitHub Pages, refreshed once a day

The live URL is built by `.github/workflows/deploy-pages.yml`, which only
fires on three triggers:

- **Once per day** on a cron of `0 13 * * *` UTC (≈ 5–6 am Pacific).
- On push to `main` when the site source actually changes (templates,
  static assets, the fetch script, or the workflow itself).
- Manually via `gh workflow run deploy-pages.yml`.

Each run calls the SugarWOD widget endpoint for a 7-week window (2 weeks
back through 4 weeks forward, Monday-anchored), bundles the result into
`data/wod.json`, and publishes the static site via Pages. The snapshot
lives only in the deployed Pages artifact — nothing is committed to the
repo, so `main` stays clean.

Two safeguards keep deploys cheap and trustworthy:

- **Skip-if-unchanged.** The scheduled run compares the fresh snapshot
  to the currently-published one and aborts the deploy when nothing
  meaningful has changed (timestamps aside).
- **Don't publish bad data.** The fetcher exits non-zero if the current
  week is empty or had upstream errors, so a transient SugarWOD outage
  can't overwrite a good published snapshot with placeholders.

That's it. No background polling, no per-visitor calls to upstream — every
visitor reads the same daily JSON snapshot baked at build time.

### Locally — `python3 app.py`

Useful for development, or to browse weeks outside the hosted 7-week
window. Requires Python 3.9+; no third-party packages.

```bash
python3 app.py
# → http://127.0.0.1:8000
```

| Flag      | Default     | Description                          |
| --------- | ----------- | ------------------------------------ |
| `--port`  | `8000`      | Port to listen on                    |
| `--host`  | `127.0.0.1` | Use `0.0.0.0` to expose on the LAN   |

The local server proxies the SugarWOD widget API and caches each day's
response in memory for 30 minutes, so reloading the page doesn't hit
upstream again.

### Same files, both modes

`static/app.js` first tries to fetch `data/wod.json`. If a JSON snapshot
is present it uses that (hosted mode). Otherwise it falls back to the
local `api/week` endpoint served by `app.py` (dev mode). The browser
picks the right path automatically depending on where the page is served
from.

## Being polite to upstream

- Hosted: at most one snapshot fetch per day (plus the rare push or
  manual trigger).
- Local: 30-minute in-memory cache per day, up to 4 days fetched in
  parallel.
- Requests carry a clear `User-Agent` so the upstream can identify and
  contact the project if needed.
- No scraping, no login — only the same public widget JSON that the
  gym's own website loads.
- Safety caps to keep both sides honest: `/api/week` rejects dates
  outside ±366 days, and each upstream response is capped at 1 MB so a
  pathological reply can't run away with memory.

## Bootstrapping Pages on a fork

```bash
gh api --method POST repos/{owner}/{repo}/pages -f build_type=workflow
gh workflow run deploy-pages.yml
```

## Run the snapshot script locally

To preview exactly what the hosted site sees:

```bash
python3 scripts/fetch_wod.py --out site/data/wod.json
cp templates/index.html site/index.html
cp -R static/. site/static/
python3 -m http.server --directory site 8000
# → http://127.0.0.1:8000
```

`scripts/fetch_wod.py` accepts `--before N` and `--after N` to change the
week window (default `--before 2 --after 4`).

## Project layout

```
app.py                              # local dev server + SugarWOD proxy
scripts/fetch_wod.py                # builds the multi-week snapshot
templates/index.html                # shell page (shared by both modes)
static/style.css                    # responsive light and dark themes
static/app.js                       # render + snapshot-first w/ API fallback
.github/workflows/deploy-pages.yml  # daily Pages build & deploy
```
