// SI1/2. Look for one constant lag at which series A and B carry the same field
// strings. The result does not depend on the MC1 pairing window.
export function repeatObservations(view, report) {
  const c = report.comparison;
  if (c === null) return null;
  const SEARCH = 5e9, BIN = 2e7, PROBES = 2000, WORK = 2e7, CANDIDATES = 8, RUN = 60;

  function load(id) {
    const group = view.groups[id - 1];
    if (group?.meta.id !== id) throw Error('Comparison series unavailable in this view.');
    return {header:group.meta.header, data:group.data};
  }
  const [a, b] = c.series.map(load);
  const base = {searchMs:SEARCH / 1e6, comparableFields:a.header.slice(2) === b.header.slice(2)};
  if (!base.comparableFields) return {...base, complete:true, lag:null};

  // Align every sample of the shorter series with the longer one, so a feed that
  // was thinned out by a multiplexer is still tested in full.
  const flip = b.data.length < a.data.length;
  const sparse = flip ? b.data : a.data, dense = flip ? a.data : b.data;
  const sign = flip ? 1 : -1;   // lag = arrival in B - arrival in A
  const zero = sparse[0].t < dense[0].t ? sparse[0].t : dense[0].t;
  const st = sparse.map(x => Number(x.t - zero)), dt = dense.map(x => Number(x.t - zero));
  const value = x => Array.isArray(x.v) ? x.v.join() : x.v;

  const steps = [];
  for (let i = 1; i < dense.length; i++) if (dense[i].seg === dense[i-1].seg) steps.push(dt[i] - dt[i-1]);
  steps.sort((x, y) => x - y);
  const step = steps.length ? steps[steps.length >> 1] : 0;
  const tolerance = Math.min(Math.max(step / 2, 1e6), SEARCH / 2);

  function lowerBound(list, x) {
    let lo = 0, hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid] < x) lo = mid + 1; else hi = mid;
    }
    return lo;
  }

  // 1. Candidate lags come from value changes only. Constant output fits any lag.
  // MC1 segments are more than 10 s apart, so this search never joins two of them.
  const changed = [];
  for (let i = 1; i < sparse.length; i++)
    if (sparse[i].seg === sparse[i-1].seg && value(sparse[i]) !== value(sparse[i-1])) changed.push(i);
  const stride = Math.max(1, changed.length / PROBES);
  const bodies = new Map();
  for (const [j, x] of dense.entries()) {
    if (!bodies.has(x.body)) bodies.set(x.body, []);
    bodies.get(x.body).push(dt[j]);
  }
  const bins = new Map();
  let work = 0;
  for (let p = 0; p < changed.length; p += stride) {
    const i = changed[Math.floor(p)], times = bodies.get(sparse[i].body);
    if (!times) continue;
    let last = null;
    for (let k = lowerBound(times, st[i] - SEARCH); k < times.length && times[k] <= st[i] + SEARCH; k++) {
      if (++work > WORK) return {...base, complete:false, lag:null};
      const bin = Math.round(sign * (st[i] - times[k]) / BIN);
      if (bin === last) continue;
      last = bin;
      bins.set(bin, (bins.get(bin) || 0) + 1);
    }
  }
  const ranked = [...bins.keys()].map(k =>
    [k * BIN, bins.get(k) + (bins.get(k-1) || 0) + (bins.get(k+1) || 0)]);
  ranked.sort((x, y) => y[1] - x[1] || Math.abs(x[0]) - Math.abs(y[0]) || x[0] - y[0]);
  const candidates = [];
  for (const [lag] of ranked) {
    if (candidates.every(x => Math.abs(x - lag) > tolerance / 2)) candidates.push(lag);
    if (candidates.length === CANDIDATES) break;
  }

  // 2. Test each candidate against every sample, including the ones that disagree.
  function align(lag) {
    const out = {lag, same:0, different:0, unaligned:0, changes:0, reproduced:0, run:0,
      first:null, last:null, conflict:null, lags:[]};
    const strings = new Set();
    let previous = null, run = 0, start = null;
    for (let i = 0; i < sparse.length; i++) {
      if (i && sparse[i].seg !== sparse[i-1].seg) { previous = null; run = 0; }
      const target = st[i] - sign * lag, near = lowerBound(dt, target);
      let best = -1, gap = Infinity, tied = false;
      for (let k = near - 1; k <= near; k++) {
        if (k < 0 || k >= dense.length || dense[k].seg !== sparse[i].seg) continue;
        const d = Math.abs(dt[k] - target);
        const outer = dense[k < near ? k - 1 : k + 1];
        const twin = outer && outer.t === dense[k].t && outer.body !== dense[k].body;
        if (d < gap) { best = k; gap = d; tied = Boolean(twin); }
        else if (d === gap && dense[k].body !== dense[best].body) tied = true;
      }
      if (best < 0 || gap > tolerance || tied) { out.unaligned++; previous = null; run = 0; continue; }
      const same = sparse[i].body === dense[best].body, now = {i, j:best, same};
      if (same) {
        out.same++; strings.add(sparse[i].body);
        out.lags.push(sign * (st[i] - dt[best]));
      } else out.different++;
      if (previous && value(sparse[i]) !== value(sparse[i-1])) {
        out.changes++;
        if (same && previous.same) {
          out.reproduced++;
          if (!run++) start = previous;
          if (run > out.run) { out.run = run; out.first = start; out.last = now; }
        }
      }
      if (!same) { run = 0; out.conflict ??= now; }
      previous = now;
    }
    out.strings = strings.size;
    out.lags.sort((x, y) => x - y);
    return out;
  }
  // A long unbroken run outranks scattered coincidences. It can be a feed that was
  // forwarded for only part of the session, for example after a sensor changeover.
  function better(x, y) {
    if (!y || (x.run >= RUN) !== (y.run >= RUN)) return !y || x.run >= RUN;
    const d = x.same - x.different - (y.same - y.different);
    return d > 0 || (d === 0 && Math.abs(x.lag) < Math.abs(y.lag));
  }
  let best = null;
  for (const lag of candidates) {
    const first = align(lag);
    if (better(first, best)) best = first;
    if (!first.lags.length) continue;
    const centre = first.lags[first.lags.length >> 1];
    if (centre === lag || Math.abs(centre) > SEARCH) continue;
    const second = align(centre);
    if (better(second, best)) best = second;
  }
  const valueChanges = changed.length;
  if (!best || !best.same) return {...base, complete:true, tested:sparse.length, valueChanges, lag:null};

  const ref = x => ({...x.ref, tNs:String(x.t), seg:x.seg, flow:x.origin.flow || null});
  const pair = x => x && (flip ? {left:ref(dense[x.j]), right:ref(sparse[x.i])} :
    {left:ref(sparse[x.i]), right:ref(dense[x.j])});
  const ms = x => Math.round(x) / 1e6;
  return {
    ...base, complete:true, tested:sparse.length, testedSeries:c.series[flip ? 1 : 0], valueChanges,
    lag:{medianMs:ms(best.lags[best.lags.length >> 1]), minMs:ms(best.lags[0]), maxMs:ms(best.lags.at(-1)), toleranceMs:ms(tolerance)},
    same:best.same, different:best.different, unaligned:best.unaligned, distinctStrings:best.strings,
    changes:{compared:best.changes, reproduced:best.reproduced, longestRun:best.run},
    examples:{first:pair(best.first), last:pair(best.last), different:pair(best.conflict)}
  };
}
