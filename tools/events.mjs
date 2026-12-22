// List what changed in a recording: rudder, steering, engine, thrusters, alarms, turns and speed. See docs/REPORT.md#what-changed.
import { channelScan } from '../core/src/index.mjs';
import { EVENT_TYPES } from './shared.mjs';

// A change is listed from `step`. Values up to `same` apart count as one value, and a new value must stay for `hold` seconds.
// A share is a part of the largest value of that shaft or thruster in the recording.
export const CHANGES = {
  rudder: { step: 5, same: 1, hold: 5 }, 'rudder-order': { step: 5, same: 1, hold: 5 }, course: { step: 5, same: 0.5, hold: 5 },
  heading: { step: 10, same: 2, hold: 15 }, speed: { step: 2, same: 0.5, hold: 60, calm: 10, past: 300 },     // medians of 10 s, because a GPS speed jumps in waves
  rpm: { share: 0.1, step: 5, sameShare: 0.02, same: 1, hold: 10 }, percent: { step: 10, same: 2, hold: 5 },
  past: 60,               // seconds before a change that give the usual value
  answer: 30,             // seconds in which the rudder or the engine room should react to an order
  gap: 10,                // seconds without a message after which the moment of a change is not known well
  before: 600, after: 300 // seconds shown around a chosen moment
};
const NUMBER = /^[+-]?\d+(\.\d+)?$/, num = s => (NUMBER.test(s ?? '') ? Number(s) : NaN);
const turn = (a, b, circular) => (circular ? ((a - b) % 360 + 540) % 360 - 180 : a - b);

// The values in one message as [quantity, part, value, unit]. Positive is starboard and ahead. Words are states, numbers are measured.
export function readMessage(type, f) {
  const out = [], put = (what, part, value, unit = '') => { if (typeof value === 'string' ? value : Number.isFinite(value)) out.push([what, part, value, unit]); };
  if (type === 'RSA' || type === 'ROR') {
    const what = type === 'RSA' ? 'rudder' : 'rudder-order';
    for (const [i, part] of [[1, ''], [3, 'port']]) if (f[i + 1] === 'A' && Math.abs(num(f[i])) <= 90) put(what, part, num(f[i]), '°');
  } else if (type === 'HTD' && f.length === 18) {
    if (/^[AV]$/.test(f[1])) put('override', '', f[1]);
    if (/^[MSHTR]$/.test(f[4])) put('steering', '', f[4]);
    if (/^[LR]$/.test(f[3]) && num(f[2]) >= 0 && num(f[2]) <= 90) put('rudder-order', '', f[3] === 'L' ? -num(f[2]) : num(f[2]), '°');
    if (num(f[10]) >= 0 && num(f[10]) <= 360) put('course', '', num(f[10]), '°');
    for (const [i, what] of [[14, 'rudder-limit'], [15, 'heading-limit'], [16, 'track-limit']]) if (/^[AV]$/.test(f[i])) put(what, '', f[i]);
  } else if (type === 'ETL' && /^[OA]$/.test(f[2])) {
    if (/^(0[0-5]|1[1-5])$/.test(f[3])) put(f[2] === 'O' ? 'telegraph-order' : 'telegraph-answer', f[6] ?? '', f[3]);
    if (/^[234]0$/.test(f[4])) put(f[2] === 'O' ? 'sub-order' : 'sub-answer', f[6] ?? '', f[4]);
  } else if (type === 'RPM' && f[5] === 'A') {
    put('rpm', (f[1] === 'E' ? 'engine ' : 'shaft ') + f[2], num(f[3]), ' rpm');
    put('pitch', (f[1] === 'E' ? 'engine ' : 'shaft ') + f[2], num(f[4]), '%');
  } else if (type === 'PRC' && f[2] === 'A') put('lever', f.length > 8 ? f[8] : f[7] ?? '', num(f[1]), '%');
  else if (type === 'TRC' || type === 'TRD') {
    const what = type === 'TRC' ? 'thruster-order' : 'thruster';
    if (/^[PR]$/.test(f[3])) put(what, `${f[1]} speed`, num(f[2]), f[3] === 'P' ? '%' : ' rpm');
    if (/^[PD]$/.test(f[5])) put(what, `${f[1]} pitch`, num(f[4]), f[5] === 'P' ? '%' : '°');
  } else if (type === 'ALR' && /^[AV]$/.test(f[3]) && /^[AV]$/.test(f[4])) put('alarm', f[2], f[3] + f[4]);
  else if (type === 'ALF' && f[2] === '1' && /^[ASNOUV]$/.test(f[7])) put('alert', [f[8], f[9], f[10]].join('.'), f[7]);
  return out;
}
const rulesOf = (what, unit, samples) => {
  if (CHANGES[what] && what !== 'rpm') return CHANGES[what];
  if (unit === '%' || unit === '°') return CHANGES.percent;
  const r = CHANGES.rpm, top = samples.reduce((n, s) => Math.max(n, Math.abs(s.v)), 0);
  return { step: Math.max(r.step, r.share * top), same: Math.max(r.same, r.sameShare * top), hold: r.hold };
};

