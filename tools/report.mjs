// Write a one-page report of what a recording holds. See docs/REPORT.md.
// Usage: node tools/report.mjs --out=REPORT.html FILE...   or   node tools/report.mjs --json FILE...
// Add --at=2026-03-14T22:16:00Z to show the minutes around a moment of recorder time.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { analyzeSession, compareReport, independenceAssessment, independenceObservations, repeatAssessment, repeatObservations } from '../core/src/index.mjs';
import { clockCheck } from './clock.mjs';
import { findChanges, readLog, readMoment, stateAt, streamOf } from './events.mjs';
import { findRelays } from './relay.mjs';
import { render } from './report-page.mjs';
import { VERSION, COMPARED, EVENT_TYPES, command, outside } from './shared.mjs';

export const RULES = {
  windowMs: 500,          // two arrivals up to this far apart are compared
  silenceMs: 10000,       // the limit of the core for a gap in the recording
  silenceSteps: 5,        // and at least this many of the interval that nine of ten messages keep, for slow senders. Messages without a usable value count for the interval
  silenceFew: 20,         // with fewer intervals the one in the middle is taken
  steady: 3, steadyMs: 2000, // rudder and engine messages are judged if nine of ten intervals stay within this many of the middle one, or below this length
  senders: 32,            // of one quantity are compared with each other, those with the most messages
  bins: 60,               // columns in the small charts
  crowded: 0.1            // share of ambiguous arrivals above which a series may hold several devices
};

// The core ends a line of a text log at a carriage return, also without a line feed. Other programs may count such lines differently.
const singleReturns = bytes => { let n = 0; for (let i = bytes.indexOf(13); i >= 0; i = bytes.indexOf(13, i + 1)) if (bytes[i + 1] !== 10) n++; return n; };
const REPEATS = { sustained: 'repeats', partial: 'partial', none: 'not-found', coincident: 'not-found', 'too-few-changes': 'too-few-changes' };

// How many of the sorted times lie between two others. The ends count only where the recording begins or ends.
const under = (times, t, equal) => { let a = 0, b = times.length; while (a < b) { const m = (a + b) >> 1; if (times[m] < t || (equal && times[m] === t)) a = m + 1; else b = m; } return a; };
const between = (times, from, to, before, after) => under(times, to, after === null) - under(times, from, before !== null);

// Interruptions of one sender. `unusable` counts its messages without a usable value meanwhile. `data` are its usable messages and `times` all of its messages. `pauses` are too short for the limit, but long for the middle interval.
function quiet(data, times, start, end, middling = false) {
  const steps = times.slice(1).map((t, i) => Number(t - times[i])).sort((x, y) => x - y), middle = steps.length < 2 ? 0 : steps[(steps.length - 1) >> 1];
  const nine = steps[Math.floor(steps.length * 0.9)] ?? 0, limitFor = step => Math.max(RULES.silenceMs * 1e6, RULES.silenceSteps * step), limit = limitFor(middling || steps.length < RULES.silenceFew ? middle : nine);
  const silent = [], short = [], check = (from, to, before, after) => {
    const length = Number(to - from);
    if (length > limit) silent.push({ from: String(from), to: String(to), before, after, unusable: between(times, from, to, before, after) }); else if (length > limitFor(middle)) short.push(length / 1e9);
  };
  check(start, data[0].t, null, data[0].ref);
  for (let i = 1; i < data.length; i++) check(data[i - 1].t, data[i].t, data[i - 1].ref, data[i].ref);
  check(data.at(-1).t, end, data.at(-1).ref, null);
  return { limitMs: limit / 1e6, silent, steady: steps.length >= RULES.silenceFew && nine <= Math.max(RULES.steady * middle, RULES.steadyMs * 1e6),
    pauses: short.length ? { count: short.length, longest: short.reduce((a, b) => Math.max(a, b)), seconds: short.reduce((a, b) => a + b) } : null };
}
// These values can be missing only if their messages stop or lose their status. Course and limits come with the steering mode in one message.
const JUDGED = ['rudder', 'rudder-order', 'rpm', 'pitch', 'lever', 'thruster', 'thruster-order', 'steering'];

