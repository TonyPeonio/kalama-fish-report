# Joey's Kalama Fish Report

A fishing conditions page for the Columbia River at Kalama, the Kalama River and nearby lakes.
It collects public data every morning and shows it as plain-language numbers, animations and charts.

## What it shows

| Section | Source | How it is read |
|---|---|---|
| Hatchery fish counts (Kalama, Lewis, Cowlitz/Toutle, Washougal) | WDFW weekly *In-Season Hatchery Escapement Report* PDFs | PDF text is parsed by `scraper/escapement-pdf.mjs` |
| Columbia level at Kalama + 7-day forecast | NOAA National Water Prediction Service, gauge `KLMW1` | JSON API |
| River flows, gauge height, turbidity, normal-for-the-date | USGS Water Services | JSON / tab-separated |
| Tides at Kalama, Columbia water temperature | NOAA Tides & Currents | JSON API |
| Bonneville Dam ladder counts + 10-year average | Columbia Basin Research DART (Army Corps counts) | CSV |
| Trout stocking by lake | WDFW fish plants on data.wa.gov | JSON API |
| Weather forecast and alerts | National Weather Service | JSON API |

No API keys, no accounts and no AI are involved in collecting the data.

## How it updates

- **Every morning** GitHub Actions runs `.github/workflows/morning-update.yml` (about 5:20 AM Pacific).
  It runs the scraper, saves the new JSON into `site/data/`, and publishes `site/` to GitHub Pages.
- **Refresh button** on the page pulls the live gauges, counts, stocking and weather straight from the
  agencies in the browser, any time. WDFW's weekly PDFs are only read by the morning run.
- To force a full update by hand: repo → **Actions** → **Morning update** → **Run workflow**.

If a source is down, the page keeps its last good numbers and flags that source at the bottom.

## Changing what it tracks

Everything location-specific is in [`site/js/config.js`](site/js/config.js): lakes, river gauges,
hatcheries, the tide station and the forecast point. Edit, commit, push; the site redeploys itself.

## Running it on your own computer

```
npm install
npm run scrape     # collect data once (first run reads ~2 years of WDFW reports, takes a few minutes)
npm start          # open http://localhost:4173
```

With `npm start`, the Refresh button re-runs the full scraper, PDFs included.

## Layout

```
site/                 the website (plain HTML/CSS/JS, no build step)
  js/config.js        locations and sources
  js/sources.js       data fetchers shared by the scraper and the Refresh button
  js/derive.js        turns raw data into the numbers and sentences on the page
  js/charts.js        the SVG charts
  data/               JSON written by the scraper
scraper/              the morning job (Node 20+)
server.mjs            optional local server
```

All counts are preliminary, as published by the agencies. Check current WDFW regulations before fishing.
