#!/usr/bin/env node
// The morning scrape. Fetches every data source and writes plain JSON files
// into site/data/, which the static site reads. No AI, no API keys.
//
//   node scraper/run.mjs               normal daily run
//   node scraper/run.mjs --backfill    re-check ~2 years of WDFW reports
//   node scraper/run.mjs --quick       skip the WDFW PDFs (live gauges only)

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG } from '../site/js/config.js';
import { fetchLive, fetchDamYear, DAM_SPECIES } from '../site/js/sources.js';
import { updateEscapement } from './escapement.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = path.join(ROOT, 'site', 'data');
const args = new Set(process.argv.slice(2));
const log = (...a) => console.log(...a);

// fetch with a timeout, a descriptive User-Agent and a couple of retries.
async function politeFetch(url, options = {}) {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 1500 * attempt));
    try {
      const res = await fetch(url, {
        ...options,
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; fishing-dashboard/1.0)', ...(options.headers || {}) },
        signal: AbortSignal.timeout(60_000),
      });
      if (res.status >= 500 || res.status === 429) { lastError = new Error(`HTTP ${res.status} from ${new URL(url).host}`); continue; }
      return res;
    } catch (err) {
      lastError = new Error(`${new URL(url).host}: ${err.cause?.code || err.name || err.message}`);
    }
  }
  throw lastError;
}

async function readJson(name) {
  try { return JSON.parse(await fs.readFile(path.join(DATA_DIR, name), 'utf8')); } catch { return null; }
}

async function writeJson(name, data) {
  const file = path.join(DATA_DIR, name);
  await fs.writeFile(`${file}.tmp`, JSON.stringify(data));
  await fs.rename(`${file}.tmp`, file);
}

// Ten-year average and last year's counts at the dam. Past years never change,
// so this is rebuilt only when the calendar year rolls over.
async function updateDamHistory(io, currentYear) {
  const previous = await readJson('dam-history.json');
  if (previous?.forYear === currentYear) return { data: previous, rebuilt: false };

  const years = [];
  for (let y = currentYear - 10; y < currentYear; y++) {
    try { years.push(await fetchDamYear(CONFIG, io, y)); } catch (err) { log(`  dam history ${y}: ${err.message}`); }
    await new Promise((r) => setTimeout(r, 300));
  }
  if (!years.length) throw new Error('could not load any past years of dam counts');

  const days = [];
  for (let d = new Date(Date.UTC(2024, 0, 1)); d.getUTCFullYear() === 2024; d.setUTCDate(d.getUTCDate() + 1)) {
    days.push(`${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`);
  }
  const average = {};
  for (const s of DAM_SPECIES) {
    average[s.key] = days.map((day) => {
      let sum = 0; let n = 0;
      for (const y of years) {
        const i = y.days.indexOf(day);
        if (i >= 0) { sum += y.counts[s.key][i]; n++; }
      }
      return n ? Math.round(sum / n) : 0;
    });
  }
  const last = years.at(-1);
  return {
    rebuilt: true,
    data: {
      forYear: currentYear,
      averageYears: [years[0].year, last.year],
      days,
      average,
      lastYear: { year: last.year, days: last.days, counts: last.counts },
    },
  };
}

async function main() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const io = { fetch: politeFetch };
  const started = Date.now();
  log(`Fishing report scrape, ${new Date().toISOString()}`);

  // 1. Live gauges, counts, stocking, weather.
  const previous = await readJson('live.json');
  const live = await fetchLive(CONFIG, {
    fetch: politeFetch,
    previous,
    onProgress: (p) => log(`  ${p.ok ? 'ok  ' : 'FAIL'} ${p.label}`),
  });

  // 2. Dam count history (yearly).
  if (live.dam) {
    try {
      const { data, rebuilt } = await updateDamHistory(io, live.dam.year);
      if (rebuilt) { await writeJson('dam-history.json', data); log('  ok   Dam 10-year average rebuilt'); }
      live.status.damHistory = { ok: true, fetchedAt: live.generatedAt };
    } catch (err) {
      live.status.damHistory = { ok: false, error: String(err.message || err), fetchedAt: null };
      log(`  FAIL Dam history: ${err.message}`);
    }
  }

  // 3. WDFW weekly hatchery escapement PDFs.
  const prevEsc = await readJson('escapement.json');
  if (args.has('--quick')) {
    live.status.escapement = previous?.status?.escapement || { ok: Boolean(prevEsc), fetchedAt: prevEsc?.updatedAt || null };
  } else {
    try {
      const { data, added } = await updateEscapement(CONFIG, io, prevEsc, {
        backfillMonths: args.has('--backfill') ? CONFIG.escapement.backfillMonths : undefined,
        log,
      });
      await writeJson('escapement.json', data);
      live.status.escapement = { ok: true, fetchedAt: live.generatedAt, latestReport: data.latest.date, added };
      log(`  ok   Hatchery escapement (latest report ${data.latest.date}, ${added} new)`);
    } catch (err) {
      live.status.escapement = {
        ok: false, error: String(err.message || err),
        fetchedAt: previous?.status?.escapement?.fetchedAt ?? null,
        latestReport: prevEsc?.latest?.date ?? null,
      };
      log(`  FAIL Hatchery escapement: ${err.message}`);
    }
  }

  await writeJson('live.json', live);

  const results = Object.values(live.status);
  const failed = results.filter((s) => !s.ok).length;
  log(`Done in ${((Date.now() - started) / 1000).toFixed(1)}s: ${results.length - failed} of ${results.length} sources updated.`);
  if (failed === results.length) process.exit(1);
}

main().catch((err) => { console.error(err); process.exit(1); });
