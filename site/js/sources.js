// Data fetchers shared by the morning scraper (Node) and the in-page
// "Refresh" button (browser). Every source here is a public government or
// university API that allows cross-origin requests, so the same code runs in
// both places. Nothing in this file needs an API key.

const HOUR = 3600_000;
const DAY = 24 * HOUR;

async function getJson(io, url) {
  const res = await io.fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
  return res.json();
}

async function getText(io, url) {
  const res = await io.fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
  return res.text();
}

// Collapse an irregular series into one averaged point per hour: [[epochSeconds, value], ...]
export function hourly(points) {
  const buckets = new Map();
  for (const [ms, v] of points) {
    if (!Number.isFinite(ms) || !Number.isFinite(v)) continue;
    const key = Math.floor(ms / HOUR);
    const b = buckets.get(key);
    if (b) { b[0] += v; b[1] += 1; } else buckets.set(key, [v, 1]);
  }
  return [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([key, [sum, n]]) => [key * 3600, Math.round((sum / n) * 100) / 100]);
}

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const parseUtc = (s) => Date.parse(s.replace(' ', 'T') + 'Z');

// ---------------------------------------------------------------------------
// Columbia River stage at Kalama: observed + official forecast (NOAA NWPS)
// ---------------------------------------------------------------------------
export async function fetchStage(cfg, io) {
  const base = `https://api.water.noaa.gov/nwps/v1/gauges/${cfg.stage.gauge}`;
  const data = await getJson(io, `${base}/stageflow`);
  const clean = (rows) => (rows || [])
    .filter((r) => r.primary > -900)
    .map((r) => [Date.parse(r.validTime), r.primary]);
  const observedRaw = clean(data.observed?.data);
  if (!observedRaw.length) throw new Error('NOAA returned no river stage readings');
  const last = observedRaw[observedRaw.length - 1];
  return {
    gauge: cfg.stage.gauge,
    name: cfg.stage.name,
    unit: 'ft',
    latest: { t: Math.round(last[0] / 1000), v: last[1] },
    observed: hourly(observedRaw),
    forecast: hourly(clean(data.forecast?.data).filter(([ms]) => ms > last[0])),
    forecastIssued: data.forecast?.issuedTime || null,
    sourceUrl: `https://water.noaa.gov/gauges/${cfg.stage.gauge.toLowerCase()}`,
  };
}

// ---------------------------------------------------------------------------
// River flows, gauge heights and turbidity (USGS)
// ---------------------------------------------------------------------------
function parseRdb(text) {
  const lines = text.split(/\r?\n/).filter((l) => l && !l.startsWith('#'));
  if (lines.length < 3) return [];
  const cols = lines[0].split('\t');
  return lines.slice(2).map((line) => {
    const cells = line.split('\t');
    return Object.fromEntries(cols.map((c, i) => [c, cells[i]]));
  });
}

async function fetchNormals(cfg, io, now) {
  const sites = cfg.gauges.filter((g) => g.normals).map((g) => g.id);
  if (!sites.length) return {};
  const text = await getText(io,
    `https://waterservices.usgs.gov/nwis/stat/?format=rdb&sites=${sites.join(',')}&statReportType=daily&statTypeCd=p25,median,p75&parameterCd=00060`);
  const byDay = {};
  for (const row of parseRdb(text)) {
    (byDay[row.site_no] ||= {})[`${pad(row.month_nu)}-${pad(row.day_nu)}`] =
      [Number(row.p25_va), Number(row.p50_va), Number(row.p75_va)];
  }
  // Keep only the window the charts draw: 31 days back, 8 days ahead.
  const out = {};
  for (const site of Object.keys(byDay)) {
    const days = [];
    for (let i = -31; i <= 8; i++) {
      const d = new Date(now + i * DAY);
      const stats = byDay[site][`${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`];
      if (stats && stats.every(Number.isFinite)) days.push([ymd(d), ...stats]);
    }
    out[site] = days;
  }
  return out;
}

export async function fetchFlows(cfg, io) {
  const now = Date.now();
  const sites = cfg.gauges.map((g) => g.id).join(',');
  const [iv, normals] = await Promise.all([
    getJson(io, `https://waterservices.usgs.gov/nwis/iv/?format=json&sites=${sites}&parameterCd=00060,00065,63680,72137&period=P30D&siteStatus=all`),
    fetchNormals(cfg, io, now).catch(() => ({})),  // nice-to-have; never block flows on it
  ]);

  const bySite = {};
  for (const ts of iv.value?.timeSeries || []) {
    const site = ts.sourceInfo?.siteCode?.[0]?.value;
    const param = ts.variable?.variableCode?.[0]?.value;
    const noData = ts.variable?.noDataValue;
    const points = (ts.values?.[0]?.value || [])
      .map((v) => [Date.parse(v.dateTime), Number(v.value)])
      .filter(([, v]) => Number.isFinite(v) && v !== noData && v > -9000);
    if (site && param && points.length) (bySite[site] ||= {})[param] = points;
  }

  const gauges = cfg.gauges.map((g) => {
    const s = bySite[g.id] || {};
    const series = (param) => {
      const pts = s[param];
      if (!pts) return null;
      const last = pts[pts.length - 1];
      return { latest: { t: Math.round(last[0] / 1000), v: last[1] }, points: hourly(pts) };
    };
    return {
      id: g.id, key: g.key, name: g.name, short: g.short, note: g.note,
      flow: series(g.flowParam) || series('00060'),
      flowIsTideFiltered: g.flowParam === '72137' && Boolean(s['72137']),
      height: series('00065'),
      turbidity: series('63680'),
      normals: normals[g.id] || null,
      sourceUrl: `https://waterdata.usgs.gov/monitoring-location/${g.id}/`,
    };
  });
  if (!gauges.some((g) => g.flow || g.height)) throw new Error('USGS returned no gauge readings');
  return { gauges };
}