// All results of the page as plain data. Times are nanoseconds since 1970 as text.
export async function inspect(files, { at = null } = {}) {
  const { view } = await analyzeSession({ files }), { summary, groups } = view;
  const times = summary.files.filter(f => f.firstNs !== null).flatMap(f => [BigInt(f.firstNs), BigInt(f.lastNs)]);
  const start = times.reduce((a, b) => (b < a ? b : a), times[0] ?? 0n), end = times.reduce((a, b) => (b > a ? b : a), start);
  const span = Number(end - start);
  const bin = t => Math.min(RULES.bins - 1, Math.floor(Number(t - start) / Math.max(span, 1) * RULES.bins));

  const log = readLog(files, groups, times.length ? start : null, times.length ? end : null);
  const series = groups.map(({ meta, data }) => {
    const origin = Object.values(meta.origin).join(' '), { silent, limitMs, pauses } = quiet(data, log.arrivals.get(streamOf(meta.header, meta.layout, origin)) ?? data.map(x => x.t), start, end);
    const heard = span - silent.reduce((n, x) => n + Number(BigInt(x.to) - BigInt(x.from)), 0);
    return { id: meta.id, kind: meta.kind, header: meta.header, origin, count: data.length,
      first: String(data[0].t), last: String(data.at(-1).t), averageMs: heard / data.length / 1e6, limitMs, pauses, silent };
  });
  // The same for the rudder, the engine and the thrusters. A sender that speaks only now and then is not judged.
  const kept = [], unjudged = [];
  for (const q of log.list) if (JUDGED.includes(q.what) && !(q.what === 'rudder-order' && q.header.endsWith('HTD'))) {
    const own = quiet(q.samples.map(s => ({ t: s.ns, ref: s.ref })), log.arrivals.get(q.stream), start, end, true);
    if (!own.steady) { unjudged.push(q.id); continue; }
    for (const x of own.silent) {
      const same = kept.find(k => k.stream === q.stream && k.from === x.from && k.to === x.to);
      if (same) same.quantities.push(q.id); else kept.push({ stream: q.stream, limitMs: own.limitMs, quantities: [q.id], ...x });
    }
  }

  // A pause of the whole recording is listed once, not again for every sender.
  const pauses = summary.gaps.map(g => ({ id: null, from: g.beforeNs, to: g.afterNs, before: null, after: null, unusable: null }));
  const length = x => Number(BigInt(x.to) - BigInt(x.from));
  const own = (x, limitMs) => !pauses.some(p => BigInt(x.from) <= BigInt(p.from) && BigInt(p.to) <= BigInt(x.to) && length(x) - length(p) <= limitMs * 1e6);
  const silences = [...pauses, ...series.flatMap(s => s.silent.filter(x => own(x, s.limitMs)).map(x => ({ id: s.id, ...x }))),
    ...kept.filter(x => own(x, x.limitMs)).map(({ stream, limitMs, ...x }) => ({ id: null, ...x }))].map(x => ({ ...x, seconds: length(x) / 1e9 })).sort((x, y) => y.seconds - x.seconds);

  // One comparison for every two senders. A sender is a talker on one recorded path.
  const senders = new Map();
  for (const s of series) {
    const key = JSON.stringify([s.kind, s.header.slice(0, 2), s.origin]);
    senders.set(key, [...(senders.get(key) ?? []), s]);
  }
  // The work grows with the square of the number of senders, so only those with the most messages are compared.
  const total = own => own.reduce((n, s) => n + s.count, 0), list = [], uncompared = [];
  for (const kind of new Set(series.map(s => s.kind))) {
    const own = [...senders.values()].filter(x => x[0].kind === kind), most = new Set([...own].sort((x, y) => total(y) - total(x)).slice(0, RULES.senders));
    for (const x of own) if (most.has(x)) list.push(x); else uncompared.push(...x.map(s => s.id));
  }
  const headings = new Set(list.flat().filter(s => s.kind === 'heading').map(s => s.id)), pairs = [];
  const relays = headings.size > 1 ? await findRelays(files, view, headings) : { results: [], notes: [] };
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    if (list[i][0].kind !== list[j][0].kind) continue;
    const [a, b] = list[i].flatMap(x => list[j].map(y => [x, y])).sort((p, q) =>
      (q[0].header.slice(2) === q[1].header.slice(2)) - (p[0].header.slice(2) === p[1].header.slice(2))
      || Math.min(q[0].count, q[1].count) - Math.min(p[0].count, p[1].count))[0];
    const report = compareReport(view, a.id, b.id, RULES.windowMs), c = report.comparison, bins = Array(RULES.bins).fill(null);
    let top = null;
    for (const p of c.pairs) {
      const k = bin(BigInt(p.left.tNs));
      if (bins[k] === null || p.distance > bins[k]) bins[k] = p.distance;
      if (!top || p.distance > top.distance) top = p;
    }
    let repeat;
    if (a.kind === 'heading') {
      const r = relays.results.filter(r => [r.source, r.follower].every(id => id === a.id || id === b.id));
      const best = ['repeats', 'not-found', 'too-steady', 'too-few-changes'].map(k => r.filter(x => x.reading === k)
        .sort((x, y) => y.matched - x.matched)[0]).find(Boolean);
      repeat = best ? { reading: best.reading, matched: best.matched, compared: best.compared } : { reading: 'not-tested' };
    } else {
      const assessment = repeatAssessment(independenceAssessment(view.summary, independenceObservations(view, report), null), repeatObservations(view, report)), { changes } = assessment.repeats;
      repeat = { reading: REPEATS[assessment.assessment.repeats] ?? 'not-tested', ...(changes && { matched: changes.reproduced, compared: changes.compared }) };
    }
    const ambiguous = (side, n) => (side.tie + side.reverseTie) / n;
    pairs.push({ kind: a.kind, left: a.id, right: b.id, compared: c.matched, median: c.distance[1] ?? null, largest: top?.distance ?? null,
      at: top && { ns: top.left.tNs, left: top.left, right: top.right }, bins, repeat,
      crowded: Math.max(ambiguous(c.unmatchedLeft, c.left), ambiguous(c.unmatchedRight, c.right)) > RULES.crowded });
  }
  pairs.sort((x, y) => (x.kind < y.kind ? -1 : x.kind > y.kind ? 1 : 0) || (y.largest ?? -1) - (x.largest ?? -1));

  // Series that are linked by repeats are one group, not several measurements.
  const linked = [];
  for (const p of pairs) if (p.repeat.reading === 'repeats') {
    const touched = linked.filter(g => g.ids.has(p.left) || g.ids.has(p.right));
    for (const g of touched) linked.splice(linked.indexOf(g), 1);
    linked.push({ kind: p.kind, ids: new Set([p.left, p.right, ...touched.flatMap(g => [...g.ids])]) });
  }
  const known = new RegExp(`^(?!P)[A-Z]{2}(${[...COMPARED, ...EVENT_TYPES].join('|')})$`);
  return {
    format: 'SECURITE-REPORT/1', software: VERSION, rules: RULES, clock: summary.clock,
    files: summary.files.map(({ name, sha256, bytes }) => ({ name, sha256, bytes })),
    start: String(start), end: String(end), seconds: span / 1e9, series, silences, unjudged, pairs, uncompared, time: clockCheck(groups),
    changes: findChanges(log), moment: at === null ? null : stateAt(log, at, start, end),
    groups: linked.map(g => ({ kind: g.kind, ids: [...g.ids].sort((x, y) => x - y) })),
    weak: relays.notes.some(n => n.includes('shorter')),
    rejected: summary.excluded.map(({ reason, count, first }) => ({ reason, count, header: first.header, first })),
    unread: summary.counts.reviewLines, returns: summary.clock === 'PCAP' ? 0 : files.reduce((n, f) => n + singleReturns(f.bytes), 0),
    mute: log.mute, frames: log.frames, timed: times.length > 0,
    others: Object.entries(summary.headers).map(([h, n]) => [h.replace(/^\w+:/, ''), n]).filter(([h]) => !known.test(h)).sort((x, y) => y[1] - x[1])
  };
}