// Find the changes of a measured value. Samples are { t: seconds, v, ref }. Returns the index before and after each change.
export function movements(samples, { step, same, hold, past: before = CHANGES.past }, circular = false) {
  const found = [], off = (a, b) => turn(samples[a].v, samples[b].v, circular);
  let level = 0;
  for (let i = 1; i < samples.length; i++) {
    if (Math.abs(off(i, level)) < step) continue;
    const sign = Math.sign(off(i, level));
    let top = i, flat = i, end = null;
    for (let j = i; end === null && j < samples.length; j++) {
      if (sign * off(j, top) > 0) top = j;
      if (sign * off(top, j) > same) { end = top; break; }           // it turned back
      if (Math.abs(off(j, flat)) > same) flat = j;
      if (samples[j].t - samples[flat].t >= hold) end = flat;
    }
    end ??= top;
    // The change begins where the value leaves what it was in the time before. In a slow turn this goes back step by step.
    let first = i, usual;
    const away = k => Math.abs(turn(samples[k].v, usual, circular)) > same;
    do {
      const past = [];
      for (let k = first - 1; k >= level && (past.length < 1 || samples[first].t - samples[k].t <= before); k--) past.push(off(k, level));
      usual = samples[level].v + past.sort((a, b) => a - b)[past.length >> 1];
      if (!away(first)) break;
      do first--; while (first > level && away(first));
    } while (first > level);
    // A slow drift has no clear beginning. It is counted from the last message with the old value.
    if (sign * off(end, first) < step - same) for (usual = samples[level].v, first = i - 1; first > level && away(first);) first--;
    found.push([first, end]);
    level = end;
    i = end;
  }
  return found;
}

// The same on medians of short parts. The place is then looked up in all messages between the parts.
function calmMovements(samples, rules) {
  const parts = [];
  for (let i = 0; i < samples.length;) {
    const k = Math.floor(samples[i].t / rules.calm), part = [];
    while (i < samples.length && Math.floor(samples[i].t / rules.calm) === k) part.push(i++);
    parts.push(part.sort((a, b) => samples[a].v - samples[b].v || a - b)[part.length >> 1]);
  }
  return movements(parts.map(i => samples[i]), rules).map(([a, b]) => {
    const near = (i, v) => Math.abs(samples[i].v - v) <= rules.same / 2;
    let first = parts[a + 1], last = parts[b - 1];
    while (first > parts[a] && !near(first, samples[parts[a]].v)) first--;
    while (last < parts[b] && !near(last, samples[parts[b]].v)) last++;
    return first < last ? [first, last] : [parts[a], parts[b]];
  });
}

const ns = r => {
  const [seconds, part = ''] = r.logUTCText ? [Date.parse(r.logUTCText.slice(0, 19) + 'Z') / 1000, r.logUTCText.slice(20, -1)] : String(r.pcapSeconds).split('.');
  return Number.isFinite(+seconds) ? BigInt(seconds) * 1000000000n + BigInt(part.padEnd(9, '0')) : null;
};

