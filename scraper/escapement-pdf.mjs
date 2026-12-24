// Parser for WDFW "In-Season Hatchery Escapement Report" PDFs.
//
// The report is a wide table printed sideways: every text item is rotated 90
// degrees, so in PDF coordinates each hatchery/stock is a COLUMN at a fixed x,
// and each measure (Adult Total, Jack Total, ...) is a ROW band along y.
// A page can hold several species blocks side by side, each introduced by a
// larger species label.
//
// Nothing here depends on the network; give it PDF bytes, get records back.

import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const ROW_KEYS = [
  'adultTotal', 'jackTotal', 'eggtake', 'adultsOnHand', 'jacksOnHand',
  'lethalSpawned', 'liveSpawned', 'released', 'liveShipped', 'mortality',
  'surplus', 'date', 'comments',
];

const LABEL_WORDS = new Set([
  'Adult', 'Jack', 'Total', 'Eggtake', 'On Hand', 'Adults', 'Jacks', 'Spawned',
  'Lethal', 'Live', 'Released', 'Shipped', 'Mortality', 'Surplus', 'Date', 'Comments',
]);

// Used only if a page's row labels can't be found (layout drift).
const FALLBACK_ROW_STARTS = [233, 270, 304, 339, 375, 416, 455, 494, 531, 566, 598, 640, 699];

