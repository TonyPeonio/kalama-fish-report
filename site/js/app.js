import { CONFIG } from './config.js';
import { fetchLive, DAM_SPECIES, LIVE_SOURCES } from './sources.js';
import { timeChart, sparkline, compact } from './charts.js';
import {
  fmt, dateToSec, trend, stageSummary, flowStatus, clarity, escapementView,
  damStats, rolling, tideCurve, sunTimes, moonPhase,
} from './derive.js';

const DAY = 86400;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const titleCase = (s) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\bFcf\b/, 'Fish Collection Facility').replace(/\bCr\b/, 'Creek');
const SPECIES_NAMES = { 'Anadromous Coastal Cutthroat': 'Sea-run Cutthroat' };
const speciesName = (s) => SPECIES_NAMES[s] || s;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

const state = {
  live: null, esc: null, damHistory: null,
  river: CONFIG.escapement.rivers[0].key,
  damSpecies: null, damRange: 90,
  showQuiet: false,
  charts: [],
};

const ICON = {
  arrow: '<svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  temp: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M10 14V5a2 2 0 1 1 4 0v9a4 4 0 1 1-4 0z"/></svg>',
  drop: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/></svg>',
  wave: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 9c3-3 6 3 9 0s6 3 9 0M3 15c3-3 6 3 9 0s6 3 9 0"/></svg>',
  tide: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 18c3-3 6 3 9 0s6 3 9 0M12 13V4M8 8l4-4 4 4"/></svg>',
  cloud: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M7 18a4 4 0 0 1 0-8 5.5 5.5 0 0 1 10.5 1.500A3.3 3.3 0 0 1 17 18z"/></svg>',
  sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.600l1.4 1.400M17 17l1.4 1.400M5.6 18.400L7 17M17 7l1.4-1.4"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="M5 12.500l4.5 4.500L19 7.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>',
  up: '<svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  down: '<svg viewBox="0 0 24 24"><path d="M12 5v14M6 13l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  equal: '<svg viewBox="0 0 24 24"><path d="M5 9h14M5 15h14" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>',
  fish: '<svg viewBox="0 0 26 14"><path d="M0 7c4-6 11-7 17-3l8-4v14l-8-4C11 14 4 13 0 7z"/></svg>',
};

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------
async function loadJson(name) {
  const res = await fetch(`data/${name}?t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  return res.json();
}

async function loadData() {
  const [live, escData, damHistory] = await Promise.all([
    loadJson('live.json'),
    loadJson('escapement.json').catch(() => null),
    loadJson('dam-history.json').catch(() => null),
  ]);
  state.live = live; state.esc = escData; state.damHistory = damHistory;
}

function toast(message, ms = 4200) {
  const t = $('toast');
  t.textContent = message;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, ms);
}

function animateNumber(node, to, digits = 1) {
  const from = Number(node.dataset.value ?? to * 0.6);
  node.dataset.value = to;
  if (reduceMotion || !Number.isFinite(from)) { node.textContent = to.toFixed(digits); return; }
  const start = performance.now();
  const step = (now) => {
    const k = Math.min(1, (now - start) / 1400);
    const eased = 1 - (1 - k) ** 3;
    node.textContent = (from + (to - from) * eased).toFixed(digits);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function segmented(container, options, current, onPick) {
  container.innerHTML = '';
  for (const opt of options) {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', String(opt.value === current));
    b.textContent = opt.label;
    b.addEventListener('click', () => onPick(opt.value));
    container.append(b);
  }
}

// ---------------------------------------------------------------------------
// Header
// ---------------------------------------------------------------------------
function renderHeader() {
  const at = new Date(state.live.generatedAt);
  $('updated').innerHTML = `Updated ${esc(fmt.dayName(at))}<br>${esc(fmt.time(at))}`;
  const hoursOld = (Date.now() - at.getTime()) / 3600_000;
  const notice = $('notice');
  if (hoursOld > 30) {
    notice.hidden = false;
    notice.textContent = `These numbers were last collected ${fmt.ago(at)}. Press Refresh to pull the newest gauge readings now.`;
  } else notice.hidden = true;
}

// ---------------------------------------------------------------------------
// Hero
// ---------------------------------------------------------------------------
function nextTide(now = Date.now() / 1000) {
  return state.live.tides?.events?.find((e) => e.t > now) || null;
}

function renderHero() {
  const stage = state.live.stage;
  const s = stageSummary(stage);
  if (!s) { $('hero-summary').textContent = 'River level is not available right now.'; return; }
  animateNumber($('hero-value'), s.now, 1);
  $('hero-eyebrow').textContent = `${stage.name} · ${fmt.time(s.at)} ${fmt.dayName(s.at)}`;

  const tr = s.trend;
  if (tr) {
    const words = tr.dir === 'rising' ? `Rising, up ${Math.abs(tr.delta).toFixed(1)} ft since yesterday`
      : tr.dir === 'falling' ? `Dropping, down ${Math.abs(tr.delta).toFixed(1)} ft since yesterday`
        : 'Holding steady';
    $('hero-trend').innerHTML = `<span class="arrow ${tr.dir}">${ICON.arrow}</span>${esc(words)}`;
  }

  const parts = [];
  const pos = (s.trend?.avgNow ?? s.now) - s.low30;
  const span = s.high30 - s.low30 || 1;
  const where = pos / span > 0.75 ? 'near the top of' : pos / span < 0.25 ? 'near the bottom of' : 'in the middle of';
  parts.push(`The river is ${where} its range for the past month (<b>${s.low30.toFixed(1)}–${s.high30.toFixed(1)} ft</b>).`);
  const o = s.outlook;
  if (o) {
    if (o.hi.mean - o.base > 0.4) {
      let t = `NOAA expects it to climb to a daily average near <b>${o.hi.mean.toFixed(1)} ft ${esc(fmt.dayName(o.hi.mid * 1000))}</b>`;
      if (o.hi.mean - o.last.mean > 0.4 && o.last.k > o.hi.k) t += `, then ease back to about ${o.last.mean.toFixed(1)} ft by ${esc(fmt.weekday(o.last.mid))}`;
      parts.push(`${t}.`);
    } else if (o.base - o.lo.mean > 0.4) {
      parts.push(`NOAA expects it to drop to a daily average near <b>${o.lo.mean.toFixed(1)} ft by ${esc(fmt.weekday(o.lo.mid))}</b>.`);
    } else {
      parts.push(`NOAA expects it to hold near <b>${o.last.mean.toFixed(1)} ft</b> through ${esc(fmt.weekday(o.last.mid))}.`);
    }
  }
  const tide = nextTide();
  if (tide) parts.push(`Next ${tide.type === 'H' ? 'high' : 'low'} tide at Kalama is ${esc(fmt.time(tide.t))} ${esc(fmt.dayName(tide.t * 1000))}.`);
  $('hero-summary').innerHTML = parts.join(' ');
  drawScene(s, stage);
}

function drawScene(s, stage) {
  const fcVals = (stage.forecast || []).map((p) => p[1]);
  let lo = Math.floor(Math.min(s.low30, ...fcVals) - 0.6);
  let hi = Math.ceil(Math.max(s.high30, ...fcVals) + 0.6);
  while (hi - lo < 6) { hi += 1; if (hi - lo < 6) lo -= 1; }
  const yBottom = 430; const yTop = 120;
  const y = (ft) => yBottom - ((ft - lo) / (hi - lo)) * (yBottom - yTop);
  const waveRow = (amp, period) => {
    let d = `M-200,0`;
    for (let x = -200; x < 1000; x += period) d += `q${period / 4},${-amp} ${period / 2},0t${period / 2},0`;
    return `${d}V600H-200Z`;
  };
  const step = hi - lo > 9 ? 2 : 1;
  let ticks = '';
  for (let ft = lo; ft <= hi; ft += 1) {
    const major = (ft - lo) % step === 0;
    ticks += `<line x1="${major ? 494 : 502}" x2="514" y1="${y(ft)}" y2="${y(ft)}" stroke="#0f2e33" stroke-width="${major ? 2 : 1}" opacity="0.75"/>`;
    if (major) ticks += `<text x="488" y="${y(ft) + 4}" text-anchor="end" class="scene-label">${ft}</text>`;
  }
  const peak = s.outlook?.peak;
  const showPeak = peak && peak.v - s.now > 0.5;
  const marker = (ft, label, dim) => `<g><line x1="300" x2="486" y1="${y(ft)}" y2="${y(ft)}" stroke="#fff" stroke-width="1.5" stroke-dasharray="${dim ? '2 5' : '6 5'}" opacity="${dim ? 0.45 : 0.85}"/><text x="296" y="${y(ft) + 4}" text-anchor="end" class="scene-label${dim ? ' dim' : ''}">${esc(label)}</text></g>`;
  const fish = (yy, dur, delay, scale) => `<g class="swimmer" style="animation-duration:${dur}s;animation-delay:${delay}s;--swim-to:720px"><g transform="translate(0 ${yy}) scale(${scale})"><path d="M26 7c-4-6-11-7-17-3L1 0v14l8-4c6 4 13 3 17-3z" fill="#0b2a33" opacity="0.55"/></g></g>`;

  $('scene').innerHTML = `
  <svg viewBox="0 0 600 480" preserveAspectRatio="xMidYMid slice">
    <defs>
      <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#123a45"/><stop offset="0.55" stop-color="#4f8588"/><stop offset="1" stop-color="#f7b58c"/></linearGradient>
      <linearGradient id="deep" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2f8fb0"/><stop offset="1" stop-color="#0d4257"/></linearGradient>
      <radialGradient id="glow"><stop offset="0" stop-color="#ffe3bd" stop-opacity="0.95"/><stop offset="1" stop-color="#ffe3bd" stop-opacity="0"/></radialGradient>
    </defs>
    <rect width="600" height="480" fill="url(#sky)"/>
    <circle cx="170" cy="150" r="90" fill="url(#glow)"/>
    <circle cx="170" cy="150" r="26" fill="#ffe9cc"/>
    <path d="M0 190 60 150 110 172 180 120 250 168 310 138 380 176 450 128 520 160 600 132V480H0z" fill="#3b716d"/>
    <path d="M0 215 40 196 70 208 120 178 160 204 215 182 270 212 330 186 395 214 450 190 520 216 600 188V480H0z" fill="#22504d"/>
    ${showPeak ? marker(peak.v, `Forecast high ${peak.v.toFixed(1)} ft ${fmt.weekdayShort(peak.t)}`, false) : ''}
    ${Math.abs(s.high30 - s.now) > 0.8 && !(showPeak && Math.abs(peak.v - s.high30) < 0.7) ? marker(s.high30, `Month high ${s.high30.toFixed(1)}`, true) : ''}
    <g class="water" style="transform:translateY(${y(s.low30)}px)">
      <path class="wave-c" d="${waveRow(7, 200)}" fill="#5db1cc" opacity="0.55" transform="translate(0 -6)"/>
      <path class="wave-b" d="${waveRow(6, 100)}" fill="#3d9bbb" opacity="0.8"/>
      <g transform="translate(96 -34)"><g class="boat"><g transform="scale(1.45)">
        <path d="M0 6h92l-10 16H12z" fill="#f4efe6"/><path d="M0 6h92l-2 4H3z" fill="#ff8a5c"/>
        <path d="M56 6V-24" stroke="#f4efe6" stroke-width="1.6"/><path d="M56-24q30 14 52 50" fill="none" stroke="#f4efe6" stroke-width="0.8" opacity="0.8"/>
        <circle cx="42" cy="-3" r="4.5" fill="#0f2e33"/><path d="M34 6q8-11 16 0z" fill="#0f2e33"/>
      </g></g></g>
      <path class="wave-a" d="${waveRow(5, 200)}" fill="url(#deep)" transform="translate(0 5)"/>
      ${fish(52, 26, -4, 1.1)}${fish(96, 34, -18, 1.5)}${fish(140, 22, -11, 0.9)}
    </g>
    <rect x="490" y="${yTop - 22}" width="28" height="${yBottom - yTop + 60}" rx="5" fill="#f4efe6"/>
    ${ticks}
    <text x="504" y="${yTop - 30}" text-anchor="middle" class="scene-label">ft</text>
  </svg>`;
  const water = $('scene').querySelector('.water');
  requestAnimationFrame(() => requestAnimationFrame(() => { water.style.transform = `translateY(${y(s.now)}px)`; }));
}

// ---------------------------------------------------------------------------
// Tiles
// ---------------------------------------------------------------------------
function renderTiles() {
  const live = state.live;
  const tiles = [];
  const now = Date.now();

  const wt = live.tides?.waterTemp;
  if (wt) {
    const weekAgo = wt.points.find((p) => p[0] >= wt.latest.t - 7 * DAY);
    const d = weekAgo ? wt.latest.v - weekAgo[1] : 0;
    tiles.push({
      detail: 'temp', icon: ICON.temp, label: 'Water temperature', value: `${wt.latest.v.toFixed(0)}<small>°F</small>`,
      note: Math.abs(d) < 0.8 ? 'About the same as a week ago' : `${d > 0 ? 'Up' : 'Down'} ${Math.abs(d).toFixed(0)}° from a week ago`,
      spark: sparkline(wt.points.filter((_, i) => i % 6 === 0)),
    });
  }

  const col = live.flows?.gauges?.find((g) => g.key === 'columbia');
  if (col?.turbidity) {
    const c = clarity(col.turbidity.latest.v);
    tiles.push({ detail: 'flow:columbia', icon: ICON.drop, label: 'Water clarity', value: esc(c.word), note: esc(c.detail), spark: sparkline(col.turbidity.points.filter((_, i) => i % 4 === 0)) });
  }
  if (col?.flow) {
    const tr = trend(col.flow.points, { steady: 0.04, relative: true });
    tiles.push({
      detail: 'flow:columbia', icon: ICON.wave, label: 'Columbia flow', value: `${compact(col.flow.latest.v)}<small>cfs</small>`,
      note: tr ? (tr.dir === 'steady' ? 'Steady over the past day' : `${tr.dir === 'rising' ? 'Up' : 'Down'} ${Math.abs(tr.pct).toFixed(0)}% from yesterday`) : '',
      spark: sparkline(col.flow.points.filter((_, i) => i % 4 === 0)),
    });
  }

  const tide = nextTide();
  if (tide) {
    const after = live.tides.events.find((e) => e.t > tide.t);
    tiles.push({
      href: '#weather', icon: ICON.tide, label: `Next ${tide.type === 'H' ? 'high' : 'low'} tide`, value: esc(fmt.time(tide.t)),
      note: `${tide.ft.toFixed(1)} ft ${esc(fmt.dayName(tide.t * 1000))}${after ? `, then ${after.type === 'H' ? 'high' : 'low'} at ${esc(fmt.time(after.t))}` : ''}`,
      more: 'See the tide chart',
    });
  }

  const p = live.weather?.periods?.[0];
  if (p) {
    tiles.push({
      href: '#weather', icon: ICON.cloud, label: esc(p.name), value: `${p.temp}<small>°F</small>`,
      note: `${esc(p.short)}. Wind ${esc(p.windDir || '')} ${esc(p.wind || '')}`,
      more: '7-day forecast',
    });
  }

  const sun = sunTimes(new Date(now), CONFIG.home.lat, CONFIG.home.lon);
  const useTomorrow = now > sun.sunset.getTime();
  const s2 = useTomorrow ? sunTimes(new Date(now + DAY * 1000), CONFIG.home.lat, CONFIG.home.lon) : sun;
  const moon = moonPhase(new Date(now));
  tiles.push({
    detail: 'sun', icon: ICON.sun, label: useTomorrow ? "Tomorrow's sunrise" : 'Sunrise today', value: esc(fmt.time(s2.sunrise)),
    note: `First light ${esc(fmt.time(s2.firstLight))}, sunset ${esc(fmt.time(s2.sunset))}. ${esc(moon.name)}, ${moon.lit}% lit.`,
  });

  $('tiles').innerHTML = tiles.map((t) => `
    <button class="tile" type="button" ${t.detail ? `data-detail="${esc(t.detail)}"` : `data-href="${esc(t.href)}"`}>
      <span class="tile-label">${t.icon}${t.label}</span>
      <span class="tile-value">${t.value}</span>
      <span class="tile-note">${t.note}</span>
      ${t.spark || `<span class="tile-more">${esc(t.more || 'Tap for details')} →</span>`}
    </button>`).join('');
}

// ---------------------------------------------------------------------------
// Hatchery escapement
// ---------------------------------------------------------------------------
const FACILITY_NOTES = {
  'KALAMA FALLS HATCHERY': 'About ten miles up the Kalama. Fish counted here have already run most of the river.',
  'MODROW TRAP': 'Lower Kalama, a few miles above the mouth. An early look at what is entering the river.',
  'FALLERT CR HATCHERY': 'Lower Kalama, on Fallert Creek.',
  'LEWIS RIVER HATCHERY': 'North Fork Lewis, below Merwin Dam.',
  'MERWIN DAM FCF': 'The fish trap at the foot of Merwin Dam, the end of the road for North Fork Lewis fish.',
  'COWLITZ SALMON HATCHERY': 'At the Barrier Dam on the Cowlitz.',
  'NORTH TOUTLE HATCHERY': 'On the Green River, a North Fork Toutle tributary.',
};

function fishLane(week) {
  if (!week || reduceMotion) return '';
  const n = week <= 10 ? 1 : week <= 50 ? 2 : week <= 200 ? 3 : week <= 1000 ? 4 : 5;
  let out = '<span class="lane" aria-hidden="true">';
  for (let i = 0; i < n; i++) {
    const top = 14 + ((i * 37) % 70);
    out += ICON.fish.replace('<svg', `<svg style="top:${top}%;animation-duration:${11 + i * 3.5}s;animation-delay:${-i * 4.3}s;--swim-to:340px;transform:scaleX(-1)"`);
  }
  return `${out}</span>`;
}

function speciesCard(sp, index) {
  const lines = [];
  if (sp.week != null) lines.push(sp.week > 0 ? `<b>${fmt.signed(sp.week)}</b> new adults this week` : 'No new adults this week');
  if (sp.yearAgo != null) {
    const diff = sp.yearAgo ? Math.round(((sp.adults - sp.yearAgo) / sp.yearAgo) * 100) : null;
    lines.push(`Same week last year: <b>${fmt.num(sp.yearAgo)}</b>${diff != null && Math.abs(diff) >= 3 ? ` (${diff > 0 ? 'up' : 'down'} ${Math.abs(diff)}%)` : ''}`);
  }
  if (sp.jacks) lines.push(`Plus ${fmt.num(sp.jacks)} jacks`);
  const pill = sp.active
    ? '<span class="pill live">Arriving now</span>'
    : `<span class="pill">Last fish ${sp.lastEntry ? esc(fmt.monthDay(dateToSec(sp.lastEntry))) : 'n/a'}</span>`;
  const known = sp.hatchery + sp.wild;
  const split = sp.hatchery > 0 && sp.wild > 0
    ? `<span class="split" role="img" aria-label="${fmt.num(sp.hatchery)} hatchery, ${fmt.num(sp.wild)} wild"><i style="flex:${sp.hatchery};background:var(--series-1)"></i><i style="flex:${sp.wild};background:var(--series-2)"></i></span>
       <span class="split-key"><span><i style="background:var(--series-1)"></i>Hatchery ${fmt.num(sp.hatchery)}</span><span><i style="background:var(--series-2)"></i>Wild ${fmt.num(sp.wild)}</span></span>`
    : (known ? `<span class="split-key"><span>${sp.wild ? 'All wild fish' : 'All hatchery fish'}</span></span>` : '');
  const spark = sp.season.length > 2 ? sparkline(sp.season.map((p) => [p[0], p[1]]), { width: 96, height: 40 }) : '';
  return `
    <button class="species ${sp.active ? '' : 'quiet'}" type="button" data-detail="species:${esc(sp.facility)}|${esc(sp.species)}" style="transition-delay:${Math.min(index, 8) * 40}ms">
      ${sp.active ? fishLane(sp.week) : ''}
      <span class="species-name">${esc(speciesName(sp.species))}${pill}</span>
      <span class="species-main"><span class="species-total">${fmt.num(sp.adults)}<small class="under">adults this season</small></span>${spark}</span>
      <span class="species-lines">${lines.join('<br>')}</span>
      ${split}
    </button>`;
}

function renderHatchery() {
  const data = state.esc;
  const body = $('hatchery-body');
  if (!data?.latest) {
    $('hatchery-sub').textContent = 'WDFW hatchery reports are not loaded yet. They are collected by the morning update.';
    body.innerHTML = '';
    return;
  }
  segmented($('river-tabs'), CONFIG.escapement.rivers.map((r) => ({ value: r.key, label: r.name })), state.river, (v) => { state.river = v; renderHatchery(); });
  const view = escapementView(data, state.river);
  const reportDay = fmt.monthDayLong(dateToSec(view.date));
  $('hatchery-sub').innerHTML = `Straight from WDFW's weekly hatchery escapement report dated <b>${esc(reportDay)}</b>, the newest one out (${esc(fmt.daysAgo(view.date))}). Tap any fish for its season chart and the full report line. <a href="${esc(view.url)}" target="_blank" rel="noopener">Open the original PDF</a>`;

  if (!view.facilities.length) {
    body.innerHTML = '<div class="card"><p class="sub">Nothing reported for this river in the newest report.</p></div>';
    return;
  }
  body.innerHTML = view.facilities.map((f) => {
    const active = f.species.filter((s) => s.active);
    const quiet = f.species.filter((s) => !s.active);
    const shown = state.showQuiet ? f.species : (active.length ? active : quiet.slice(0, 3));
    const hiddenCount = f.species.length - shown.length;
    return `
      <div class="facility reveal">
        <div class="facility-head"><h3>${esc(titleCase(f.facility))}</h3><p>${esc(FACILITY_NOTES[f.facility] || '')}</p></div>
        <div class="species-grid">${shown.map(speciesCard).join('')}</div>
        ${hiddenCount > 0 ? `<button class="quiet-toggle" type="button" data-quiet="1">Show ${hiddenCount} finished ${hiddenCount === 1 ? 'run' : 'runs'} from earlier this year</button>` : ''}
      </div>`;
  }).join('') + (state.showQuiet ? '<button class="quiet-toggle" type="button" data-quiet="0">Hide finished runs</button>' : '');
  observeReveals();
}

// ---------------------------------------------------------------------------
// Bonneville
// ---------------------------------------------------------------------------
const DAM_MAIN = ['steelhead', 'chinook', 'coho', 'sockeye', 'shad', 'chum'];

function renderDam() {
  const dam = state.live.dam;
  if (!dam) { $('dam-sub').textContent = 'Dam counts are not available right now.'; return; }
  if (!state.damSpecies) {
    state.damSpecies = DAM_MAIN.map((k) => [k, dam.counts[k].slice(-14).reduce((a, b) => a + b, 0)]).sort((a, b) => b[1] - a[1])[0][0];
  }
  const name = DAM_SPECIES.find((s) => s.key === state.damSpecies).name;
  segmented($('dam-species'), DAM_MAIN.map((k) => ({ value: k, label: DAM_SPECIES.find((s) => s.key === k).name })), state.damSpecies, (v) => { state.damSpecies = v; renderDam(); });
  segmented($('dam-range'), [{ value: 30, label: '30 days' }, { value: 90, label: '90 days' }, { value: 366, label: 'This year' }], state.damRange, (v) => { state.damRange = v; renderDam(); });

  const st = damStats(dam, state.damHistory, state.damSpecies);
  $('dam-sub').innerHTML = `Daily counts of adult fish climbing the ladders at Bonneville, 70 miles upriver from Kalama. It is the best running score of how strong each Columbia run is.`;
  const vsAvg = st.avgYtd ? Math.round(((st.ytd - st.avgYtd) / st.avgYtd) * 100) : null;
  const vsLast = st.lastYearYtd ? Math.round(((st.ytd - st.lastYearYtd) / st.lastYearYtd) * 100) : null;
  $('dam-stats').innerHTML = `
    <div class="stat"><div class="stat-label">${esc(fmt.weekday(dateToSec(st.lastDate)))}, ${esc(fmt.monthDay(dateToSec(st.lastDate)))}</div><div class="stat-value">${fmt.num(st.latest)}</div><div class="stat-note">newest daily count</div></div>
    <div class="stat"><div class="stat-label">Past 7 days</div><div class="stat-value">${fmt.num(st.week)}</div><div class="stat-note">${esc(name.toLowerCase())} over the dam</div></div>
    <div class="stat"><div class="stat-label">${st.year} so far</div><div class="stat-value">${fmt.num(st.ytd)}</div><div class="stat-note">${vsAvg != null ? `${Math.abs(vsAvg)}% ${vsAvg >= 0 ? 'above' : 'below'} the 10-year average` : ''}</div></div>
    <div class="stat"><div class="stat-label">${st.lastYear ? `${st.lastYear} by this date` : 'Last year'}</div><div class="stat-value">${st.lastYearYtd != null ? fmt.num(st.lastYearYtd) : '–'}</div><div class="stat-note">${vsLast != null ? `this year is ${Math.abs(vsLast)}% ${vsLast >= 0 ? 'ahead' : 'behind'}` : ''}</div></div>`;

  const end = st.points.at(-1)[0];
  const start = state.damRange >= 366 ? dateToSec(`${st.year}-01-01`) : end - state.damRange * DAY;
  const xDomain = [start - DAY / 2, (state.damRange >= 366 ? dateToSec(`${st.year}-12-31`) : end) + DAY / 2];
  const series = [];
  if (state.damRange >= 366) series.push({ name: `${st.year} daily count`, points: st.points, color: 'var(--series-1)', style: 'area' });
  else series.push({ name: `${st.year} daily count`, points: st.points, color: 'var(--series-1)', style: 'bars', step: DAY });
  if (st.avgPoints) series.push({ name: `10-year average (${st.avgYears.join('–')})`, points: rolling(st.avgPoints, 5), color: 'var(--series-muted)', style: 'dashed' });
  killCharts('dam');
  state.charts.push({ group: 'dam', chart: timeChart($('dam-chart'), { series, xDomain, zero: true, dateOnly: true, height: 280, label: `${name} counted at Bonneville Dam`, yFormat: (v) => compact(v) }) });
  $('dam-note').innerHTML = `From November through March the ladders are counted from video, so the newest days can lag by a few days. Source: <a href="${esc(dam.sourceUrl)}" target="_blank" rel="noopener">Columbia Basin Research DART</a> (U.S. Army Corps of Engineers counts).`;
}

function killCharts(group) {
  state.charts = state.charts.filter((c) => {
    if (c.group !== group) return true;
    c.chart.destroy();
    return false;
  });
}

// ---------------------------------------------------------------------------
// Flows
// ---------------------------------------------------------------------------
const LEVEL = {
  high: { icon: ICON.up, label: 'High for the date' },
  normal: { icon: ICON.equal, label: 'Normal for the date' },
  low: { icon: ICON.down, label: 'Low for the date' },
};

function renderFlows() {
  const gauges = state.live.flows?.gauges || [];
  $('flows-body').innerHTML = gauges.filter((g) => g.flow).map((g) => {
    const st = flowStatus(g);
    const tr = st.trend;
    const trendText = !tr ? '' : tr.dir === 'steady' ? 'Steady since yesterday.' : `${tr.dir === 'rising' ? 'Rising' : 'Dropping'}, ${Math.abs(tr.pct).toFixed(0)}% ${tr.dir === 'rising' ? 'higher' : 'lower'} than yesterday.`;
    const normalText = st.normal ? ` Typical for today is ${fmt.num(st.normal[2])} cfs.` : '';
    const band = g.normals ? g.normals.map((n) => [dateToSec(n[0]), n[1], n[3]]) : null;
    const isProxy = g.key === 'eflewis';
    return `
      <button class="flow reveal" type="button" data-detail="flow:${esc(g.key)}">
        <span class="flow-name">${esc(g.short)}${st.level ? `<span class="status">${LEVEL[st.level].icon}${LEVEL[st.level].label}</span>` : ''}</span>
        <span class="flow-value">${fmt.num(st.value)}<small>cfs</small></span>
        <span class="flow-note">${esc(trendText)}${esc(normalText)}</span>
        ${sparkline(g.flow.points.filter((_, i) => i % 3 === 0), { width: 260, height: 54, band })}
        <span class="flow-note">${isProxy ? 'Best stand-in for the Kalama River, which has no gauge.' : esc(g.name)}</span>
      </button>`;
  }).join('');
}

// ---------------------------------------------------------------------------
// Lakes
// ---------------------------------------------------------------------------
function fishSize(perPound) {
  if (!perPound) return '';
  const lb = 1 / perPound;
  return lb >= 1 ? `about ${+lb.toFixed(1)} lb each` : `about ${Math.round(lb * 16)} oz each`;
}

function lakeTimeline(plants, now) {
  const w = 260; const h = 44; const span = 365 * DAY; const end = now / 1000; const start = end - span;
  const recent = plants.filter((p) => dateToSec(p.date) >= start);
  const max = Math.max(1, ...recent.map((p) => p.count));
  const dots = recent.map((p) => {
    const x = 6 + ((dateToSec(p.date) - start) / span) * (w - 12);
    const r = 3.5 + Math.sqrt(p.count / max) * 7;
    return `<circle cx="${x.toFixed(1)}" cy="${h / 2}" r="${r.toFixed(1)}" fill="var(--series-1)" opacity="0.55" stroke="var(--surface-1)" stroke-width="1.5"/>`;
  }).join('');
  return `<svg class="timeline" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><line x1="0" x2="${w}" y1="${h / 2}" y2="${h / 2}" stroke="var(--line)" stroke-width="2"/>${dots}</svg>
    <span class="timeline-axis"><span>${esc(fmt.monthDay(start))}</span><span>12 months of stocking</span><span>today</span></span>`;
}

function renderLakes() {
  const plants = state.live.stocking?.plants || [];
  const now = Date.now();
  $('lakes-sub').innerHTML = `Small lakes have no water-level gauges, so this tracks what matters most there: when WDFW last put fish in. Tap a lake for every plant on record.`;
  const lakes = CONFIG.stocking.lakes.map((l) => ({ ...l, plants: plants.filter((p) => p.lake === l.id) }))
    .sort((a, b) => (b.plants[0]?.date || '').localeCompare(a.plants[0]?.date || ''));
  $('lakes-body').innerHTML = lakes.map((l) => {
    const last = l.plants[0];
    const sameDay = last ? l.plants.filter((p) => p.date === last.date) : [];
    const count = sameDay.reduce((a, p) => a + p.count, 0);
    const yearTotal = l.plants.filter((p) => dateToSec(p.date) >= now / 1000 - 365 * DAY).reduce((a, p) => a + p.count, 0);
    return `
      <button class="lake reveal" type="button" data-detail="lake:${esc(l.id)}">
        <span class="lake-name">${esc(l.name)}<span class="lake-where">${esc(l.where)}</span></span>
        ${last ? `
          <span class="lake-big">Stocked ${esc(fmt.daysAgo(last.date))}</span>
          <span class="flow-note">${fmt.num(count)} ${esc(last.species.toLowerCase())}${sameDay.length === 1 && last.perPound ? `, ${esc(fishSize(last.perPound))}` : ''} on ${esc(fmt.monthDay(dateToSec(last.date)))}. ${fmt.num(yearTotal)} fish in the past year.</span>
          ${lakeTimeline(l.plants, now)}` : '<span class="flow-note">No plants on record in the past two years.</span>'}
      </button>`;
  }).join('');
}

// ---------------------------------------------------------------------------
// Weather + tides
// ---------------------------------------------------------------------------
function weatherIcon(text, isDay) {
  const t = (text || '').toLowerCase();
  const cloud = '<path d="M11 27a6 6 0 0 1 0-12 8 8 0 0 1 15.5 2A5 5 0 0 1 26 27z" fill="var(--surface-2)" stroke="var(--ink-2)" stroke-width="1.8" stroke-linejoin="round"/>';
  const sun = isDay
    ? '<circle cx="24" cy="12" r="6" fill="#f2a600"/>'
    : '<path d="M27 6a8 8 0 1 0 5 12 7 7 0 0 1-5-12z" fill="var(--ink-2)"/>';
  let body;
  if (/thunder/.test(t)) body = `${cloud}<path d="M19 27l-3 6h4l-2 5" fill="none" stroke="#f2a600" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`;
  else if (/snow|flurr|sleet|wintry|ice/.test(t)) body = `${cloud}<g fill="var(--series-1)"><circle cx="12" cy="32" r="1.6"/><circle cx="19" cy="34" r="1.6"/><circle cx="26" cy="32" r="1.6"/></g>`;
  else if (/rain|shower|drizzle/.test(t)) body = `${cloud}<g stroke="var(--series-1)" stroke-width="2" stroke-linecap="round"><path d="M12 30l-1.5 4M19 30l-1.5 4M26 30l-1.5 4"/></g>`;
  else if (/fog|haze|mist/.test(t)) body = `${cloud}<g stroke="var(--ink-2)" stroke-width="1.8" stroke-linecap="round"><path d="M8 31h22M11 35h16"/></g>`;
  else if (/partly|mostly sunny|mostly clear/.test(t)) body = `${sun}${cloud}`;
  else if (/cloud|overcast/.test(t)) body = cloud;
  else body = isDay ? '<circle cx="19" cy="19" r="8" fill="#f2a600"/>' : '<path d="M24 8a11 11 0 1 0 7 17 10 10 0 0 1-7-17z" fill="var(--ink-2)"/>';
  return `<svg viewBox="0 0 38 38" aria-hidden="true">${body}</svg>`;
}

function forecastDays() {
  const periods = state.live.weather?.periods || [];
  const days = [];
  for (let i = 0; i < periods.length; i++) {
    const p = periods[i];
    if (p.day) {
      const night = periods[i + 1] && !periods[i + 1].day ? periods[i + 1] : null;
      days.push({ name: p.name, day: p, night });
      if (night) i++;
    } else {
      days.push({ name: p.name, day: null, night: p });
    }
  }
  return days;
}

function renderWeather() {
  const w = state.live.weather;
  const tides = state.live.tides;
  $('weather-sub').textContent = w ? `National Weather Service forecast for Kalama, issued ${fmt.time(new Date(w.updated))} ${fmt.dayName(new Date(w.updated))}.` : 'Forecast is not available right now.';
  $('alerts').innerHTML = (w?.alerts || []).map((a) => `
    <div class="alert"><span class="alert-icon">!</span><span><b>${esc(a.event)}</b> ${esc(a.headline || '')}</span></div>`).join('');
  $('forecast').innerHTML = forecastDays().map((d, i) => {
    const main = d.day || d.night;
    const rain = Math.max(d.day?.rain ?? 0, d.night?.rain ?? 0);
    return `
      <button class="day" type="button" data-detail="day:${i}">
        <span class="day-name">${esc(d.name.replace(' Night', ' night'))}</span>
        ${weatherIcon(main.short, Boolean(d.day))}
        <span class="day-temp">${d.day ? `${d.day.temp}°` : ''}${d.night ? `<small>${d.day ? ' / ' : ''}${d.night.temp}°</small>` : ''}</span>
        <span class="day-rain"><span class="rain-bar"><i style="width:${rain}%"></i></span>${rain}% rain</span>
        <span class="day-wind">${esc(main.windDir || '')} ${esc((main.wind || '').replace(' to ', '–'))}</span>
      </button>`;
  }).join('');

  killCharts('tide');
  if (tides?.events?.length) {
    const now = Date.now() / 1000;
    const curve = tideCurve(tides.events);
    const xDomain = [now - 6 * 3600, Math.min(now + 3 * DAY, tides.events.at(-1).t)];
    $('tide-sub').innerHTML = `NOAA predictions for the ${esc(tides.name)}. Predictions are the moon's pull only; river runoff shifts the real level, which the chart at the top of the page shows.`;
    state.charts.push({ group: 'tide', chart: timeChart($('tide-chart'), {
      series: [{ name: 'Predicted tide', points: curve, color: 'var(--series-1)', style: 'area', unit: 'ft', format: (v) => v.toFixed(1) }],
      xDomain, now, height: 200, label: 'Predicted tides at Kalama', yFormat: (v) => `${v}`,
    }) });
    $('tide-list').innerHTML = tides.events.filter((e) => e.t > now).slice(0, 6).map((e) => `
      <div class="tide-item"><b>${e.type === 'H' ? 'High' : 'Low'} ${esc(fmt.time(e.t))}</b>${esc(fmt.dayName(e.t * 1000))}, ${e.ft.toFixed(1)} ft</div>`).join('');
  }
}

// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------
function renderSources() {
  const status = state.live.status || {};
  const rows = [
    { key: 'escapement', label: 'Hatchery escapement reports', org: 'Washington Dept. of Fish & Wildlife, weekly PDF', url: CONFIG.escapement.indexUrl,
      extra: state.esc?.latest ? `Newest report: ${fmt.monthDay(dateToSec(state.esc.latest.date))} (${state.esc.reports.length} weeks on file)` : null },
    ...LIVE_SOURCES.map((s) => ({ key: s.key, label: s.label, org: s.org, url: state.live[s.key]?.sourceUrl })),
  ];
  $('sources-body').innerHTML = rows.map((r) => {
    const st = status[r.key] || { ok: false, error: 'Not collected yet' };
    const when = st.fetchedAt ? `${fmt.dayName(new Date(st.fetchedAt))} ${fmt.time(new Date(st.fetchedAt))}` : 'never';
    return `
      <div class="source">
        <span class="dot ${st.ok ? 'ok' : 'bad'}">${st.ok ? ICON.check : ICON.x}</span>
        <span class="source-name"><b>${esc(r.label)}</b><span>${esc(r.org)}${r.url ? ` · <a href="${esc(r.url)}" target="_blank" rel="noopener">open source</a>` : ''}${r.extra ? ` · ${esc(r.extra)}` : ''}</span></span>
        <span class="source-when">${st.ok ? `Updated ${esc(when)}` : `Could not update (${esc(st.error || 'unknown error')}).<br>Showing data from ${esc(when)}`}</span>
      </div>`;
  }).join('');
}

// ---------------------------------------------------------------------------
// Detail dialog
// ---------------------------------------------------------------------------
function table(headers, rows) {
  return `<div class="table-wrap"><table><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${
    rows.map((r) => `<tr>${r.map((c) => (c && c.wrap ? `<td class="wrap">${esc(c.wrap)}</td>` : `<td>${esc(c)}</td>`)).join('')}</tr>`).join('')}</tbody></table></div>`;
}

function dailySummary(points, digits = 1) {
  const days = new Map();
  for (const [t, v] of points) {
    const key = fmt.ymd(t);
    const d = days.get(key) || { t, lo: v, hi: v, sum: 0, n: 0 };
    d.lo = Math.min(d.lo, v); d.hi = Math.max(d.hi, v); d.sum += v; d.n++;
    days.set(key, d);
  }
  return [...days.values()].reverse().map((d) => [`${fmt.weekdayShort(d.t)} ${fmt.monthDay(d.t)}`, (d.sum / d.n).toFixed(digits), d.lo.toFixed(digits), d.hi.toFixed(digits)]);
}

function addChart(target, opts) {
  state.charts.push({ group: 'detail', chart: timeChart(target, opts) });
}

const DETAILS = {
  stage(body) {
    const stage = state.live.stage; const s = stageSummary(stage);
    let range = 7;
    body.innerHTML = `
      <div class="stat-row">
        <div class="stat"><div class="stat-label">Right now</div><div class="stat-value">${s.now.toFixed(2)} ft</div><div class="stat-note">${esc(fmt.full(s.at))}</div></div>
        <div class="stat"><div class="stat-label">Since yesterday</div><div class="stat-value">${s.trend ? fmt.signed(s.trend.delta, 1) : '–'} ft</div><div class="stat-note">change in the 24-hour average</div></div>
        <div class="stat"><div class="stat-label">Past 30 days</div><div class="stat-value">${s.low30.toFixed(1)}–${s.high30.toFixed(1)} ft</div><div class="stat-note">lowest to highest</div></div>
        ${s.outlook ? `<div class="stat"><div class="stat-label">Forecast high</div><div class="stat-value">${s.outlook.peak.v.toFixed(1)} ft</div><div class="stat-note">${esc(fmt.full(s.outlook.peak.t))}</div></div>` : ''}
      </div>
      <div class="detail-tools"><div class="seg" id="stage-range"></div><a class="source-link" href="${esc(stage.sourceUrl)}" target="_blank" rel="noopener">NOAA gauge page</a></div>
      <div id="stage-chart"></div>
      <div class="explain">
        <p><b>What this is.</b> The height of the Columbia on NOAA's gauge at Kalama. The wiggles twice a day are the tide, which reaches all the way up to Bonneville. The bigger swells come from rain, snowmelt and how much water the dams upstream release.</p>
        <p><b>The dashed line</b> is NOAA's official river forecast for the next week. It is updated several times a day and gets less certain the further out it goes.</p>
        <p><b>Why it matters.</b> A fast rise usually brings colored water and floating debris. A slow drop after a rise is when the river clears and fish settle back into their usual lanes.</p>
      </div>
      <h3>Day by day</h3>
      ${table(['Day', 'Average (ft)', 'Low', 'High'], dailySummary(stage.observed))}`;
    const draw = () => {
      const now = s.at;
      segmented($('stage-range'), [{ value: 3, label: '3 days' }, { value: 7, label: '7 days' }, { value: 30, label: '30 days' }], range, (v) => { range = v; killCharts('detail'); draw(); });
      addChart($('stage-chart'), {
        series: [
          { name: 'Measured', points: stage.observed, color: 'var(--series-1)', style: 'area', unit: 'ft', format: (v) => v.toFixed(2) },
          { name: 'NOAA forecast', points: [[stage.latest.t, stage.latest.v], ...stage.forecast], color: 'var(--series-1)', style: 'dashed', unit: 'ft', format: (v) => v.toFixed(2) },
        ],
        xDomain: [now - range * DAY, now + Math.min(range, 7) * DAY], now, height: 300, label: 'Columbia River level at Kalama', yFormat: (v) => `${v}`,
      });
    };
    draw();
    return { eyebrow: 'Water level', title: 'Columbia River at Kalama' };
  },

  temp(body) {
    const wt = state.live.tides.waterTemp;
    body.innerHTML = `
      <div id="temp-chart"></div>
      <div class="explain">
        <p><b>What this is.</b> Water temperature measured by NOAA at ${esc(wt.name)}, the nearest sensor on the Columbia, a few miles downstream of Kalama.</p>
        <p><b>Why it matters.</b> Salmon and steelhead get sluggish in very cold water and stressed in warm water. In winter, even a degree or two of warming after a cold snap can turn fish on.</p>
      </div>
      <h3>Day by day</h3>
      ${table(['Day', 'Average (°F)', 'Low', 'High'], dailySummary(wt.points))}`;
    addChart($('temp-chart'), { series: [{ name: 'Water temperature', points: wt.points, color: 'var(--series-1)', style: 'line', unit: '°F', format: (v) => v.toFixed(1) }], height: 280, label: 'Columbia water temperature', yFormat: (v) => `${v}°` });
    return { eyebrow: 'Columbia River', title: `Water temperature: ${wt.latest.v.toFixed(1)}°F` };
  },

  flow(body, key) {
    const g = state.live.flows.gauges.find((x) => x.key === key);
    const st = flowStatus(g);
    const band = g.normals ? { name: 'Normal range for the date', points: g.normals.map((n) => [dateToSec(n[0]), n[1], n[3]]) } : null;
    const c = g.turbidity ? clarity(g.turbidity.latest.v) : null;
    body.innerHTML = `
      <div class="stat-row">
        <div class="stat"><div class="stat-label">Flow now</div><div class="stat-value">${fmt.num(st.value)} cfs</div><div class="stat-note">${esc(fmt.full(st.at))}</div></div>
        ${st.normal ? `<div class="stat"><div class="stat-label">Typical for today</div><div class="stat-value">${fmt.num(st.normal[2])} cfs</div><div class="stat-note">usual range ${fmt.num(st.normal[1])}–${fmt.num(st.normal[3])}</div></div>` : ''}
        ${g.height ? `<div class="stat"><div class="stat-label">Gauge height</div><div class="stat-value">${g.height.latest.v.toFixed(2)} ft</div><div class="stat-note">on the USGS staff gauge</div></div>` : ''}
        ${c ? `<div class="stat"><div class="stat-label">Clarity</div><div class="stat-value">${esc(c.word)}</div><div class="stat-note">turbidity ${g.turbidity.latest.v.toFixed(1)} FNU</div></div>` : ''}
      </div>
      <div class="detail-tools"><span class="sub">${esc(g.note)}</span><a class="source-link" href="${esc(g.sourceUrl)}" target="_blank" rel="noopener">USGS gauge page</a></div>
      <h3>Flow, past 30 days</h3><div id="flow-chart"></div>
      ${g.turbidity ? '<h3>Turbidity (cloudiness), past 30 days</h3><div id="turb-chart"></div>' : ''}
      ${g.height ? '<h3>Gauge height, past 30 days</h3><div id="height-chart"></div>' : ''}
      <div class="explain"><dl>
        <dt>cfs</dt><dd>Cubic feet per second: how much water passes the gauge each second. One cubic foot is about a basketball's worth.</dd>
        ${band ? '<dt>Normal range for the date</dt><dd>The shaded band. On this calendar day over the gauge\'s history, the river ran inside this band half of the time (25th to 75th percentile).</dd>' : ''}
        ${g.flowIsTideFiltered ? '<dt>Tide-filtered flow</dt><dd>This close to the ocean the tide pushes the river back and forth, so USGS averages the tide out. That number runs about a day behind.</dd>' : ''}
        ${g.turbidity ? '<dt>Turbidity (FNU)</dt><dd>How cloudy the water is. Under 5 is clear, 5 to 15 has some color, above 40 is muddy.</dd>' : ''}
      </dl></div>
      <h3>Day by day</h3>
      ${table(['Day', 'Average (cfs)', 'Low', 'High'], dailySummary(g.flow.points, 0).map((r) => [r[0], ...r.slice(1).map((v) => fmt.num(Number(v)))]))}`;
    addChart($('flow-chart'), { series: [{ name: 'Flow', points: g.flow.points, color: 'var(--series-1)', style: 'line', unit: 'cfs', format: (v) => fmt.num(v) }], band, height: 280, label: `${g.name} flow` });
    if (g.turbidity) addChart($('turb-chart'), { series: [{ name: 'Turbidity', points: g.turbidity.points, color: 'var(--series-1)', style: 'line', unit: 'FNU', format: (v) => v.toFixed(1) }], zero: true, height: 200, label: 'Turbidity' });
    if (g.height) addChart($('height-chart'), { series: [{ name: 'Gauge height', points: g.height.points, color: 'var(--series-1)', style: 'line', unit: 'ft', format: (v) => v.toFixed(2) }], height: 200, label: 'Gauge height', yFormat: (v) => `${v}` });
    return { eyebrow: 'River flow', title: g.name };
  },

  species(body, arg) {
    const [facility, species] = arg.split('|');
    const river = CONFIG.escapement.rivers.find((r) => r.facilities.includes(facility));
    const view = escapementView(state.esc, river.key);
    const sp = view.facilities.find((f) => f.facility === facility)?.species.find((x) => x.species === species);
    const weekly = sp.season.map((p, i) => [p[0], i ? Math.max(0, p[1] - sp.season[i - 1][1]) : p[1]]);
    const diff = sp.yearAgo ? Math.round(((sp.adults - sp.yearAgo) / sp.yearAgo) * 100) : null;
    const col = (r, k) => fmt.num(r[k] ?? 0);
    body.innerHTML = `
      <div class="stat-row">
        <div class="stat"><div class="stat-label">Adults this season</div><div class="stat-value">${fmt.num(sp.adults)}</div><div class="stat-note">through ${esc(fmt.monthDay(dateToSec(view.date)))}</div></div>
        <div class="stat"><div class="stat-label">New this week</div><div class="stat-value">${sp.week != null ? fmt.num(sp.week) : '–'}</div><div class="stat-note">${sp.lastEntry ? `last fish logged ${esc(fmt.monthDay(dateToSec(sp.lastEntry)))}` : ''}</div></div>
        <div class="stat"><div class="stat-label">Same week last year</div><div class="stat-value">${sp.yearAgo != null ? fmt.num(sp.yearAgo) : '–'}</div><div class="stat-note">${diff != null ? `this year is ${Math.abs(diff)}% ${diff >= 0 ? 'ahead' : 'behind'}` : 'no report on file'}</div></div>
        <div class="stat"><div class="stat-label">Jacks</div><div class="stat-value">${fmt.num(sp.jacks)}</div><div class="stat-note">${sp.onHand ? `${fmt.num(sp.onHand)} adults in the holding ponds` : 'young early returners'}</div></div>
      </div>
      <h3>Running total of adults</h3><div id="sp-total"></div>
      <h3>New adults each week</h3><div id="sp-week"></div>
      <h3>This week's report, line by line</h3>
      ${table(['Stock', 'Origin', 'Adults', 'Jacks', 'On hand', 'Spawned', 'Released', 'Shipped', 'Surplus', 'Died', 'Eggs taken', 'Last entry', 'Comments'],
        sp.records.map((r) => [r.stock || '–', titleCase(r.origin), col(r, 'adultTotal'), col(r, 'jackTotal'), fmt.num((r.adultsOnHand || 0) + (r.jacksOnHand || 0)),
          fmt.num((r.lethalSpawned || 0) + (r.liveSpawned || 0)), col(r, 'released'), col(r, 'liveShipped'), col(r, 'surplus'), col(r, 'mortality'), col(r, 'eggtake'),
          r.lastEntry ? fmt.monthDay(dateToSec(r.lastEntry)) : '–', { wrap: r.comments || '' }]))}
      <div class="detail-tools"><a class="source-link" href="${esc(view.url)}" target="_blank" rel="noopener">Open WDFW's PDF for ${esc(fmt.monthDay(dateToSec(view.date)))}</a><a class="source-link" href="${esc(state.esc.indexUrl)}" target="_blank" rel="noopener">All weekly reports</a></div>
      <div class="explain"><dl>
        <dt>Escapement</dt><dd>Fish that "escaped" the ocean and the fisheries and made it back to the hatchery or trap. The total only goes up during a season, so a steep line means fish are pouring in.</dd>
        <dt>Jacks</dt><dd>Young males that come back a year early. A big jack count often hints at a good adult run next year.</dd>
        <dt>Released / shipped / surplus</dt><dd>Released fish were put back in the river (usually wild fish passed upstream). Shipped fish were trucked to another hatchery. Surplus fish were more than the hatchery needed for eggs.</dd>
        <dt>Hatchery vs. wild</dt><dd>Hatchery fish have a clipped adipose fin. Wild fish are counted and generally sent on upstream.</dd>
        <dt>Heads up</dt><dd>WDFW marks every number in these reports as a preliminary estimate. Fish trucked from one facility to another can show up in both places.</dd>
      </dl></div>`;
    const series = [{ name: 'This season', points: sp.season.map((p) => [p[0], p[1]]), color: 'var(--series-1)', style: 'area', format: (v) => fmt.num(v) }];
    if (sp.lastSeason.length > 1) series.push({ name: 'A year earlier', points: sp.lastSeason.map((p) => [p[0], p[1]]), color: 'var(--series-muted)', style: 'dashed', format: (v) => fmt.num(v) });
    const xs = series.flatMap((s) => s.points.map((p) => p[0]));
    const xDomain = [Math.min(...xs) - 3 * DAY, Math.max(...xs) + 3 * DAY];
    addChart($('sp-total'), { series, xDomain, zero: true, dateOnly: true, height: 280, now: dateToSec(view.date) < xDomain[1] - 8 * DAY ? dateToSec(view.date) : null, label: `${species} adults at ${facility}` });
    addChart($('sp-week'), { series: [{ name: 'New adults', points: weekly, color: 'var(--series-1)', style: 'bars', step: 7 * DAY, format: (v) => fmt.num(v) }], xDomain, zero: true, dateOnly: true, height: 200, label: 'New adults each week' });
    return { eyebrow: titleCase(facility), title: speciesName(species) };
  },

  lake(body, id) {
    const lake = CONFIG.stocking.lakes.find((l) => l.id === id);
    const plants = state.live.stocking.plants.filter((p) => p.lake === id);
    const byDate = new Map();
    for (const p of plants) byDate.set(p.date, (byDate.get(p.date) || 0) + p.count);
    const points = [...byDate.entries()].map(([d, c]) => [dateToSec(d), c]).sort((a, b) => a[0] - b[0]);
    body.innerHTML = `
      ${points.length ? '<h3>Fish stocked, by date</h3><div id="lake-chart"></div>' : ''}
      <h3>Every plant on record</h3>
      ${plants.length ? table(['Date', 'Fish', 'Species', 'Size', 'Per pound', 'From'],
        plants.map((p) => [fmt.monthDay(dateToSec(p.date)) + ', ' + p.date.slice(0, 4), fmt.num(p.count), p.species, p.stage || '–', p.perPound ?? '–', p.hatchery || '–'])) : '<p class="sub">Nothing on record since ' + (new Date().getFullYear() - CONFIG.stocking.since) + '.</p>'}
      <div class="detail-tools"><a class="source-link" href="${esc(state.live.stocking.sourceUrl)}" target="_blank" rel="noopener">WDFW trout plant reports</a></div>
      <div class="explain">
        <p><b>Reading this.</b> "Per pound" is how many fish make a pound: 2.5 per pound means typical pan-size catchables, while anything under 1 means jumbos or broodstock weighing over a pound apiece.</p>
        <p>Fishing is usually best in the first week or two after a plant. WDFW posts plants a few days after the truck visits.</p>
      </div>`;
    if (points.length) {
      const now = Date.now() / 1000;
      addChart($('lake-chart'), { series: [{ name: 'Fish stocked', points, color: 'var(--series-1)', style: 'bars', step: 7 * DAY, format: (v) => fmt.num(v) }], xDomain: [Math.min(points[0][0], now - 365 * DAY) - 7 * DAY, now + 7 * DAY], zero: true, dateOnly: true, height: 220, label: `Trout stocked in ${lake.name}` });
    }
    return { eyebrow: `Trout stocking · ${lake.where}`, title: lake.name };
  },

  day(body, index) {
    const d = forecastDays()[Number(index)];
    body.innerHTML = [d.day, d.night].filter(Boolean).map((p) => `
      <div class="explain"><p><b>${esc(p.name)}: ${p.temp}°F, ${esc(p.short)}</b></p><p>${esc(p.detail)}</p></div>`).join('')
      + `<div class="detail-tools"><a class="source-link" href="${esc(state.live.weather.sourceUrl)}" target="_blank" rel="noopener">Full National Weather Service forecast</a></div>`;
    return { eyebrow: 'Forecast for Kalama', title: d.name };
  },

  sun(body) {
    const rows = [];
    for (let i = 0; i < 7; i++) {
      const date = new Date(Date.now() + i * DAY * 1000);
      const s = sunTimes(date, CONFIG.home.lat, CONFIG.home.lon);
      const m = moonPhase(date);
      const mins = Math.round((s.sunset - s.sunrise) / 60000);
      rows.push([i === 0 ? 'Today' : `${fmt.weekdayShort(date)} ${fmt.monthDay(date)}`, fmt.time(s.firstLight), fmt.time(s.sunrise), fmt.time(s.sunset), fmt.time(s.lastLight), `${Math.floor(mins / 60)}h ${mins % 60}m`, `${m.name} (${m.lit}%)`]);
    }
    body.innerHTML = `${table(['Day', 'First light', 'Sunrise', 'Sunset', 'Last light', 'Daylight', 'Moon'], rows)}
      <div class="explain"><p><b>First and last light</b> are civil twilight: bright enough to tie a knot without a headlamp. Times are calculated for Kalama and are good to within a couple of minutes; hills to the east delay the sun actually hitting the water.</p></div>`;
    return { eyebrow: 'Kalama, WA', title: 'Sun & moon this week' };
  },
};

function openDetail(spec) {
  const [kind, ...rest] = spec.split(':');
  const fn = DETAILS[kind];
  if (!fn) return;
  const dialog = $('detail');
  const body = $('detail-body');
  killCharts('detail');
  body.innerHTML = '';
  if (!dialog.open) dialog.showModal();
  let head;
  try {
    head = fn(body, rest.join(':'));
  } catch (err) {
    console.error(err);
    body.innerHTML = '<p class="sub">This detail view is not available right now.</p>';
    head = { eyebrow: '', title: 'Not available' };
  }
  $('detail-eyebrow').textContent = head.eyebrow;
  $('detail-title').textContent = head.title;
  body.scrollTop = 0;
}

// ---------------------------------------------------------------------------
// Refresh
// ---------------------------------------------------------------------------
async function refresh() {
  const btn = $('refresh-btn');
  if (btn.disabled) return;
  btn.disabled = true; btn.classList.add('spinning');
  const label = $('updated');
  try {
    let usedServer = false;
    if (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
      try {
        // Run with `npm start`: the local server re-runs the whole scraper, PDFs included.
        label.textContent = 'Collecting everything…';
        const res = await fetch('api/refresh', { method: 'POST' });
        if (res.ok && (res.headers.get('content-type') || '').includes('json')) {
          await res.json();
          await loadData();
          usedServer = true;
        }
      } catch { /* no local server: fall through */ }
    }
    if (usedServer) {
      toast('Everything is refreshed, including the WDFW reports.');
    } else {
      // Hosted as plain files (GitHub Pages): ask the agencies directly from the browser.
      const previous = state.live;
      const live = await fetchLive(CONFIG, { previous, onProgress: (p) => { label.textContent = `Checking sources… ${p.done} of ${p.total}`; } });
      for (const key of ['escapement', 'damHistory']) if (previous.status?.[key]) live.status[key] = previous.status[key];
      state.live = live;
      const failed = LIVE_SOURCES.filter((s) => !live.status[s.key].ok).length;
      toast(failed ? `Refreshed, but ${failed} source${failed > 1 ? 's' : ''} did not answer. See the list at the bottom.` : 'Live readings refreshed. WDFW hatchery reports update each morning.');
    }
    renderAll();
  } catch (err) {
    console.error(err);
    toast('Could not refresh right now. Showing the last saved numbers.');
    renderHeader();
  } finally {
    btn.disabled = false; btn.classList.remove('spinning');
  }
}

// ---------------------------------------------------------------------------
// Fade sections in as they scroll into view. Anything already scrolled past is
// shown too, so jumping down the page with a nav link never leaves a blank card.
let revealQueued = false;
function observeReveals() {
  if (revealQueued) return;
  revealQueued = true;
  requestAnimationFrame(() => {
    revealQueued = false;
    const limit = innerHeight - 30;
    document.querySelectorAll('.reveal:not(.in)').forEach((n) => {
      if (n.getBoundingClientRect().top < limit) n.classList.add('in');
    });
  });
}
addEventListener('scroll', observeReveals, { passive: true });
addEventListener('resize', observeReveals);

function renderAll() {
  const steps = [renderHeader, renderHero, renderTiles, renderHatchery, renderDam, renderFlows, renderLakes, renderWeather, renderSources];
  for (const step of steps) {
    try { step(); } catch (err) { console.error(`${step.name} failed`, err); }
  }
  observeReveals();
}

document.addEventListener('click', (e) => {
  const detail = e.target.closest('[data-detail]');
  if (detail) { openDetail(detail.dataset.detail); return; }
  const jump = e.target.closest('[data-href]');
  if (jump) { document.querySelector(jump.dataset.href)?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth' }); return; }
  const quiet = e.target.closest('[data-quiet]');
  if (quiet) { state.showQuiet = quiet.dataset.quiet === '1'; renderHatchery(); }
});
$('detail-close').addEventListener('click', () => $('detail').close());
$('detail').addEventListener('click', (e) => { if (e.target === $('detail')) $('detail').close(); });
$('detail').addEventListener('close', () => killCharts('detail'));
$('refresh-btn').addEventListener('click', refresh);

loadData().then(renderAll).catch((err) => {
  console.error(err);
  $('updated').textContent = 'No data yet';
  const notice = $('notice');
  notice.hidden = false;
  notice.textContent = 'No saved data was found. Run the scraper once (npm run scrape), or press Refresh to pull live readings.';
  state.live = { generatedAt: new Date().toISOString(), status: {} };
});
