// Small dependency-free SVG charts: a time chart (lines, areas, bars, a shaded
// "normal" band, reference lines, hover crosshair + tooltip) and a sparkline.

const NS = 'http://www.w3.org/2000/svg';
const TZ = 'America/Los_Angeles';

function el(tag, attrs = {}, parent) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) node.setAttribute(k, v);
  if (parent) parent.appendChild(node);
  return node;
}

export function compact(v, digits = 1) {
  const a = Math.abs(v);
  if (a >= 1e6) return `${+(v / 1e6).toFixed(digits)}M`;
  if (a >= 1e4) return `${+(v / 1e3).toFixed(a >= 1e5 ? 0 : digits)}K`;
  if (a >= 100 || Number.isInteger(v)) return Math.round(v).toLocaleString('en-US');
  return String(+v.toFixed(digits));
}

function niceTicks(min, max, target = 5) {
  if (min === max) { max = min + 1; }
  const span = max - min;
  const raw = span / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= target + 1) || 10 * mag;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(+v.toFixed(10));
  return { lo, hi, ticks };
}

const fmtParts = (opts) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, ...opts });
const F = {
  hour: fmtParts({ hour: 'numeric' }),
  day: fmtParts({ month: 'short', day: 'numeric' }),
  weekday: fmtParts({ weekday: 'short' }),
  month: fmtParts({ month: 'short' }),
  full: fmtParts({ weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
  date: fmtParts({ weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }),
  ymdh: fmtParts({ year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', hour12: false }),
};

// Pacific-time calendar boundaries between t0 and t1 (seconds), stepping by days.
function dayBoundaries(t0, t1) {
  const out = [];
  let t = Math.floor(t0 / 3600) * 3600;
  for (; t <= t1; t += 3600) {
    const parts = Object.fromEntries(F.ymdh.formatToParts(new Date(t * 1000)).map((p) => [p.type, p.value]));
    if (Number(parts.hour) % 24 === 0 && t >= t0) out.push({ t, day: Number(parts.day), month: Number(parts.month) });
  }
  return out;
}

function timeTicks(t0, t1, width) {
  const spanDays = (t1 - t0) / 86400;
  const maxLabels = Math.max(2, Math.floor(width / 64));
  const days = dayBoundaries(t0, t1);
  if (spanDays > 120) {
    const months = days.filter((d) => d.day === 1);
    const skip = Math.ceil(months.length / maxLabels);
    return months.filter((_, i) => i % skip === 0).map((d) => ({ t: d.t, label: F.month.format(new Date(d.t * 1000)) }));
  }
  if (spanDays <= 4) {
    return days.map((d) => ({ t: d.t, label: F.weekday.format(new Date(d.t * 1000)) + ' ' + d.day }));
  }
  const skip = Math.ceil(days.length / maxLabels);
  return days.filter((_, i) => (days.length - 1 - i) % skip === 0).map((d) => ({ t: d.t, label: F.day.format(new Date(d.t * 1000)) }));
}

function linePath(points, sx, sy, gapSeconds) {
  let d = '';
  let prev = null;
  for (const [t, v] of points) {
    if (v == null) { prev = null; continue; }
    const broken = prev == null || (gapSeconds && t - prev > gapSeconds);
    d += `${broken ? 'M' : 'L'}${sx(t).toFixed(1)},${sy(v).toFixed(1)}`;
    prev = t;
  }
  return d;
}

function nearest(points, t) {
  if (!points.length) return null;
  let lo = 0; let hi = points.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid][0] < t) lo = mid; else hi = mid;
  }
  return Math.abs(points[lo][0] - t) <= Math.abs(points[hi][0] - t) ? points[lo] : points[hi];
}

/**
 * timeChart(container, {
 *   series: [{ name, points: [[tSeconds, value]], color, style: 'line'|'area'|'dashed'|'bars', unit }],
 *   band:   { name, points: [[tSeconds, low, high]] },
 *   refLines: [{ value, label }],
 *   now: tSeconds,              // draws a "now" divider
 *   zero: true,                 // force the y axis to start at zero
 *   height, yFormat, dateOnly   // dateOnly: tooltips show the date without a time
 * })
 * Returns { destroy }.
 */
export function timeChart(container, opts) {
  container.classList.add('chart');
  container.innerHTML = '';
  const legendNeeded = opts.series.length + (opts.band ? 1 : 0) > 1;
  if (legendNeeded) {
    const legend = document.createElement('div');
    legend.className = 'chart-legend';
    for (const s of opts.series) {
      const item = document.createElement('span');
      item.className = 'legend-item';
      item.innerHTML = `<i class="key key-${s.style === 'dashed' ? 'dashed' : s.style === 'bars' ? 'bar' : 'line'}" style="--c:${s.color}"></i>`;
      item.append(s.name);
      legend.append(item);
    }
    if (opts.band) {
      const item = document.createElement('span');
      item.className = 'legend-item';
      item.innerHTML = '<i class="key key-band"></i>';
      item.append(opts.band.name);
      legend.append(item);
    }
    container.append(legend);
  }
  const plot = document.createElement('div');
  plot.className = 'chart-plot';
  container.append(plot);
  const tip = document.createElement('div');
  tip.className = 'chart-tip';
  tip.hidden = true;
  plot.append(tip);

  const height = opts.height || 260;
  const yFormat = opts.yFormat || ((v) => compact(v));
  let svg = null;

  function draw() {
    const width = Math.max(260, plot.clientWidth);
    svg?.remove();
    svg = el('svg', { width, height, viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': opts.label || 'Chart' });
    plot.prepend(svg);

    const all = opts.series.flatMap((s) => s.points.filter((p) => p[1] != null));
    const bandPts = opts.band?.points || [];
    if (!all.length) {
      const t = el('text', { x: width / 2, y: height / 2, 'text-anchor': 'middle', class: 'axis-text' }, svg);
      t.textContent = 'No data for this period';
      return;
    }
    const t0 = opts.xDomain?.[0] ?? Math.min(...all.map((p) => p[0]));
    const t1 = opts.xDomain?.[1] ?? Math.max(...all.map((p) => p[0]));
    const inX = (p) => p[0] >= t0 && p[0] <= t1;
    const ys = all.filter(inX).map((p) => p[1])
      .concat(bandPts.filter(inX).flatMap((p) => [p[1], p[2]]))
      .concat((opts.refLines || []).map((r) => r.value));
    let yMin = Math.min(...ys); let yMax = Math.max(...ys);
    const hasBars = opts.series.some((s) => s.style === 'bars');
    if (opts.zero || hasBars) yMin = Math.min(0, yMin);
    else { const padY = (yMax - yMin) * 0.08 || 1; yMin -= padY; yMax += padY; }
    const { lo, hi, ticks } = niceTicks(yMin, yMax, height < 200 ? 3 : 5);

    const m = { top: 10, right: 14, bottom: 26, left: 8 };
    const labels = ticks.map((v) => yFormat(v));
    m.left += Math.max(...labels.map((l) => l.length)) * 6.6 + 6;
    const pw = width - m.left - m.right;
    const ph = height - m.top - m.bottom;
    const sx = (t) => m.left + ((t - t0) / (t1 - t0 || 1)) * pw;
    const sy = (v) => m.top + (1 - (v - lo) / (hi - lo || 1)) * ph;

    // grid + y labels
    ticks.forEach((v, i) => {
      el('line', { x1: m.left, x2: width - m.right, y1: sy(v), y2: sy(v), class: v === 0 ? 'axis-line' : 'grid-line' }, svg);
      const t = el('text', { x: m.left - 6, y: sy(v) + 4, 'text-anchor': 'end', class: 'axis-text' }, svg);
      t.textContent = labels[i];
    });
    // x labels
    for (const tick of timeTicks(t0, t1, pw)) {
      const x = sx(tick.t);
      if (x < m.left + 14 || x > width - m.right - 14) continue;
      el('line', { x1: x, x2: x, y1: m.top + ph, y2: m.top + ph + 4, class: 'axis-line' }, svg);
      const t = el('text', { x, y: height - 6, 'text-anchor': 'middle', class: 'axis-text' }, svg);
      t.textContent = tick.label;
    }

    const clipId = `clip-${Math.random().toString(36).slice(2)}`;
    const clip = el('clipPath', { id: clipId }, el('defs', {}, svg));
    el('rect', { x: m.left, y: m.top - 4, width: pw, height: ph + 8 }, clip);
    const g = el('g', { 'clip-path': `url(#${clipId})` }, svg);

    // "normal range" band
    if (bandPts.length > 1) {
      const top = bandPts.map((p, i) => `${i ? 'L' : 'M'}${sx(p[0]).toFixed(1)},${sy(p[2]).toFixed(1)}`).join('');
      const bottom = [...bandPts].reverse().map((p) => `L${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join('');
      el('path', { d: `${top}${bottom}Z`, class: 'band' }, g);
    }

    for (const s of opts.series) {
      const pts = s.points.filter(inX);
      if (!pts.length) continue;
      const gap = s.gap ?? null;
      if (s.style === 'bars') {
        const slot = pts.length > 1 ? pw / Math.max(pts.length, (t1 - t0) / (s.step || 86400)) : 24;
        const bw = Math.max(1.5, Math.min(24, slot - 2));
        for (const [t, v] of pts) {
          if (!v) continue;
          const x = sx(t) - bw / 2; const y = sy(v); const hgt = sy(0) - y;
          const r = Math.min(4, bw / 2, hgt);
          el('path', { d: `M${x},${y + hgt}V${y + r}q0,${-r} ${r},${-r}h${bw - 2 * r}q${r},0 ${r},${r}V${y + hgt}Z`, fill: s.color }, g);
        }
      } else {
        const d = linePath(pts, sx, sy, gap);
        if (s.style === 'area') {
          const first = pts.find((p) => p[1] != null); const last = [...pts].reverse().find((p) => p[1] != null);
          el('path', { d: `${d}L${sx(last[0]).toFixed(1)},${sy(lo)}L${sx(first[0]).toFixed(1)},${sy(lo)}Z`, fill: s.color, opacity: 0.1 }, g);
        }
        const path = el('path', { d, fill: 'none', stroke: s.color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', class: 'series-line' }, g);
        if (s.style === 'dashed') path.setAttribute('stroke-dasharray', '5 5');
      }
    }

    for (const r of opts.refLines || []) {
      el('line', { x1: m.left, x2: width - m.right, y1: sy(r.value), y2: sy(r.value), class: 'ref-line' }, svg);
      const t = el('text', { x: width - m.right - 4, y: sy(r.value) - 5, 'text-anchor': 'end', class: 'axis-text ref-text' }, svg);
      t.textContent = r.label;
    }
    if (opts.now && opts.now > t0 && opts.now < t1) {
      el('line', { x1: sx(opts.now), x2: sx(opts.now), y1: m.top, y2: m.top + ph, class: 'now-line' }, svg);
      const t = el('text', { x: sx(opts.now) + 5, y: m.top + 10, class: 'axis-text' }, svg);
      t.textContent = 'now';
    }

    // hover layer
    const cross = el('line', { y1: m.top, y2: m.top + ph, class: 'crosshair', visibility: 'hidden' }, svg);
    const dots = opts.series.map((s) => el('circle', { r: 4.5, fill: s.color, class: 'hover-dot', visibility: 'hidden' }, svg));
    const hit = el('rect', { x: m.left, y: m.top, width: pw, height: ph, fill: 'transparent' }, svg);
    const primary = opts.series.reduce((a, b) => (b.points.length > a.points.length ? b : a));

    const move = (clientX) => {
      const rect = svg.getBoundingClientRect();
      const t = t0 + ((clientX - rect.left - m.left) / pw) * (t1 - t0);
      const candidates = opts.series.map((s) => nearest(s.points.filter((p) => p[1] != null && inX(p)), t)).filter(Boolean);
      if (!candidates.length) return;
      const anchor = candidates.reduce((a, b) => (Math.abs(b[0] - t) < Math.abs(a[0] - t) ? b : a));
      const tol = Math.max(primary.step || 0, (t1 - t0) / 60, 3600);
      cross.setAttribute('x1', sx(anchor[0])); cross.setAttribute('x2', sx(anchor[0]));
      cross.setAttribute('visibility', 'visible');
      const when = new Date(anchor[0] * 1000);
      let html = `<div class="tip-title">${(opts.dateOnly ? F.date : F.full).format(when)}</div>`;
      opts.series.forEach((s, i) => {
        const p = nearest(s.points.filter((q) => q[1] != null && inX(q)), anchor[0]);
        if (!p || Math.abs(p[0] - anchor[0]) > tol) { dots[i].setAttribute('visibility', 'hidden'); return; }
        dots[i].setAttribute('cx', sx(p[0])); dots[i].setAttribute('cy', sy(p[1])); dots[i].setAttribute('visibility', 'visible');
        html += `<div class="tip-row"><i class="key key-line" style="--c:${s.color}"></i><span>${s.name}</span><b>${(s.format || yFormat)(p[1])}${s.unit ? ' ' + s.unit : ''}</b></div>`;
      });
      if (opts.band) {
        const b = nearest(bandPts, anchor[0]);
        if (b && Math.abs(b[0] - anchor[0]) <= 86400) html += `<div class="tip-row"><i class="key key-band"></i><span>${opts.band.name}</span><b>${yFormat(b[1])}–${yFormat(b[2])}</b></div>`;
      }
      tip.innerHTML = html;
      tip.hidden = false;
      const tw = tip.offsetWidth;
      const left = sx(anchor[0]) + 14 + tw > width ? sx(anchor[0]) - tw - 14 : sx(anchor[0]) + 14;
      tip.style.left = `${Math.max(4, left)}px`;
      tip.style.top = `${m.top + 6}px`;
    };
    const leave = () => {
      cross.setAttribute('visibility', 'hidden');
      dots.forEach((d) => d.setAttribute('visibility', 'hidden'));
      tip.hidden = true;
    };
    hit.addEventListener('pointermove', (e) => move(e.clientX));
    hit.addEventListener('pointerdown', (e) => move(e.clientX));
    hit.addEventListener('pointerleave', leave);
  }

  draw();
  let lastWidth = plot.clientWidth;
  const ro = new ResizeObserver(() => {
    if (Math.abs(plot.clientWidth - lastWidth) > 4) { lastWidth = plot.clientWidth; draw(); }
  });
  ro.observe(plot);
  return { destroy: () => ro.disconnect() };
}

// Tiny inline trend line for tiles and cards. Returns an SVG string.
export function sparkline(points, { width = 120, height = 34, color = 'var(--series-1)', band = null, fill = true } = {}) {
  const pts = points.filter((p) => p[1] != null);
  if (pts.length < 2) return '';
  const t0 = pts[0][0]; const t1 = pts.at(-1)[0];
  const vals = pts.map((p) => p[1]).concat(band ? band.flatMap((b) => [b[1], b[2]]) : []);
  const lo = Math.min(...vals); const hi = Math.max(...vals);
  const sx = (t) => 2 + ((t - t0) / (t1 - t0 || 1)) * (width - 8);
  const sy = (v) => 3 + (1 - (v - lo) / (hi - lo || 1)) * (height - 6);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join('');
  let bandPath = '';
  if (band?.length > 1) {
    const inRange = band.filter((b) => b[0] >= t0 - 86400 && b[0] <= t1 + 86400);
    if (inRange.length > 1) {
      bandPath = `<path class="band" d="${inRange.map((b, i) => `${i ? 'L' : 'M'}${sx(b[0]).toFixed(1)},${sy(b[2]).toFixed(1)}`).join('')}${[...inRange].reverse().map((b) => `L${sx(b[0]).toFixed(1)},${sy(b[1]).toFixed(1)}`).join('')}Z"/>`;
    }
  }
  const last = pts.at(-1);
  return `<svg class="spark" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-hidden="true">${bandPath}`
    + (fill ? `<path d="${d}L${sx(t1).toFixed(1)},${height}L${sx(t0).toFixed(1)},${height}Z" fill="${color}" opacity="0.1"/>` : '')
    + `<path d="${d}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`
    + `<circle cx="${sx(last[0]).toFixed(1)}" cy="${sy(last[1]).toFixed(1)}" r="3.5" fill="${color}" class="spark-dot"/></svg>`;
}
