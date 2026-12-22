// Add known errors to real recordings and record what the unmodified core exports.
// Usage: node faults.mjs WORK PAIR...
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { analyzeSession } from '../core/src/index.mjs';

const [work, ...pairIds] = process.argv.slice(2);
const { pairs } = JSON.parse(readFileSync(new URL('sources.json', import.meta.url)));
const MS = 1000000n, LENGTH = 600n * 1000n * MS;       // 10 minutes in nanoseconds
const COUNT = 30, SAMPLE = 7;                          // windows per half, window kept for the check
const degrees = Math.PI / 180, R = 6371000;

// Repeatable random numbers. The text names the pair, the window and the fault.
function generator(text) {
  let a = 2166136261;
  for (const c of text) a = Math.imul(a ^ c.charCodeAt(0), 16777619);
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A fault takes the rows of one window and returns new rows. Side 1 is the changed series.
// Values are degrees for headings and arc minutes of latitude and longitude for positions.
const side = (rows, n) => rows.filter(r => r.side === n);
const change = (rows, f) => rows.map(r => r.value && r.side === 1 ? f(r) : r);
const shift = (rows, ms) => rows.map(r => ({ ...r, t: r.t + BigInt(ms) * MS, moved: true }));
function move(r, size, bearing) {
  if (r.value.length === 1) return { ...r, value: [(r.value[0] + size + 360) % 360] };
  const [lat, lon] = r.value, metre = 60 / (R * degrees);
  return { ...r, value: [lat + size * Math.cos(bearing) * metre,
    lon + size * Math.sin(bearing) * metre / Math.cos(lat / 60 * degrees)] };
}
function faults(heading) {
  const turn = random => 2 * Math.PI * random();
  return {
    offset: [heading ? [0.1, 0.2, 0.5, 1, 2, 5, 10] : [1, 2, 5, 10, 20, 50, 100, 200], (w, size, random) => {
      const b = turn(random);
      return change(w.rows, r => move(r, size, b));
    }],
    drift: [heading ? [0.5, 1, 2, 5, 10] : [10, 20, 50, 100, 200, 500], (w, size, random) => {
      const b = turn(random);
      return change(w.rows, r => move(r, size * Number(r.t - w.start) / Number(LENGTH), b));
    }],
    freeze: [[30, 60, 120, 300], (w, seconds) => {
      const from = w.start + 240000n * MS, to = from + BigInt(seconds) * 1000n * MS;
      const held = w.rows.filter(r => r.side === 1 && r.value && r.t < from).at(-1);
      return held ? change(w.rows, r => r.t >= from && r.t < to ? { ...r, value: held.value } : r) : w.rows;
    }],
    delay: [[0.1, 0.25, 0.5, 1, 2, 5], (w, seconds) =>
      [...side(w.rows, 0), ...shift(side([...w.before, ...w.rows], 1), seconds * 1000)]],
    loss: [[10, 30, 60], (w, percent, random) => w.rows.filter(r => r.side === 0 || random() * 100 >= percent)],
    copy: [['exact', 'lost10', 'jitter20ms', 'shortened'], (w, kind, random) => {
      let copy = shift(side([...w.before, ...w.rows], 0), 600).map(r => ({ ...r, side: 1 }));
      if (kind === 'lost10') copy = copy.filter(() => random() >= 0.1);
      if (kind === 'jitter20ms') copy = copy.map(r => ({ ...r, t: r.t + BigInt(Math.round((random() * 40 - 20) * 1000)) * 1000n }));
      if (kind === 'shortened') copy = copy.map(r => ({ ...r, shorter: true }));
      return [...side(w.rows, 0), ...copy];
    }],
    common: [heading ? [10] : [100, 10000], (w, size, random) => {
      const b = turn(random);
      return w.rows.map(r => r.value ? move(r, size, b) : r);
    }]
  };
}

const checksum = body => [...body].reduce((x, c) => x ^ c.charCodeAt(0), 0).toString(16).toUpperCase().padStart(2, '0');
function parse(line, last, pair) {
  const m = /^(\S{17})(\d\d)\.(\d+)Z (\S+): (.*)$/.exec(line);
  const which = [pair.left.label, pair.right.label].indexOf(m[4]);
  if (which < 0) throw Error('Unknown label ' + m[4]);
  // Second 60 is not a valid time. Such a line keeps its text and its place.
  const t = m[2] === '60' ? last : BigInt(Date.parse(m[1] + m[2] + 'Z')) * MS + BigInt(m[3].padEnd(9, '0'));
  const row = { t, side: which, text: m[5], line, value: null, original: null };
  const s = /^\$([^*]*)\*([0-9A-Fa-f]{2})$/.exec(m[5]);
  if (m[2] === '60' || !s || checksum(s[1]) !== s[2].toUpperCase()) return row;
  const f = s[1].split(',');
  if (f[0].endsWith('HDT')) {
    if (/^\d+(\.\d+)?$/.test(f[1])) row.value = [+f[1]];
  } else if (/^[1-5]$/.test(f[6]) && /^\d{4}(\.\d+)?$/.test(f[2]) && /^\d{5}(\.\d+)?$/.test(f[4])) {
    const minutes = (x, n) => +x.slice(0, n) * 60 + +x.slice(n);
    row.value = [minutes(f[2], 2) * (f[3] === 'S' ? -1 : 1), minutes(f[4], 3) * (f[5] === 'W' ? -1 : 1)];
  }
  row.original = row.value;
  return row;
}
const iso = t => new Date(Number(t / MS)).toISOString().slice(0, 19) + '.' + String(t % 1000000000n).padStart(9, '0') + 'Z';
function format(r, pair) {
  const edited = r.value && (r.value !== r.original || r.shorter);
  if (!edited && !r.moved) return r.line;
  const source = pair[r.side ? 'right' : 'left'];
  let text = r.text;
  if (r.value) {
    const f = text.slice(1, -3).split(',');
    f[0] = source.header;
    const places = x => Math.max(0, (x.split('.')[1] ?? '').length - (r.shorter ? 1 : 0));
    if (edited && r.value.length === 1) {
      const n = places(f[1]);
      f[1] = r.value[0].toFixed(n);
      if (+f[1] >= 360) f[1] = (0).toFixed(n);
    } else if (edited) {
      for (const [i, k, width, letters] of [[0, 2, 2, 'NS'], [1, 4, 3, 'EW']]) {
        const n = places(f[k]), units = Math.round(Math.abs(r.value[i]) * 10 ** n), whole = Math.floor(units / (60 * 10 ** n));
        const rest = String(units - whole * 60 * 10 ** n).padStart(n + 2, '0');
        f[k] = String(whole).padStart(width, '0') + rest.slice(0, rest.length - n) + (n ? '.' + rest.slice(-n) : '');
        f[k + 1] = letters[r.value[i] < 0 ? 1 : 0];
      }
    }
    const body = f.join(',');
    text = `$${body}*${checksum(body)}`;
  }
  return `${iso(r.t)} ${source.label}: ${text}`;
}

async function measure(rows, w, pair, target) {
  const kept = rows.filter(r => r.t >= w.start && r.t < w.start + LENGTH);
  kept.sort((a, b) => a.t < b.t ? -1 : a.t > b.t ? 1 : 0);
  const bytes = Buffer.from(kept.map(r => format(r, pair)).join('\n') + '\n', 'latin1');
  if (target) writeFileSync(target, bytes);
  try {
    const { report, assessment, view } = await analyzeSession({
      files: [{ name: 'window.log', bytes }], selection: { left: 1, right: 2, windowMs: 500 }
    });
    if (view.groups.length !== 2) throw Error('Unexpected series');
    const { matched, distance, deltaMs } = report.comparison;
    return { matched, distance, deltaMs, reading: assessment.assessment.repeats };
  } catch (error) {
    return { refused: error.message };
  }
}

for (const id of pairIds) {
  const pair = pairs.find(p => p.id === id), folder = join(work, 'log', id), lines = new Map();
  for (const name of readdirSync(folder).filter(n => n.endsWith('.log')).sort()) {
    for (const line of readFileSync(join(folder, name), 'latin1').split('\n')) {
      if (!line) continue;
      const key = line.slice(0, 15);                   // date, hour and tens of minutes
      if (!lines.has(key)) lines.set(key, []);
      lines.get(key).push(line);
    }
  }
  const begin = key => BigInt(Date.parse(key + '0:00Z')) * MS, key = t => iso(t).slice(0, 15);
  const read = k => {
    let last = begin(k);
    return (lines.get(k) ?? []).map(line => { const r = parse(line, last, pair); last = r.t; return r; });
  };
  const usable = [...lines.keys()].sort().filter(k => {
    const seen = [false, false];
    return lines.get(k).some(line => { const r = parse(line, 0n, pair); if (r.value) seen[r.side] = true; return seen[0] && seen[1]; });
  });
  const half = usable.length >> 1;
  const pick = list => list.length <= COUNT ? list
    : Array.from({ length: COUNT }, (_, i) => list[Math.round(i * (list.length - 1) / (COUNT - 1))]);
  const load = k => ({ start: begin(k), rows: read(k), before: read(key(begin(k) - LENGTH)).filter(r => r.t > begin(k) - 10000n * MS) });
  const out = { pair: id, windows: lines.size, usable: usable.length, calibration: [], test: [] };
  const samples = join(work, 'faults', id);
  mkdirSync(samples, { recursive: true });
  for (const k of pick(usable.slice(0, half))) {
    const w = load(k);
    out.calibration.push({ start: k, ...await measure(w.rows, w, pair) });
  }
  const kinds = Object.entries(faults(pair.left.header.endsWith('HDT')));
  for (const [i, k] of pick(usable.slice(half)).entries()) {
    const w = load(k), target = name => i === SAMPLE ? join(samples, name + '.log') : null;
    const row = { start: k, untouched: await measure(w.rows, w, pair, target('untouched')), faults: {} };
    for (const [kind, [sizes, apply]] of kinds) for (const size of sizes) {
      const name = `${kind}_${size}`;
      row.faults[name] = await measure(apply(w, size, generator(`${id} ${k} ${name}`)), w, pair, target(name));
    }
    out.test.push(row);
  }
  writeFileSync(samples + '.json', JSON.stringify(out));
}
