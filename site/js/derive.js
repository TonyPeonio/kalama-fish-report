// Turns raw scraped data into the plain-language numbers the page shows.
// No network access and no DOM in here.

export const TZ = 'America/Los_Angeles';
const DAY = 86400;

const dtf = (o) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, ...o });
const FMT = {
  time: dtf({ hour: 'numeric', minute: '2-digit' }),
  hour: dtf({ hour: 'numeric' }),
  weekday: dtf({ weekday: 'long' }),
  weekdayShort: dtf({ weekday: 'short' }),
  monthDay: dtf({ month: 'short', day: 'numeric' }),
  monthDayLong: dtf({ month: 'long', day: 'numeric' }),
  full: dtf({ weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
  ymd: new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }),
};
// Accepts a Date, an ISO string, epoch seconds or epoch milliseconds.
const asDate = (t) => (t instanceof Date ? t : new Date(typeof t === 'number' ? (t < 1e11 ? t * 1000 : t) : t));

export const fmt = {
  time: (t) => FMT.time.format(asDate(t)),
  hour: (t) => FMT.hour.format(asDate(t)),
  weekday: (t) => FMT.weekday.format(asDate(t)),
  weekdayShort: (t) => FMT.weekdayShort.format(asDate(t)),
  monthDay: (t) => FMT.monthDay.format(asDate(t)),
  monthDayLong: (t) => FMT.monthDayLong.format(asDate(t)),
  full: (t) => FMT.full.format(asDate(t)),
  ymd: (t) => FMT.ymd.format(asDate(t)),
  num: (v, digits = 0) => (v == null ? '–' : Number(v).toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits })),
  signed: (v, digits = 0) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits })}`,
  // "Today", "Tomorrow", or the weekday, for a time relative to now.
  dayName(t, now = Date.now()) {
    const a = fmt.ymd(t); const today = fmt.ymd(new Date(now));
    if (a === today) return 'today';
    if (a === fmt.ymd(new Date(now + DAY * 1000))) return 'tomorrow';
    if (a === fmt.ymd(new Date(now - DAY * 1000))) return 'yesterday';
    return fmt.weekday(t);
  },
  ago(t, now = Date.now()) {
    const mins = Math.round((now - asDate(t).getTime()) / 60000);
    if (mins < 2) return 'just now';
    if (mins < 60) return `${mins} min ago`;
    if (mins < 36 * 60) return `${Math.round(mins / 60)} hr ago`;
    return `${Math.round(mins / 1440)} days ago`;
  },
  daysAgo(dateStr, now = Date.now()) {
    const days = Math.round((Date.parse(fmt.ymd(new Date(now))) - Date.parse(dateStr)) / (DAY * 1000));
    if (days <= 0) return 'today';
    if (days === 1) return 'yesterday';
    if (days < 14) return `${days} days ago`;
    if (days < 70) return `${Math.round(days / 7)} weeks ago`;
    return `${Math.round(days / 30.4)} months ago`;
  },
};

// A calendar date ("2026-12-17") as seconds, pinned to midday Pacific so it
// always lands on the right day when drawn on a Pacific-time axis.
export const dateToSec = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10), 20) / 1000;

const mean = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);
const windowMean = (points, from, to) => mean(points.filter((p) => p[0] > from && p[0] <= to).map((p) => p[1]));

// Change in the 24-hour average, which cancels out the daily tide swing.
export function trend(points, { steady = 0.15, relative = false } = {}) {
  if (!points?.length) return null;
  const end = points.at(-1)[0];
  const now = windowMean(points, end - DAY, end);
  const before = windowMean(points, end - 2 * DAY, end - DAY);
  if (now == null || before == null) return null;
  const delta = now - before;
  const size = relative ? Math.abs(delta) / (before || 1) : Math.abs(delta);
  return { delta, pct: before ? (delta / before) * 100 : 0, dir: size < steady ? 'steady' : delta > 0 ? 'rising' : 'falling', avgNow: now };
}

export function stageSummary(stage) {
  if (!stage?.observed?.length) return null;
  const obs = stage.observed;
  const values = obs.map((p) => p[1]);
  const tr = trend(obs);
  const nowT = stage.latest.t;
  const out = {
    now: stage.latest.v,
    at: nowT,
    trend: tr,
    low30: Math.min(...values),
    high30: Math.max(...values),
    avg30: mean(values),
    outlook: null,
  };
  // Outlook from NOAA's forecast, as 24-hour averages so tides don't confuse it.
  const fc = stage.forecast || [];
  if (fc.length > 24 && tr) {
    const windows = [];
    for (let k = 0; k < 7; k++) {
      const m = windowMean(fc, nowT + k * DAY, nowT + (k + 1) * DAY);
      if (m != null) windows.push({ k, mean: m, mid: nowT + (k + 0.5) * DAY });
    }
    if (windows.length) {
      const hi = windows.reduce((a, b) => (b.mean > a.mean ? b : a));
      const lo = windows.reduce((a, b) => (b.mean < a.mean ? b : a));
      const peak = fc.reduce((a, b) => (b[1] > a[1] ? b : a));
      out.outlook = { hi, lo, last: windows.at(-1), peak: { t: peak[0], v: peak[1] }, base: tr.avgNow };
    }
  }
  return out;
}

export function flowStatus(gauge, now = Date.now()) {
  const flow = gauge.flow;
  if (!flow) return null;
  const tr = trend(flow.points, { steady: 0.07, relative: true });
  const today = fmt.ymd(new Date(now));
  const normal = gauge.normals?.find((n) => n[0] === today) || gauge.normals?.at(-9) || null;
  let level = null;
  if (normal) {
    const v = tr?.avgNow ?? flow.latest.v;
    level = v < normal[1] ? 'low' : v > normal[3] ? 'high' : 'normal';
  }
  return { value: flow.latest.v, at: flow.latest.t, trend: tr, normal, level };
}

export function clarity(fnu) {
  if (fnu == null) return null;
  if (fnu < 5) return { word: 'Clear', detail: 'Very little sediment in the water.' };
  if (fnu < 15) return { word: 'Some color', detail: 'A light green tint. Many anglers like this.' };
  if (fnu < 40) return { word: 'Murky', detail: 'Noticeably cloudy. Fish hold closer to the bank.' };
  return { word: 'Muddy', detail: 'Heavy sediment. Tough fishing until it drops.' };
}

// ---------------------------------------------------------------------------
// Hatchery escapement
// ---------------------------------------------------------------------------
function splitSeasons(points) {
  const seasons = [];
  let cur = [];
  for (const p of points) {
    const prev = cur.at(-1);
    const gap = prev && p[0] - prev[0] > 24 * DAY;
    const reset = prev && p[1] < prev[1] * 0.6 && prev[1] - p[1] > 3;
    if (gap || reset) { seasons.push(cur); cur = []; }
    cur.push(p);
  }
  if (cur.length) seasons.push(cur);
  return seasons;
}

export function escapementView(esc, riverKey) {
  if (!esc?.latest) return null;
  const latestDate = esc.latest.date;
  const latestT = dateToSec(latestDate);
  const facilities = new Map();

  for (const s of esc.series) {
    if (s.river !== riverKey) continue;
    if (!facilities.has(s.facility)) facilities.set(s.facility, new Map());
    const bySpecies = facilities.get(s.facility);
    if (!bySpecies.has(s.species)) bySpecies.set(s.species, new Map());
    const byDate = bySpecies.get(s.species);
    for (const [date, adult, jack] of s.points) {
      const row = byDate.get(date) || [dateToSec(date), 0, 0];
      row[1] += adult; row[2] += jack;
      byDate.set(date, row);
    }
  }

  const out = [];
  for (const [facility, bySpecies] of facilities) {
    const species = [];
    for (const [name, byDate] of bySpecies) {
      const points = [...byDate.values()].sort((a, b) => a[0] - b[0]);
      const seasons = splitSeasons(points);
      const season = seasons.at(-1);
      const last = season.at(-1);
      if (last[0] !== latestT) continue;   // not in this week's report
      const records = esc.latest.records.filter((r) => r.facility === facility && r.species === name);
      const prev = season.at(-2);
      const week = prev && last[0] - prev[0] <= 10 * DAY ? Math.max(0, last[1] - prev[1]) : (season.length === 1 ? last[1] : null);
      const yearAgo = points.filter((p) => Math.abs(p[0] - (latestT - 364 * DAY)) <= 5 * DAY)
        .sort((a, b) => Math.abs(a[0] - (latestT - 364 * DAY)) - Math.abs(b[0] - (latestT - 364 * DAY)))[0] || null;
      const seasonStart = season[0][0];
      const lastSeason = points
        .filter((p) => p[0] >= seasonStart - 364 * DAY - 3 * DAY && p[0] <= latestT - 364 * DAY + 70 * DAY && p[0] < seasonStart)
        .map((p) => [p[0] + 364 * DAY, p[1], p[2]]);
      const lastEntry = records.map((r) => r.lastEntry).filter(Boolean).sort().at(-1) || null;
      const sumBy = (origin) => records.filter((r) => r.origin === origin).reduce((a, r) => a + (r.adultTotal || 0), 0);
      const hatchery = sumBy('hatchery');
      const wild = sumBy('wild');
      species.push({
        facility, species: name,
        adults: last[1], jacks: last[2],
        week, yearAgo: yearAgo ? yearAgo[1] : null,
        lastEntry,
        active: lastEntry ? (latestT - dateToSec(lastEntry)) <= 21 * DAY : false,
        hatchery, wild, other: Math.max(0, last[1] - hatchery - wild),
        onHand: records.reduce((a, r) => a + (r.adultsOnHand || 0), 0),
        season, lastSeason, records,
      });
    }
    species.sort((a, b) => (b.active - a.active) || ((b.week || 0) - (a.week || 0)) || (b.adults - a.adults));
    if (species.length) out.push({ facility, species, total: species.reduce((a, s) => a + s.adults, 0) });
  }
  // Facilities with fish arriving come first; otherwise keep the order from config.js.
  const order = esc.series.length ? [...facilities.keys()] : [];
  const hasActive = (f) => f.species.some((s) => s.active);
  out.sort((a, b) => (hasActive(b) - hasActive(a)) || (order.indexOf(a.facility) - order.indexOf(b.facility)));
  return { date: latestDate, url: esc.latest.url, facilities: out };
}

// ---------------------------------------------------------------------------
// Dam counts
// ---------------------------------------------------------------------------
export function damStats(dam, history, key) {
  if (!dam?.days?.length) return null;
  const counts = dam.counts[key] || [];
  const n = dam.days.length;
  const toSec = (year, md) => dateToSec(`${year}-${md}`);
  const points = dam.days.map((d, i) => [toSec(dam.year, d), counts[i]]);
  const sum = (arr) => arr.reduce((a, b) => a + (b || 0), 0);
  const lastDay = dam.days[n - 1];
  const out = {
    year: dam.year,
    lastDate: `${dam.year}-${lastDay}`,
    latest: counts[n - 1] ?? 0,
    week: sum(counts.slice(-7)),
    ytd: sum(counts),
    points,
    avgPoints: null, lastYearPoints: null, avgYtd: null, lastYearYtd: null, avgYears: null, lastYear: null,
  };
  if (history?.average?.[key]) {
    const avg = history.average[key];
    out.avgPoints = history.days.filter((d) => d !== '02-29' || dam.days.includes('02-29')).map((d) => [toSec(dam.year, d), avg[history.days.indexOf(d)]]);
    out.avgYtd = sum(history.days.map((d, i) => (d <= lastDay ? avg[i] : 0)));
    out.avgYears = history.averageYears;
  }
  if (history?.lastYear?.counts?.[key]) {
    const ly = history.lastYear;
    out.lastYear = ly.year;
    out.lastYearPoints = ly.days.map((d, i) => [toSec(dam.year, d), ly.counts[key][i]]);
    out.lastYearYtd = sum(ly.days.map((d, i) => (d <= lastDay ? ly.counts[key][i] : 0)));
  }
  return out;
}

// 7-day rolling average, to calm down noisy daily counts.
export function rolling(points, window = 7) {
  return points.map((p, i) => {
    const slice = points.slice(Math.max(0, i - window + 1), i + 1).map((q) => q[1] || 0);
    return [p[0], Math.round((slice.reduce((a, b) => a + b, 0) / slice.length) * 10) / 10];
  });
}

// ---------------------------------------------------------------------------
// Tides, sun and moon
// ---------------------------------------------------------------------------
// Smooth curve through predicted highs and lows (cosine between each pair).
export function tideCurve(events, step = 600) {
  const pts = [];
  for (let i = 0; i < events.length - 1; i++) {
    const a = events[i]; const b = events[i + 1];
    for (let t = a.t; t < b.t; t += step) {
      const f = (1 - Math.cos(Math.PI * (t - a.t) / (b.t - a.t))) / 2;
      pts.push([t, Math.round((a.ft + (b.ft - a.ft) * f) * 100) / 100]);
    }
  }
  if (events.length) pts.push([events.at(-1).t, events.at(-1).ft]);
  return pts;
}

export function sunTimes(date, lat, lon) {
  const rad = Math.PI / 180; const dayMs = 86400000; const J1970 = 2440588; const J2000 = 2451545;
  const toJulian = (d) => d.getTime() / dayMs - 0.5 + J1970;
  const fromJulian = (j) => new Date((j + 0.5 - J1970) * dayMs);
  const lw = -lon * rad; const phi = lat * rad;
  const d = toJulian(date) - J2000;
  const n = Math.round(d - 0.0009 - lw / (2 * Math.PI));
  const ds = 0.0009 + lw / (2 * Math.PI) + n;
  const M = rad * (357.5291 + 0.98560028 * ds);
  const C = rad * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
  const L = M + C + rad * 102.9372 + Math.PI;
  const dec = Math.asin(Math.sin(L) * Math.sin(rad * 23.4397));
  const noon = J2000 + ds + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);
  const angle = (h) => Math.acos((Math.sin(h * rad) - Math.sin(phi) * Math.sin(dec)) / (Math.cos(phi) * Math.cos(dec))) / (2 * Math.PI);
  const sun = angle(-0.833); const civil = angle(-6);
  return {
    firstLight: fromJulian(noon - civil), sunrise: fromJulian(noon - sun),
    sunset: fromJulian(noon + sun), lastLight: fromJulian(noon + civil),
  };
}

export function moonPhase(date) {
  const synodic = 29.530588853;
  const age = (((date.getTime() - Date.UTC(2000, 0, 6, 18, 14)) / 86400000) % synodic + synodic) % synodic;
  const f = age / synodic;
  const names = ['New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous', 'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'];
  return { fraction: f, lit: Math.round(((1 - Math.cos(2 * Math.PI * f)) / 2) * 100), name: names[Math.round(f * 8) % 8] };
}
