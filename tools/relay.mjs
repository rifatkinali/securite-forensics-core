// Find headings that one device repeats from another, also across HDT and THS. See docs/RELAY.md.
// Usage: node tools/relay.mjs [--json] FILE...
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { analyzeSession } from '../core/src/index.mjs';
import { command } from './shared.mjs';

export const LIMITS = {
  lagMs: [-1000, 5000], stepMs: 50,         // tested lags: arrival of the follower minus arrival of the source
  holdMs: 2000,                             // a source value counts for this long
  minimumChanges: 20, minimumShare: 0.95,   // the limits of the core for repeats
  olderMs: [10000, 20000, 30000, 40000, 50000, 60000], steadyShare: 0.5
};

const SHORT = 7200;                         // seconds, the length of the tested sessions

// Digits after the point that carry information. "113.60" in every line has one.
export const digits = texts => texts.reduce((n, s) => Math.max(n, (s.split('.')[1] ?? '').replace(/0+$/, '').length), 0);

// Does series b repeat series a? Each sample is { t: ns as Number, v: degrees, seg }. Only value changes of b count.
export function follow(a, b, digitsA, digitsB) {
  if (digitsB > digitsA) return { reading: 'finer', digits: [digitsA, digitsB] };
  const unit = 10 ** -digitsB, near = (x, y) => {
    const d = Math.abs(x - y);
    return Math.min(d, 360 - d) <= (digitsA > digitsB ? unit / 2 : 0) + 1e-6;
  };
  const changes = [];
  for (let i = 1; i < b.length; i++) if (b[i].seg === b[i - 1].seg && b[i].v !== b[i - 1].v) changes.push(i);

  // Compare every change with the last two source values at this lag. Two, because arrival times jitter.
  function at(lagMs, sameSegment = true) {
    const r = { lagMs, compared: 0, matched: 0, run: 0, end: null, conflict: null };
    let k = 0, run = 0;
    for (const i of changes) {
      const time = b[i].t - lagMs * 1e6;
      while (k < a.length && a[k].t <= time) k++;
      const usable = j => j >= 0 && time - a[j].t <= LIMITS.holdMs * 1e6 && (!sameSegment || a[j].seg === b[i].seg);
      if (!usable(k - 1)) continue;
      r.compared++;
      const j = [k - 1, k - 2].find(j => usable(j) && near(a[j].v, b[i].v));
      if (j === undefined) { run = 0; r.conflict ??= [k - 1, i]; continue; }
      r.matched++;
      if (++run > r.run) { r.run = run; r.end = [j, i]; }
    }
    return r;
  }
  let best = null;
  const score = r => 2 * r.matched - r.compared;
  for (let lag = LIMITS.lagMs[0]; lag <= LIMITS.lagMs[1]; lag += LIMITS.stepMs) {
    const r = at(lag);
    if (!best || score(r) > score(best) || (score(r) === score(best) && Math.abs(lag) < Math.abs(best.lagMs))) best = r;
  }
  const share = r => r.compared ? r.matched / r.compared : 0;
  // The same test with older source values shows how often a match happens on this course by itself.
  const older = LIMITS.olderMs.map(ms => at(best.lagMs + ms, false)).filter(r => r.compared >= LIMITS.minimumChanges).map(share).sort((x, y) => x - y);
  const usual = older.length ? older[older.length >> 1] : null;
  const reading = best.compared < LIMITS.minimumChanges ? 'too-few-changes'
    : share(best) < LIMITS.minimumShare ? 'not-found'
    : usual === null || usual >= LIMITS.steadyShare ? 'too-steady' : 'repeats';
  return { reading, digits: [digitsA, digitsB], changes: changes.length, ...best, share: share(best), olderShare: usual };
}

// A view that was already read can be given with the ids of the series to test.
export async function findRelays(files, view = null, ids = null) {
  view ??= (await analyzeSession({ files })).view;
  const series = view.groups.filter(g => g.meta.kind === 'heading' && (!ids || ids.has(g.meta.id))).map(({ meta, data }) => ({
    id: meta.id, header: meta.header, origin: meta.origin, count: data.length, data, digits: digits(data.map(x => x.body.split(',')[0]))
  }));
  const start = series.reduce((t, s) => s.data[0].t < t ? s.data[0].t : t, series[0]?.data[0].t);
  for (const s of series) s.data = s.data.map(x => ({ t: Number(x.t - start), v: x.v, seg: x.seg, ref: x.ref }));
  const results = [];
  for (const a of series) for (const b of series) if (a !== b) {
    const r = follow(a.data, b.data, a.digits, b.digits), place = p => p && { source: a.data[p[0]].ref, follower: b.data[p[1]].ref };
    results.push({ source: a.id, follower: b.id, ...r, ...('end' in r && { end: place(r.end), conflict: place(r.conflict) }) });
  }
  const seconds = series.length ? Math.max(...series.map(s => s.data.at(-1).t)) / 1e9 : 0, notes = [];
  const found = results.filter(r => r.reading === 'repeats');
  if (found.some(r => r.digits[1] < 2) && seconds < SHORT)
    notes.push('The record is shorter than two hours and the values have one decimal or none. Separate instruments can give this reading here.');
  if (found.some(r => found.some(q => q.source === r.follower && q.follower === r.source)))
    notes.push('Some repeats fit in both directions. The record does not show which device had the value first.');
  return {
    format: 'SECURITE-RELAY/1', limits: LIMITS, seconds, notes,
    files: files.map(f => ({ name: f.name, sha256: createHash('sha256').update(f.bytes).digest('hex') })),
    series: series.map(({ data, ...s }) => s), results
  };
}

const TEXT = {
  repeats: 'repeats the source', 'not-found': 'no repeat found', 'too-few-changes': 'too few changes to tell',
  'too-steady': 'course too steady to tell', finer: 'finer than the source, not testable'
};
await command(import.meta.url, { json: false }, (paths, { json }) => {
  if (!paths.length) throw Error('Usage: node tools/relay.mjs [--json] FILE...');
  findRelays(paths.map(p => ({ name: basename(p), bytes: readFileSync(p) }))).then(r => {
    if (json) return console.log(JSON.stringify(r, null, 1));
    const name = id => { const s = r.series.find(s => s.id === id); return `${id} ${s.header} ${Object.values(s.origin).join(' ')}`; };
    if (r.series.length < 2) console.log('Fewer than two heading series.');
    for (const x of r.results) console.log(`${name(x.follower)} <- ${name(x.source)}: ${TEXT[x.reading]}`
      + (x.compared ? ` (${x.matched} of ${x.compared} changes at ${x.lagMs} ms, older values ${x.olderShare === null ? 'n/a' : Math.round(100 * x.olderShare) + '%'})` : ''));
    for (const n of r.notes) console.log('Check: ' + n);
  }).catch(error => { console.error(error.message); process.exitCode = 1; });
});