const VALUE_RE = /^(?:-|[\d,]+|\d{1,2}\/\d{1,2}\/\d{2,4})$/;
const REPORT_DATE_RE = /^(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,\s+([A-Za-z]+)\s+(\d{1,2}),\s+(\d{4})$/;
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

const ORIGINS = { H: 'hatchery', W: 'wild', M: 'mixed', U: 'unknown' };

function parseNumber(str) {
  const s = str.trim();
  if (s === '-') return 0;
  const n = Number(s.replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

function parseShortDate(str) {
  const m = str.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (!m) return null;
  const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  return `${year}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}

function clusterStarts(values, gap) {
  const sorted = [...values].sort((a, b) => a - b);
  const starts = [];
  let prev = -Infinity;
  for (const v of sorted) {
    if (v - prev > gap) starts.push(v);
    prev = v;
  }
  return starts;
}

// "COWLITZ SALMON HATCHERY Cowlitz River- H" -> facility + stock (pdf.js
// sometimes merges the two cells into one text run).
function splitFacilityAndStock(str) {
  const m = str.match(/^([A-Z0-9 .&'/()-]+?)\s+([A-Z][a-z].*)$/);
  return m ? { facility: m[1].trim(), stock: m[2].trim() } : { facility: str.trim(), stock: '' };
}

function parseStock(raw) {
  const text = raw.replace(/\s+/g, ' ').trim();
  const m = text.match(/^(.*?)-\s*([HWMU])$/);
  if (!m) return { stock: text.replace(/\s*Stock-?$/i, '').trim(), origin: 'unknown' };
  return { stock: m[1].replace(/\s*Stock$/i, '').trim(), origin: ORIGINS[m[2]] };
}

function parsePage(items) {
  let reportDate = null;
  const species = [];
  const header = [];
  const body = [];
  const labelYs = [];

  for (const it of items) {
    const dm = it.str.match(REPORT_DATE_RE);
    if (dm) {
      const month = MONTHS.indexOf(dm[1].toLowerCase()) + 1;
      if (month) reportDate = `${dm[3]}-${String(month).padStart(2, '0')}-${dm[2].padStart(2, '0')}`;
      continue;
    }
    if (/^Page \d+ of \d+$/.test(it.str)) continue;
    if (/^CAUTION/.test(it.str) || /Escapement Report$/.test(it.str)) continue;
    if (it.str === 'Facility' || it.str === 'Stock-BO') continue;
    if (it.y < 60 && it.size >= 12 && it.size < 20) {
      species.push({ x: it.x, name: it.str });
      continue;
    }
    if (LABEL_WORDS.has(it.str) && it.y > 200) {
      labelYs.push(it.y);
      continue;
    }
    (it.y < 200 ? header : body).push(it);
  }

  let rowStarts = clusterStarts(labelYs, 15);
  if (rowStarts.length !== ROW_KEYS.length) rowStarts = FALLBACK_ROW_STARTS;

  const rowOf = (it) => {
    const centre = it.y + it.w / 2;
    let idx = -1;
    for (let i = 0; i < rowStarts.length; i++) if (rowStarts[i] <= centre + 1) idx = i;
    return idx < 0 ? null : ROW_KEYS[idx];
  };

  // Free-text comments wrap onto extra lines that drift into the date band, so
  // tell values from comments by what they look like, not only where they sit.
  const isValue = (it) => VALUE_RE.test(it.str);

  // Column anchors come from the numeric rows: every column prints a value or "-".
  const numeric = body.filter((it) => isValue(it) && rowOf(it) && rowOf(it) !== 'comments');
  const anchors = clusterStarts(numeric.map((it) => it.x), 4);
  if (!anchors.length) return { reportDate, records: [] };

  const anchorOf = (x) => {
    let best = null;
    for (const a of anchors) if (a <= x + 3) best = a;
    return best;
  };

  const columns = new Map(anchors.map((a) => [a, { x: a, facility: [], stock: [], values: {}, comments: [] }]));

  for (const it of header) {
    const col = columns.get(anchorOf(it.x));
    if (!col) continue;
    if (it.y < 100) {
      const { facility, stock } = splitFacilityAndStock(it.str);
      if (facility) col.facility.push({ x: it.x, text: facility });
      if (stock) col.stock.push({ x: it.x, text: stock });
    } else {
      col.stock.push({ x: it.x, text: it.str.trim() });
    }
  }

  for (const it of body) {
    const col = columns.get(anchorOf(it.x));
    if (!col) continue;
    if (!isValue(it)) {
      if (it.y > 600) col.comments.push({ x: it.x, text: it.str.trim() });
      continue;
    }
    const row = rowOf(it);
    if (!row || row === 'comments') continue;
    if (row === 'date') col.values.date = parseShortDate(it.str);
    else if (Math.abs(it.x - col.x) <= 4) col.values[row] = parseNumber(it.str);
  }

  species.sort((a, b) => a.x - b.x);
  const joinParts = (parts) => parts.sort((a, b) => a.x - b.x).map((p) => p.text).join(' ').replace(/\s+/g, ' ').trim();

  const records = [];
  for (const col of columns.values()) {
    const facility = joinParts(col.facility);
    if (!facility) continue;
    let sp = null;
    for (const s of species) if (s.x <= col.x) sp = s.name;
    if (!sp) continue;
    const { stock, origin } = parseStock(joinParts(col.stock));
    const record = { species: sp, facility, stock, origin, lastEntry: col.values.date ?? null };
    for (const key of ROW_KEYS) {
      if (key === 'date' || key === 'comments') continue;
      record[key] = col.values[key] ?? null;
    }
    const comments = joinParts(col.comments);
    if (comments) record.comments = comments;
    records.push(record);
  }
  return { reportDate, records };
}

export async function parseEscapementPdf(bytes) {
  const doc = await getDocument({
    // pdf.js rejects Node Buffers, so always hand it a plain Uint8Array copy.
    data: Uint8Array.from(bytes),
    isEvalSupported: false,
    useSystemFonts: true,
    verbosity: 0,
  }).promise;

  let reportDate = null;
  const records = [];
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const items = content.items
        .filter((i) => i.str && i.str.trim())
        .map((i) => {
          // WDFW publishes the same table in two orientations. Normalise both
          // to: y = distance along the text, x = position across the lines
          // (growing as text wraps), which is what parsePage expects.
          const sideways = Math.abs(i.transform[1]) > Math.abs(i.transform[0]);
          return {
            str: i.str.trim(),
            x: sideways ? i.transform[4] : -i.transform[5],
            y: sideways ? i.transform[5] : i.transform[4],
            w: i.width,
            size: Math.hypot(i.transform[0], i.transform[1]),
          };
        });
      const parsed = parsePage(items);
      reportDate ??= parsed.reportDate;
      records.push(...parsed.records);
    }
  } finally {
    await doc.destroy();
  }
  return { reportDate, records };
}
