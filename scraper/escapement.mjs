// Keeps site/data/escapement.json up to date from WDFW's weekly "In-Season
// Hatchery Escapement Report" PDFs. Each run reads WDFW's index page, downloads
// only the reports it has not seen before, and folds them into a per-hatchery
// history. The first run backfills about two years so charts can compare this
// season with the last one.

import { parseEscapementPdf } from './escapement-pdf.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_ATTEMPTS = 3;

function listReportLinks(html, baseUrl) {
  const links = new Map();
  const re = /href="(\/sites\/default\/files\/(\d{4})-(\d{2})\/([^"]+\.pdf))"/gi;
  let m;
  while ((m = re.exec(html))) {
    const file = decodeURIComponent(m[4]);
    if (!/escapement/i.test(file) && !/^\d{6}(_\d+)?\.pdf$/i.test(file)) continue;
    const url = new URL(m[1], baseUrl).href;
    links.set(url, { url, folder: `${m[2]}-${m[3]}` });
  }
  return [...links.values()];
}

function monthsAgo(n) {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() - n);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export async function updateEscapement(cfg, io, previous, { backfillMonths, log = () => {} } = {}) {
  const ecfg = cfg.escapement;
  const riverOf = new Map();
  for (const river of ecfg.rivers) for (const f of river.facilities) riverOf.set(f, river.key);

  const state = {
    reports: previous?.reports ? [...previous.reports] : [],
    failed: { ...(previous?.failed || {}) },
    series: new Map((previous?.series || []).map((s) => [seriesKey(s), { ...s, points: [...s.points] }])),
    latest: previous?.latest || null,
  };
  const seen = new Set(state.reports.map((r) => r.url));

  const res = await io.fetch(ecfg.indexUrl);
  if (!res.ok) throw new Error(`HTTP ${res.status} from wdfw.wa.gov`);
  const links = listReportLinks(await res.text(), ecfg.indexUrl);
  if (!links.length) throw new Error('No escapement report links found on the WDFW page (layout changed?)');

  // First run: go back far enough for a year-over-year comparison.
  // Later runs: only look at the last few months for anything new.
  const window = backfillMonths ?? (state.reports.length ? 3 : ecfg.backfillMonths);
  const cutoff = monthsAgo(window);
  const todo = links
    .filter((l) => l.folder >= cutoff && !seen.has(l.url) && (state.failed[l.url]?.attempts || 0) < MAX_ATTEMPTS)
    .sort((a, b) => a.folder.localeCompare(b.folder));

  log(`escapement: ${links.length} reports listed, ${todo.length} new to read`);
  let added = 0;
  for (const link of todo) {
    try {
      const pdf = await io.fetch(link.url);
      if (!pdf.ok) throw new Error(`HTTP ${pdf.status}`);
      const parsed = await parseEscapementPdf(new Uint8Array(await pdf.arrayBuffer()));
      if (!parsed.reportDate || !parsed.records.length) throw new Error('could not read any rows from this PDF');

      const local = mergeDuplicates(parsed.records.filter((r) => riverOf.has(r.facility)));
      for (const r of local) {
        const meta = { facility: r.facility, river: riverOf.get(r.facility), species: r.species, stock: r.stock, origin: r.origin };
        const key = seriesKey(meta);
        if (!state.series.has(key)) state.series.set(key, { ...meta, points: [] });
        const s = state.series.get(key);
        s.points = s.points.filter((p) => p[0] !== parsed.reportDate);
        s.points.push([parsed.reportDate, r.adultTotal ?? 0, r.jackTotal ?? 0]);
      }
      state.reports = state.reports.filter((r) => r.date !== parsed.reportDate);
      state.reports.push({ date: parsed.reportDate, url: link.url });
      if (!state.latest || parsed.reportDate >= state.latest.date) {
        state.latest = {
          date: parsed.reportDate,
          url: link.url,
          records: local.map((r) => ({ ...r, river: riverOf.get(r.facility) })),
        };
      }
      delete state.failed[link.url];
      added++;
      log(`  + ${parsed.reportDate}  ${local.length} local rows`);
    } catch (err) {
      const attempts = (state.failed[link.url]?.attempts || 0) + 1;
      state.failed[link.url] = { attempts, error: String(err.message || err) };
      log(`  ! ${link.url.split('/').pop()}: ${err.message || err}`);
    }
    await sleep(350);  // be a polite guest on WDFW's server
  }

  state.reports.sort((a, b) => a.date.localeCompare(b.date));
  const series = [...state.series.values()].map((s) => ({
    ...s,
    points: s.points.sort((a, b) => a[0].localeCompare(b[0])),
  }));
  if (!state.latest) throw new Error('No escapement report could be read');

  return {
    added,
    data: {
      updatedAt: new Date().toISOString(),
      indexUrl: ecfg.indexUrl,
      latest: state.latest,
      reports: state.reports,
      failed: state.failed,
      series,
    },
  };
}

function seriesKey(s) {
  return [s.facility, s.species, s.stock, s.origin].join('|');
}

const SUM_FIELDS = ['adultTotal', 'jackTotal', 'eggtake', 'adultsOnHand', 'jacksOnHand', 'lethalSpawned',
  'liveSpawned', 'released', 'liveShipped', 'mortality', 'surplus'];

// A report occasionally lists the same hatchery/species/stock twice; add them up.
function mergeDuplicates(records) {
  const out = new Map();
  for (const r of records) {
    const key = seriesKey(r);
    const have = out.get(key);
    if (!have) { out.set(key, { ...r }); continue; }
    for (const f of SUM_FIELDS) have[f] = (have[f] ?? 0) + (r[f] ?? 0);
    if (r.lastEntry && (!have.lastEntry || r.lastEntry > have.lastEntry)) have.lastEntry = r.lastEntry;
    if (r.comments && r.comments !== have.comments) have.comments = [have.comments, r.comments].filter(Boolean).join(' ');
  }
  return [...out.values()];
}