// Read every message of the types above, and heading and speed from the usable messages of the core.
export function readLog(files, groups) {
  const log = new Map(), wanted = new RegExp(`^\\$(?!P)[A-Z]{2}(${EVENT_TYPES.join('|')})$`);
  let unusable = 0;
  const add = (what, part, unit, header, origin, series, sample) => {
    const key = JSON.stringify([what, part, unit, header, origin]);
    if (!log.has(key)) log.set(key, { id: log.size + 1, what, part, unit, header, origin, series, samples: [] });
    log.get(key).samples.push(sample);
  };
  for (const [index, { bytes }] of files.entries()) if (bytes.length) channelScan(bytes, (g, r) => {
    if (g.state !== 'XOR OK' || !wanted.test(g.address)) return;
    const [a, z] = r.sentenceRange, f = String.fromCharCode(...bytes.subarray(a, z - 3)).split(','), t = r.logUTCText || r.pcapSeconds ? ns(r) : null;
    const values = t === null ? [] : readMessage(g.address.slice(3), f), text = /ALR$/.test(g.address) ? f[5] : /ALF$/.test(g.address) ? f[13] : null;
    if (!values.length) unusable++;
    for (const [what, part, v, unit] of values) add(what, part, unit, g.address.slice(1), Object.values(g.origin).join(' '), null, {
      ns: t, v, ref: { file: index + 1, packet: r.packet || null, line: r.line, range: r.range, sentence: r.sentenceRange }, ...(text !== null && { text, priority: f[0].endsWith('ALF') ? f[6] : '' }) });
  });
  for (const { meta, data } of groups) for (const x of data) {
    const f = x.body.split(','), speed = meta.header.endsWith('RMC') ? num(f[6]) : NaN, base = { ns: x.t, ref: x.ref }, origin = Object.values(meta.origin).join(' ');
    if (meta.kind === 'heading') add('heading', '', '°', meta.header, origin, meta.id, { ...base, v: x.v });
    else if (speed >= 0) add('speed', '', ' kn', meta.header, origin, meta.id, { ...base, v: speed });
  }
  const list = [...log.values()], start = list.reduce((n, q) => (n === null || q.samples[0].ns < n ? q.samples[0].ns : n), null);
  for (const q of list) for (const s of q.samples) s.t = Number(s.ns - start) / 1e9;
  return { list, unusable };
}

const point = s => ({ ns: String(s.ns), v: s.v, ref: s.ref, ...(s.text && { text: s.text, priority: s.priority }) });
const STATE = new Set(['steering', 'override', 'rudder-limit', 'heading-limit', 'track-limit', 'telegraph-order', 'telegraph-answer', 'sub-order', 'sub-answer', 'alarm', 'alert']);

