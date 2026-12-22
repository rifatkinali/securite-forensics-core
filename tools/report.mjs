// Write a one-page report of what a recording holds. See docs/REPORT.md.
// Usage: node tools/report.mjs --out=REPORT.html FILE...   or   node tools/report.mjs --json FILE...
// Add --at=2026-03-14T22:16:00Z to show the minutes around a moment of recorder time.
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { analyzeSession } from '../core/src/index.mjs';
import { clockCheck } from './clock.mjs';
import { findChanges, readLog, readMoment, stateAt } from './events.mjs';
import { findRelays } from './relay.mjs';
import { render } from './report-page.mjs';
import { COMPARED, EVENT_TYPES, command, outside } from './shared.mjs';

export const RULES = {
  windowMs: 500,          // two arrivals up to this far apart are compared
  silenceMs: 10000,       // the limit of the core for a gap in the recording
  silenceSteps: 5,        // and at least this many of the interval that nine of ten messages keep, for slow senders
  bins: 60,               // columns in the small charts
  crowded: 0.1            // share of ambiguous arrivals above which a series may hold several devices
};

const REPEATS = { sustained: 'repeats', partial: 'partial', none: 'not-found', coincident: 'not-found', 'too-few-changes': 'too-few-changes' };

// All results of the page as plain data. Times are nanoseconds since 1970 as text.
export async function inspect(files, { at = null } = {}) {
  const { view } = await analyzeSession({ files }), { summary, groups } = view;
  const times = summary.files.filter(f => f.firstNs !== null).flatMap(f => [BigInt(f.firstNs), BigInt(f.lastNs)]);
  const start = times.reduce((a, b) => (b < a ? b : a), times[0] ?? 0n), end = times.reduce((a, b) => (b > a ? b : a), start);
  const span = Number(end - start);
  const bin = t => Math.min(RULES.bins - 1, Math.floor(Number(t - start) / Math.max(span, 1) * RULES.bins));

  const series = groups.map(({ meta, data }) => {
    const steps = data.slice(1).map((x, i) => Number(x.t - data[i].t)).sort((x, y) => x - y);
    const step = steps[Math.floor(steps.length * 0.9)] ?? 0, limit = Math.max(RULES.silenceMs * 1e6, RULES.silenceSteps * step);
    const silent = [], check = (from, to, before, after) => {
      if (Number(to - from) > limit) silent.push({ from: String(from), to: String(to), before, after });
    };
    check(start, data[0].t, null, data[0].ref);
    for (let i = 1; i < data.length; i++) check(data[i - 1].t, data[i].t, data[i - 1].ref, data[i].ref);
    check(data.at(-1).t, end, data.at(-1).ref, null);
    const heard = span - silent.reduce((n, x) => n + Number(BigInt(x.to) - BigInt(x.from)), 0);
    return { id: meta.id, kind: meta.kind, header: meta.header, origin: Object.values(meta.origin).join(' '), count: data.length,
      first: String(data[0].t), last: String(data.at(-1).t), averageMs: heard / data.length / 1e6, limitMs: limit / 1e6, silent };
  });

  // A pause of the whole recording is listed once, not again for every sender.
  const pauses = summary.gaps.map(g => ({ id: null, from: g.beforeNs, to: g.afterNs, before: null, after: null }));
  const length = x => Number(BigInt(x.to) - BigInt(x.from));
  const silences = [...pauses, ...series.flatMap(s => s.silent
    .filter(x => !pauses.some(p => BigInt(x.from) <= BigInt(p.from) && BigInt(p.to) <= BigInt(x.to) && length(x) - length(p) <= s.limitMs * 1e6))
    .map(x => ({ id: s.id, ...x })))].map(x => ({ ...x, seconds: length(x) / 1e9 })).sort((x, y) => y.seconds - x.seconds);

  // One comparison for every two senders. A sender is a talker on one recorded path.
  const senders = new Map();
  for (const s of series) {
    const key = JSON.stringify([s.kind, s.header.slice(0, 2), s.origin]);
    senders.set(key, [...(senders.get(key) ?? []), s]);
  }
  const relays = series.filter(s => s.kind === 'heading').length > 1 ? await findRelays(files) : { results: [], notes: [] };
  const list = [...senders.values()], pairs = [];
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    if (list[i][0].kind !== list[j][0].kind) continue;
    const [a, b] = list[i].flatMap(x => list[j].map(y => [x, y])).sort((p, q) =>
      (q[0].header.slice(2) === q[1].header.slice(2)) - (p[0].header.slice(2) === p[1].header.slice(2))
      || Math.min(q[0].count, q[1].count) - Math.min(p[0].count, p[1].count))[0];
    const { report, assessment } = await analyzeSession({ files, selection: { left: a.id, right: b.id, windowMs: RULES.windowMs } });
    const c = report.comparison, bins = Array(RULES.bins).fill(null);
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
      const { changes } = assessment.repeats;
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
  const log = readLog(files, groups), known = new RegExp(`^(?!P)[A-Z]{2}(${[...COMPARED, ...EVENT_TYPES].join('|')})$`);
  return {
    format: 'SECURITE-REPORT/1', rules: RULES, clock: summary.clock,
    files: summary.files.map(({ name, sha256, bytes }) => ({ name, sha256, bytes })),
    start: String(start), end: String(end), seconds: span / 1e9, series, silences, pairs, time: clockCheck(groups),
    changes: findChanges(log), moment: at === null ? null : stateAt(log, at, start, end),
    groups: linked.map(g => ({ kind: g.kind, ids: [...g.ids].sort((x, y) => x - y) })),
    weak: relays.notes.some(n => n.includes('shorter')),
    rejected: summary.excluded.map(({ reason, count, first }) => ({ reason, count, header: first.header, first })),
    unread: summary.counts.reviewLines,
    others: Object.entries(summary.headers).map(([h, n]) => [h.replace(/^\w+:/, ''), n]).filter(([h]) => !known.test(h)).sort((x, y) => y[1] - x[1])
  };
}

await command(import.meta.url, { out: true, json: false, at: true }, (paths, { out, json, at }) => {
  if (!paths.length || !out === !json) throw Error('Usage: node tools/report.mjs --out=REPORT.html [--at=2026-03-14T22:16:00Z] FILE...');
  const target = json ? null : outside(out);
  inspect(paths.map(p => ({ name: basename(p), bytes: readFileSync(p) })), { at: at ? readMoment(at) : null }).then(data => {
    if (json) return console.log(JSON.stringify(data, null, 1));
    writeFileSync(target, render(data), { flag: 'wx' });
    console.log('Written: ' + target);
  }).catch(error => { console.error(error.message); process.exitCode = 1; });
});
