import {matchingLimitNs} from '../temporal/tolerances.mjs';
import {separation} from './geometry.mjs';

// Compare observed arrivals. The caller has already defined two disjoint paths
// and assigned shared continuity segments. Wall times stay in integer ns.
export function comparePairs(left, right, windowMs) {
  const limit = matchingLimitNs(windowMs);
  let unit = '';

  function ordered(samples) {
    if (!Array.isArray(samples) || samples.length > 250000)
      throw RangeError('Each series must be an array of up to 250,000 samples.');
    const order = [];
    for (let i = 0; i < samples.length; i++) {
      const sample = samples[i];
      if (!sample || !Number.isSafeInteger(sample.seg) || typeof sample.t !== 'bigint' ||
          typeof sample.body !== 'string' || !/^[ -~]+$/.test(sample.body))
        throw TypeError('Invalid comparison sample.');
      const v = sample.v, kind = Array.isArray(v) ? 'm' : 'deg';
      if (kind === 'm') {
        if (v.length !== 2 || !Number.isFinite(v[0]) || !Number.isFinite(v[1]) ||
            Math.abs(v[0]) > 90 || Math.abs(v[1]) > 180)
          throw RangeError('Invalid coordinate pair.');
      } else if (!Number.isFinite(v) || v < 0 || v >= 360) {
        throw RangeError('Invalid true heading.');
      }
      if (unit && unit !== kind) throw TypeError('Select two series of the same quantity.');
      unit = kind;
      order.push(i);
    }
    return order.sort((i, j) => {
      const a = samples[i], b = samples[j];
      return a.seg - b.seg || (a.t < b.t ? -1 : a.t > b.t ? 1 : i - j);
    });
  }
  const ls = ordered(left), rs = ordered(right);
  const NO_PEER = -1, OUTSIDE = -2, TIE = -3;
  const abs = d => d < 0n ? -d : d;

  // A moving lower bound gives the nearest candidates on either side.
  // Equal distances and repeated timestamps both preclude unique selection.
  function nearest(a, order, b, other) {
    const chosen = new Int32Array(a.length);
    let j = 0;
    for (const i of order) {
      const {t, seg} = a[i];
      while (j < other.length) {
        const p = b[other[j]];
        if (p.seg > seg || (p.seg === seg && p.t >= t)) break;
        j++;
      }
      let best = NO_PEER, gap = null, tied = false;
      for (let k = Math.max(0, j-1); k <= j && k < other.length; k++) {
        const p = b[other[k]];
        if (p.seg !== seg) continue;
        const d = abs(p.t - t);
        if (gap === null || d < gap) {
          best = other[k];
          gap = d;
          const adjacent = b[other[k < j ? k-1 : k+1]];
          tied = Boolean(adjacent && adjacent.seg === seg && adjacent.t === p.t);
        } else if (d === gap) tied = true;
      }
      chosen[i] = gap === null ? NO_PEER : gap > limit ? OUTSIDE : tied ? TIE : best;
    }
    return chosen;
  }
  const lr = nearest(left, ls, right, rs), rl = nearest(right, rs, left, ls);

  function exclusions(forward, reverse) {
    const c = {noPeer:0, outside:0, tie:0, reverseTie:0, nonMutual:0};
    for (let i = 0; i < forward.length; i++) {
      const j = forward[i];
      if (j === NO_PEER) c.noPeer++;
      else if (j === OUTSIDE) c.outside++;
      else if (j === TIE) c.tie++;
      else if (reverse[j] === TIE) c.reverseTie++;
      else if (reverse[j] !== i) c.nonMutual++;
    }
    return c;
  }

  function stats(values) {
    if (!values.length) return [];
    values.sort((x, y) => x - y);
    const n = values.length, mid = Math.floor(n / 2);
    return [values[0], n % 2 ? values[mid] : (values[mid-1] + values[mid]) / 2, values[n-1]];
  }

  const pairs = [], deltas = [], distances = [];
  let identical = 0;
  for (const l of ls) {
    const r = lr[l];
    if (r < 0 || rl[r] !== l) continue;
    const a = left[l], b = right[r];
    const delta = abs(a.t - b.t), distance = separation(a.v, b.v, unit);
    const same = a.body === b.body;
    if (same) identical++;
    deltas.push(Number(delta)); // At most 5,000,000,000 ns after the window check.
    distances.push(distance);
    pairs.push({l, r, deltaNs:String(delta), distance, identical:same});
  }
  pairs.sort((x, y) => {
    const a = left[x.l], b = left[y.l];
    return a.t < b.t ? -1 : a.t > b.t ? 1 : a.seg - b.seg;
  });
  return {
    left:left.length, right:right.length, matched:pairs.length, identical, unit,
    distance:stats(distances), deltaMs:stats(deltas).map(d => d / 1e6),
    unmatchedLeft:exclusions(lr, rl), unmatchedRight:exclusions(rl, lr), pairs
  };
}