// All changes in the order of time.
export function findChanges({ list, unusable }) {
  const changes = [], widest = (samples, a, b) => { let n = 0; for (let i = a + 1; i <= b; i++) n = Math.max(n, samples[i].t - samples[i - 1].t); return n; };
  for (const q of list) {
    const { samples } = q;
    if (STATE.has(q.what)) {
      const alarm = q.what === 'alarm' || q.what === 'alert';
      for (let i = alarm ? 0 : 1; i < samples.length; i++) {
        const before = samples[i - 1];
        // An alarm that is not active when it is first seen is only a device reporting that all is well.
        if (before ? before.v !== samples[i].v : /^(A|U$|S$|O$|V$)/.test(samples[i].v)) changes.push({ id: q.id, what: q.what, from: before ? point(before) : null, to: point(samples[i]), gap: null });
      }
    } else {
      const rules = rulesOf(q.what, q.unit, samples), found = rules.calm ? calmMovements(samples, rules) : movements(samples, rules, q.what === 'heading' || q.what === 'course');
      for (const [a, b] of found) {
        const gap = widest(samples, a, b);
        changes.push({ id: q.id, what: q.what, from: point(samples[a]), to: point(samples[b]), gap: gap > CHANGES.gap ? gap : null });
      }
    }
  }
  // The first reaction to an order, taken from the sender with the most messages.
  const rudder = list.filter(q => q.what === 'rudder' && !q.part).sort((a, b) => b.samples.length - a.samples.length)[0], seconds = s => Number(s) / 1e9;
  for (const c of changes) {
    // The rudder order: the first message that carries the new order, not the last one with the old order.
    const q = list[c.id - 1], start = q.samples.findIndex(s => String(s.ns) === c.from?.ns) + 1, given = q.samples[start];
    if (c.what === 'rudder-order' && rudder) {
      const sign = Math.sign(c.to.v - c.from.v), i = rudder.samples.findLastIndex(s => s.ns <= given.ns), base = rudder.samples[i];
      if (!base || given.t - base.t > CHANGES.gap || sign * (c.to.v - base.v) <= CHANGES.rudder.same) continue;     // unknown, or already there
      const later = rudder.samples.slice(i + 1).find(s => s.t - given.t > CHANGES.answer || sign * (s.v - base.v) > CHANGES.rudder.same);
      if (!later) continue;                                                                    // the recording ends first
      c.answer = later.t - given.t > CHANGES.answer ? { seconds: null, by: rudder.id } : { seconds: seconds(later.ns - given.ns), by: rudder.id, ...point(later) };
    }
    if (c.what === 'telegraph-order') {
      const reply = list.find(r => r.what === 'telegraph-answer' && r.part === q.part), later = reply?.samples.find(s => s.ns >= BigInt(c.to.ns) && s.v === c.to.v);
      if (reply && reply.samples.at(-1).ns >= BigInt(c.to.ns)) c.answer = later && seconds(later.ns - BigInt(c.to.ns)) <= CHANGES.answer
        ? { seconds: seconds(later.ns - BigInt(c.to.ns)), by: reply.id, ...point(later) } : { seconds: null, by: reply.id };
    }
  }
  changes.sort((a, b) => (BigInt(a.from?.ns ?? a.to.ns) < BigInt(b.from?.ns ?? b.to.ns) ? -1 : 1));
  return {
    rules: CHANGES, unusable, list: changes,
    quantities: list.map(({ samples, ...q }) => ({ ...q, count: samples.length, first: point(samples[0]), last: point(samples.at(-1)),
      ...(!STATE.has(q.what) && q.what !== 'heading' && q.what !== 'course' && { low: samples.reduce((n, s) => Math.min(n, s.v), Infinity), high: samples.reduce((n, s) => Math.max(n, s.v), -Infinity) }) }))
  };
}

// What every sender last said before a moment. `at` is recorder time in nanoseconds since 1970.
export function stateAt({ list }, at, start, end) {
  if (at < start || at > end) throw Error('The chosen time is outside the recording.');
  const second = 1000000000n, from = at - BigInt(CHANGES.before) * second, to = at + BigInt(CHANGES.after) * second;
  return {
    at: String(at), from: String(from < start ? start : from), to: String(to > end ? end : to),
    state: list.map(q => ({ q, s: q.samples.findLast(s => s.ns <= at) })).filter(x => x.s).map(({ q, s }) => ({ id: q.id, ...point(s), age: Number(at - s.ns) / 1e9 }))
  };
}

// Read `2026-03-14T22:16:00Z` or `2026-03-15T01:16+03:00`. The offset must be given.
export function readMoment(text) {
  const m = /^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d)(:\d\d)?(Z|[+-]\d\d:\d\d)$/.exec(text.trim()), t = m ? Date.parse(`${m[1]}T${m[2]}${m[3] ?? ':00'}${m[4]}`) : NaN;
  if (!Number.isFinite(t)) throw Error('Write the time as 2026-03-14T22:16:00Z, or with the offset of the ship as 2026-03-15T01:16:00+03:00.');
  return BigInt(t) * 1000000n;
}
