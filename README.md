# Goals of the week

A small web app that plays the latest Premier League and Champions League goals videos from YouTube,
lets you jump to each match, and shows each league table with recent form and next fixtures.

## How it stays up to date
`scripts/update.mjs` runs every 3 hours (GitHub Actions, `.github/workflows/update.yml`):
1. Reads each YouTube channel's public RSS feed and picks the newest video whose title looks like
   "EVERY Goal From The Weekend's Matches … Premier League Highlights" or "EVERY Champions League Goal From Matchday N".
2. Reads the match list and start times from the video description (falls back to 5-minute parts if there are none).
3. Pulls tables, form and next fixtures from the public JSON the league websites use for their own tables.
4. Writes `public/data.json`; `scripts/build.mjs` bakes it into `public/index.html`, which is deployed to GitHub Pages.
If any source fails, the previous data is kept. No API keys are needed.

## Run locally
    node scripts/update.mjs && node scripts/build.mjs
    npx serve public      # then open the printed http://localhost address

The YouTube player needs a real http(s) address; opening the file directly won't play videos inline.

## Caveats
- The table sources are undocumented and can change without notice. They are fine for a personal demo;
  for a public or commercial app, switch to a licensed data provider (e.g. football-data.org or API-Football).
- Videos play through YouTube's own embedded player and are never downloaded or re-hosted.
- To add another competition, add an entry to `SOURCES` (and optionally `TABLES`) in `scripts/update.mjs`
  and a tab in `src/index.template.html`.