// ---------------------------------------------------------------------------
// Tides at Kalama + Columbia water temperature (NOAA CO-OPS)
// ---------------------------------------------------------------------------
export async function fetchTides(cfg, io) {
  const api = 'https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?format=json&units=english&time_zone=gmt&application=fishing-dashboard';
  const start = new Date(Date.now() - 12 * HOUR);
  const begin = `${start.getUTCFullYear()}${pad(start.getUTCMonth() + 1)}${pad(start.getUTCDate())}`;
  const [pred, temp] = await Promise.all([
    getJson(io, `${api}&product=predictions&datum=MLLW&interval=hilo&begin_date=${begin}&range=120&station=${cfg.tides.station}`),
    getJson(io, `${api}&product=water_temperature&interval=h&range=720&station=${cfg.tides.tempStation}`).catch(() => null),
  ]);
  if (!pred.predictions) throw new Error(pred.error?.message || 'NOAA returned no tide predictions');
  const tempPoints = (temp?.data || [])
    .map((r) => [Math.round(parseUtc(r.t) / 1000), Number(r.v)])
    .filter(([, v]) => Number.isFinite(v) && v > 20 && v < 90 );
  return {
    station: cfg.tides.station,
    name: cfg.tides.name,
    events: pred.predictions.map((p) => ({ t: Math.round(parseUtc(p.t) / 1000), ft: Number(p.v), type: p.type })),
    waterTemp: tempPoints.length
      ? { name: cfg.tides.tempName, latest: { t: tempPoints.at(-1)[0], v: tempPoints.at(-1)[1] }, points: tempPoints }
      : null,
    sourceUrl: `https://tidesandcurrents.noaa.gov/noaatidepredictions.html?id=${cfg.tides.station}`,
  };
}

// ---------------------------------------------------------------------------
// Bonneville Dam daily fish ladder counts (Columbia Basin Research DART)
// ---------------------------------------------------------------------------
export const DAM_SPECIES = [
  { key: 'chinook', col: 'Chin', name: 'Chinook' },
  { key: 'jackChinook', col: 'JChin', name: 'Jack Chinook' },
  { key: 'steelhead', col: 'Stlhd', name: 'Steelhead' },
  { key: 'wildSteelhead', col: 'WStlhd', name: 'Wild steelhead' },
  { key: 'coho', col: 'Coho', name: 'Coho' },
  { key: 'jackCoho', col: 'JCoho', name: 'Jack coho' },
  { key: 'sockeye', col: 'Sock', name: 'Sockeye' },
  { key: 'shad', col: 'Shad', name: 'Shad' },
  { key: 'chum', col: 'Chum', name: 'Chum' },
];

export async function fetchDamYear(cfg, io, year) {
  const url = `https://www.cbr.washington.edu/dart/cs/php/rpt/adult_daily.php?sc=1&outputFormat=csv&year=${year}&proj=${cfg.dam.project}&span=no&startdate=1%2F1&enddate=12%2F31&run=&syear=${year}&eyear=${year}`;
  const lines = (await getText(io, url)).split(/\r?\n/);
  const header = lines[0].split(',');
  if (!header.includes('Date') || !header.includes('Stlhd')) throw new Error('DART fish count format changed');
  const idx = Object.fromEntries(header.map((h, i) => [h, i]));
  const days = [];
  const counts = Object.fromEntries(DAM_SPECIES.map((s) => [s.key, []]));
  const tempC = [];
  for (const line of lines.slice(1)) {
    const cells = line.split(',');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cells[idx.Date] || '')) continue;
    days.push(cells[idx.Date].slice(5));
    for (const s of DAM_SPECIES) counts[s.key].push(Number(cells[idx[s.col]]) || 0);
    const t = cells[idx.TempC];
    tempC.push(t === '' || t == null ? null : Number(t));
  }
  if (!days.length) throw new Error(`DART has no ${year} counts yet`);
  return { year, days, counts, tempC };
}

export async function fetchDam(cfg, io) {
  const year = new Date().getUTCFullYear();
  let current;
  try {
    current = await fetchDamYear(cfg, io, year);
  } catch (err) {
    // First days of January: the new year's file can be empty.
    current = await fetchDamYear(cfg, io, year - 1);
  }
  return {
    name: cfg.dam.name,
    ...current,
    sourceUrl: 'https://www.cbr.washington.edu/dart/query/adult_daily',
  };
}