// The remarks of the import that wrote this log. Lines that it left out are not in the log, so nothing in the log shows them.
function remarks(path) {
  const beside = join(dirname(path), 'import.json');
  if (!existsSync(beside)) return [];
  try {
    const report = JSON.parse(readFileSync(beside, 'utf8')), own = [...report.blocks ?? [], ...report.parts ?? []].find(x => x.name === basename(path));
    return own && own.sha256 === createHash('sha256').update(readFileSync(path)).digest('hex') ? report.warnings.map(String) : [];
  } catch { return []; }
}

await command(import.meta.url, { out: true, json: false, at: true }, (paths, { out, json, at }) => {
  if (!paths.length || !out === !json) throw Error('Usage: node tools/report.mjs --out=REPORT.html [--at=2026-03-14T22:16:00Z] FILE...');
  const target = json ? null : outside(out);
  inspect(paths.map(p => ({ name: basename(p), bytes: readFileSync(p) })), { at: at ? readMoment(at) : null }).then(data => {
    const notes = paths.flatMap(remarks);
    if (notes.length) data.notes = [...new Set(notes)];
    if (json) return console.log(JSON.stringify(data, null, 1));
    writeFileSync(target, render(data), { flag: 'wx' });
    console.log('Written: ' + target);
  }).catch(error => { console.error(error.message); process.exitCode = 1; });
});