// ---------------------------------------------------------------------------
// Trout stocking (WDFW via data.wa.gov)
// ---------------------------------------------------------------------------
export async function fetchStocking(cfg, io) {
  const names = cfg.stocking.lakes.map((l) => `'${l.id.replace(/'/g, "''")}'`).join(',');
  const since = `${new Date().getUTCFullYear() - cfg.stocking.since}-01-01`;
  const where = `release_location in(${names}) AND release_start_date >= '${since}'`;
  const url = 'https://data.wa.gov/resource/6fex-3r7d.json'
    + '?$select=release_start_date,release_location,species,number_released,number_of_fish_per_pound,total_pounds,lifestage,facility'
    + `&$where=${encodeURIComponent(where)}&$order=${encodeURIComponent('release_start_date DESC')}&$limit=2000`;
  const rows = await getJson(io, url);
  if (!Array.isArray(rows)) throw new Error('data.wa.gov returned an unexpected response');
  const title = (s) => (s || '').toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
  return {
    plants: rows.map((r) => {
      const perPound = Number(r.number_of_fish_per_pound) || null;
      return {
        date: (r.release_start_date || '').slice(0, 10),
        lake: r.release_location,
        species: title(r.species),
        count: Number(r.number_released) || 0,
        perPound,
        pounds: Number(r.total_pounds) || null,
        stage: title(r.lifestage),
        hatchery: title(r.facility),
      };
    }).filter((p) => p.date && p.count > 0),
    sourceUrl: 'https://wdfw.wa.gov/fishing/reports/stocking/trout-plants',
  };
}

// ---------------------------------------------------------------------------
// Weather forecast + active alerts (National Weather Service)
// ---------------------------------------------------------------------------
export async function fetchWeather(cfg, io) {
  const { office, gridX, gridY } = cfg.weather;
  const [fc, alerts] = await Promise.all([
    getJson(io, `https://api.weather.gov/gridpoints/${office}/${gridX},${gridY}/forecast`),
    getJson(io, `https://api.weather.gov/alerts/active?point=${cfg.home.lat},${cfg.home.lon}`).catch(() => null),
  ]);
  const periods = fc.properties?.periods;
  if (!periods?.length) throw new Error('NWS returned no forecast');
  return {
    updated: fc.properties.updateTime || null,
    periods: periods.map((p) => ({
      name: p.name,
      start: p.startTime,
      day: p.isDaytime,
      temp: p.temperature,
      rain: p.probabilityOfPrecipitation?.value ?? null,
      wind: p.windSpeed,
      windDir: p.windDirection,
      short: p.shortForecast,
      detail: p.detailedForecast,
    })),
    alerts: (alerts?.features || []).map((f) => ({
      event: f.properties.event,
      severity: f.properties.severity,
      headline: f.properties.headline,
      ends: f.properties.ends || f.properties.expires,
      url: f.properties['@id'] || null,
    })),
    sourceUrl: `https://forecast.weather.gov/MapClick.php?lat=${cfg.home.lat}&lon=${cfg.home.lon}`,
  };
}

// ---------------------------------------------------------------------------
// Run everything. A source that fails keeps its previous data and is flagged,
// so one outage never blanks the page.
// ---------------------------------------------------------------------------
export const LIVE_SOURCES = [
  { key: 'stage', label: 'Columbia level at Kalama', org: 'NOAA', run: fetchStage },
  { key: 'flows', label: 'River flows', org: 'USGS', run: fetchFlows },
  { key: 'tides', label: 'Tides & water temperature', org: 'NOAA', run: fetchTides },
  { key: 'dam', label: 'Bonneville Dam fish counts', org: 'Columbia Basin Research', run: fetchDam },
  { key: 'stocking', label: 'Trout stocking', org: 'WDFW', run: fetchStocking },
  { key: 'weather', label: 'Weather forecast', org: 'National Weather Service', run: fetchWeather },
];

export async function fetchLive(cfg, { fetch: fetchImpl, previous = null, onProgress = () => {} } = {}) {
  const io = { fetch: fetchImpl || ((...a) => globalThis.fetch(...a)) };
  const now = new Date().toISOString();
  const live = { generatedAt: now, status: {} };
  let done = 0;
  await Promise.all(LIVE_SOURCES.map(async (src) => {
    try {
      live[src.key] = await src.run(cfg, io);
      live.status[src.key] = { ok: true, fetchedAt: now };
    } catch (err) {
      live[src.key] = previous?.[src.key] ?? null;
      live.status[src.key] = {
        ok: false,
        error: String(err?.message || err),
        fetchedAt: previous?.status?.[src.key]?.fetchedAt ?? null,
      };
    }
    onProgress({ key: src.key, label: src.label, done: ++done, total: LIVE_SOURCES.length, ok: live.status[src.key].ok });
  }));
  return live;
}
