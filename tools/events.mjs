// List what changed in a recording: rudder, steering, engine, thrusters, alarms, turns and speed. See docs/REPORT.md#what-changed.
import { channelScan, compareDecode } from '../core/src/index.mjs';
import { COMPARED, EVENT_TYPES } from './shared.mjs';

// A change is listed from `step`. Values up to `same` apart count as one value, and a new value must stay for `hold` seconds.
// A share is a part of the largest value of that shaft or thruster that three messages in a row reached, so one wrong message does not hide the others.
export const CHANGES = {
  rudder: { step: 5, same: 1, hold: 5 }, 'rudder-order': { step: 5, same: 1, hold: 5 }, course: { step: 5, same: 0.5, hold: 5 },
  heading: { step: 10, same: 2, hold: 15 }, speed: { step: 2, same: 0.5, hold: 60, calm: 10, past: 300 },     // medians of 10 s, because a GPS speed jumps in waves
  rpm: { share: 0.1, step: 5, sameShare: 0.02, same: 1, hold: 10 }, percent: { step: 10, same: 2, hold: 5 },
  past: 60,               // seconds before a change that give the usual value
  answer: 30,             // seconds in which the rudder or the engine room should react to an order
  gap: 10,                // seconds without a message after which the moment of a change is not known well
  repeat: 15,             // the same for the answer of the engine room, which some systems repeat every 10 s only
  side: 90,               // degrees between two headings from which the side of a turn is not known
  before: 600, after: 300 // seconds shown around a chosen moment
};
const NUMBER = /^[+-]?\d+(\.\d+)?$/, num = s => (NUMBER.test(s ?? '') ? Number(s) : NaN);
const turn = (a, b, circular) => (circular ? ((a - b) % 360 + 540) % 360 - 180 : a - b);

// The values in one message as [quantity, part, value, unit]. Positive is starboard and ahead. Words are states, numbers are measured.
// `field` and `letter` are fields whose meaning was not checked against the standard. They are passed on as recorded.
export function readMessage(type, f) {
  const out = [], put = (what, part, value, unit = '') => { if (typeof value === 'string' ? value : Number.isFinite(value)) out.push([what, part, value, unit]); };
  if (type === 'RSA' || type === 'ROR') {
    const what = type === 'RSA' ? 'rudder' : 'rudder-order';
    for (const [i, part] of [[1, ''], [3, 'port']]) if (f[i + 1] === 'A' && Math.abs(num(f[i])) <= 90) put(what, part, num(f[i]), '°');
  } else if (type === 'HTD' && f.length === 18) {
    if (/^[AV]$/.test(f[1])) put('override', '', f[1]);
    if (/^[MSHTR]$/.test(f[4])) put('steering', '', f[4]);
    if (/^[LR]$/.test(f[3]) && num(f[2]) >= 0 && num(f[2]) <= 90) put('rudder-order', '', f[3] === 'L' ? -num(f[2]) : num(f[2]), '°');
    else if (!f[3] && num(f[2]) === 0) put('rudder-order', '', 0, '°');
    if (num(f[10]) >= 0 && num(f[10]) <= 360) put('course', '', num(f[10]), '°');
    for (const [i, what] of [[14, 'rudder-limit'], [15, 'heading-limit'], [16, 'track-limit']]) if (/^[AV]$/.test(f[i])) put(what, '', f[i]);
    if (/^[A-Z]$/.test(f[13])) put('letter', '', f[13]);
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
    put('field', f[1], num(f[6]));
  } else if (type === 'ALR' && /^[AV]$/.test(f[3]) && /^[AV]$/.test(f[4])) put('alarm', f[2] || f[5] || '', f[3] + f[4]);          // without a number the text names the alarm
  else if (type === 'ALF' && f[2] === '1' && /^[ASNOUV]$/.test(f[7])) put('alert', [f[8], f[9], f[10]].join('.'), f[7]);
  return out;
}
const rulesOf = (what, unit, samples) => {
  if (CHANGES[what] && what !== 'rpm') return CHANGES[what];
  if (unit === '%' || unit === '°' || what === 'field') return CHANGES.percent;
  const r = CHANGES.rpm, size = i => Math.abs(samples[Math.min(i, samples.length - 1)].v), top = samples.reduce((n, _, i) => Math.max(n, i && i > samples.length - 3 ? 0 : Math.min(size(i), size(i + 1), size(i + 2))), 0);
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

// One stream of messages. A type that reports several engines, shafts or thrusters in turn is one stream for each.
const UNITS = { RPM: f => f[1] + f[2], PRC: f => (f.length > 8 ? f[8] : f[7]), TRC: f => f[1], TRD: f => f[1], ETL: f => f[2] + f[6] };
export const streamOf = (header, layout, origin, f = []) => JSON.stringify([header, layout, origin, UNITS[header.slice(2)]?.(f) ?? '']);

// Types that carry a measured value in every message. An alarm or a telegraph can be there without one.
const MEASURED = /(GGA|RMC|HDT|THS|RSA|ROR|HTD|RPM|PRC|TRC|TRD)$/;
const reasonOf = (state, bytes) => (state !== 'XOR OK' ? state : compareDecode(String.fromCharCode(...bytes))?.reason ?? 'No valid value');

// Read every message of the types above, and heading and speed from the usable messages of the core. `start` and `end` are those of the recording.
// `arrivals` holds the times of all messages of a stream, with and without a usable value.
export function readLog(files, groups, start = null, end = null) {
  const log = new Map(), arrivals = new Map(), wanted = new RegExp(`^\\$(?!P)[A-Z]{2}(${EVENT_TYPES.join('|')})$`), known = new RegExp(`^\\$(?!P)[A-Z]{2}(${[...COMPARED, ...EVENT_TYPES].join('|')})$`);
  const senders = new Map(), frames = new Map();                      // what every stream sent first, and packets that the core does not read
  let unusable = 0;
  const add = (what, part, unit, header, origin, series, sample, stream = null) => {
    const key = JSON.stringify([what, part, unit, header, origin]);
    if (!log.has(key)) log.set(key, { id: log.size + 1, what, part, unit, header, origin, series, stream, samples: [] });
    log.get(key).samples.push(sample);
  };
  for (const [index, { bytes }] of files.entries()) if (bytes.length) channelScan(bytes, (g, r) => {
    if (g.layout === 'PCAP') frames.set(g.state, (frames.get(g.state) ?? 0) + 1);
    if (!known.test(g.address)) return;
    const [a, z] = r.sentenceRange, f = String.fromCharCode(...bytes.subarray(a, z - 3)).split(','), t = r.logUTCText || r.pcapSeconds ? ns(r) : null, stream = streamOf(g.address.slice(1), g.layout, Object.values(g.origin).join(' '), f);
    if (t !== null) if (arrivals.has(stream)) arrivals.get(stream).push(t); else { arrivals.set(stream, [t]); senders.set(stream, { header: g.address.slice(1), origin: Object.values(g.origin).join(' '), reason: reasonOf(g.state, bytes.subarray(a, z)), ref: { file: index + 1, packet: r.packet || null, line: r.line, range: r.range, sentence: r.sentenceRange } }); }
    if (g.state !== 'XOR OK' || !wanted.test(g.address)) return;
    const values = t === null ? [] : readMessage(g.address.slice(3), f), text = /ALR$/.test(g.address) ? f[5] : /ALF$/.test(g.address) ? f[13] : null;
    if (!values.length) unusable++;
    for (const [what, part, v, unit] of values) add(what, part, unit, g.address.slice(1), Object.values(g.origin).join(' '), null, {
      ns: t, v, ref: { file: index + 1, packet: r.packet || null, line: r.line, range: r.range, sentence: r.sentenceRange }, ...(text !== null && { text, priority: f[0].endsWith('ALF') ? f[6] : '' }), ...(what === 'course' && /^[A-Z]$/.test(f[13]) && { letter: f[13] }) }, stream);
  });
  for (const { meta, data } of groups) for (const x of data) {
    const f = x.body.split(','), speed = meta.header.endsWith('RMC') ? num(f[6]) : NaN, base = { ns: x.t, ref: x.ref }, origin = Object.values(meta.origin).join(' ');
    if (meta.kind === 'heading') add('heading', '', '°', meta.header, origin, meta.id, { ...base, v: x.v });
    else if (speed >= 0) add('speed', '', ' kn', meta.header, origin, meta.id, { ...base, v: speed });
  }
  // Several captures can be given in any order.
  for (const { samples } of log.values()) if (samples.some((s, i) => i && s.ns < samples[i - 1].ns)) samples.sort((a, b) => (a.ns < b.ns ? -1 : a.ns > b.ns ? 1 : 0));
  const list = [...log.values()], zero = list.reduce((n, q) => (n === null || q.samples[0].ns < n ? q.samples[0].ns : n), null), last = list.reduce((n, q) => (q.samples.at(-1).ns > n ? q.samples.at(-1).ns : n), zero);
  for (const q of list) for (const s of q.samples) s.t = Number(s.ns - zero) / 1e9;
  for (const times of arrivals.values()) times.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  // Senders whose messages were all useless. They are in no other list, so nothing else would show that they were there.
  const heard = new Set([...list.map(q => q.stream), ...groups.map(({ meta }) => streamOf(meta.header, meta.layout, Object.values(meta.origin).join(' ')))]);
  const mute = [...senders].filter(([stream, s]) => !heard.has(stream) && MEASURED.test(s.header)).map(([stream, s]) => ({ ...s, count: arrivals.get(stream).length, first: String(arrivals.get(stream)[0]), last: String(arrivals.get(stream).at(-1)) }));
  return { list, unusable, arrivals, mute, frames: [...frames].map(([reason, count]) => ({ reason, count })).sort((x, y) => y.count - x.count), begin: zero === null || start === null ? 0 : Number(start - zero) / 1e9, end: zero === null ? 0 : Number((end ?? last) - zero) / 1e9 };
}

const point = s => ({ ns: String(s.ns), v: s.v, ref: s.ref, ...(s.text && { text: s.text, priority: s.priority }), ...(s.letter && { letter: s.letter }) });
const STATE = new Set(['letter', 'steering', 'override', 'rudder-limit', 'heading-limit', 'track-limit', 'telegraph-order', 'telegraph-answer', 'sub-order', 'sub-answer', 'alarm', 'alert']);

// Degrees between two headings along all messages between them, positive to starboard. Null if the messages do not show the side.
function turned(samples, a, b) {
  let sum = 0;
  for (let i = a + 1; i <= b; i++) {
    const d = turn(samples[i].v, samples[i - 1].v, true);
    if (Math.abs(d) > CHANGES.side || samples[i].t - samples[i - 1].t > CHANGES.gap) return null;
    sum += d;
  }
  return sum;
}

// Did one sender show the order? `find` returns the first message that does, `shows` tests one message. Without 30 s of its messages the answer is not known.
// { seconds } counts from the order, and null means not within 30 s. `since` is the last message before a pause that hides the moment. `unknown` and `replaced` say why nothing can be told.
// `still` is true if the messages before a new order came all the time and none shows the first one.
function reaction({ given, next, end }, q, i, gap, find, shows, hides = true) {
  const { samples } = q, by = q.id, after = s => Number(s.ns - given.ns) / 1e9, window = [];
  for (let k = i + 1; k < samples.length && samples[k].t - given.t <= CHANGES.answer; k++) window.push(samples[k]);
  const hit = find(window);
  if (hit) {
    const before = window[window.indexOf(hit) - 1] ?? samples[i];
    return { seconds: after(hit), by, ...(hides && hit.t - Math.max(before?.t ?? -Infinity, given.t) > gap && { since: Math.max(0, before ? after(before) : 0) }), ...point(hit) };
  }
  let last = given;
  if (next && next.t - given.t <= CHANGES.answer) {
    const until = window.filter(s => s.ns <= next.ns), still = until.length > 0 && [...until, next].every(s => { const close = s.t - last.t <= gap; last = s; return close; });
    return { replaced: Number(next.ns - given.ns) / 1e9, ...(still && { still }), by };
  }
  for (const s of [...window, samples[i + 1 + window.length]].filter(Boolean)) {
    if (s.t - last.t > gap) return { unknown: 'gap', from: after(last), to: after(s), then: shows(s), by };
    if (s.t - given.t >= CHANGES.answer) return { seconds: null, by };
    last = s;
  }
  return end - last.t <= gap && end - given.t < CHANGES.answer ? { unknown: 'end', after: end - given.t, by } : { unknown: 'gap', from: after(last), to: null, by };
}

// The first movement of more than 1 degree in the direction of the order. A rudder that still moves the other way is measured from where it turns back.
// A rudder that stands 5 degrees or more beyond the ordered angle has to come back to it.
function rudderReaction(order, q) {
  const { given, change, next } = order, { same, step } = CHANGES.rudder, i = q.samples.findLastIndex(s => s.ns <= given.ns), base = q.samples[i], asked = Math.sign(change.to.v - change.from.v);
  if (!base || given.t - base.t > CHANGES.gap) return { unknown: 'before', by: q.id };
  const need = change.to.v - base.v, sign = Math.sign(need);
  if (asked * need <= same && Math.abs(need) < step) return { already: true, by: q.id };
  const find = later => {
    let far = base, back = null;
    for (const s of later) {
      if (sign * (s.v - far.v) < 0) { far = s; back = null; } else if (!back && sign * (s.v - far.v) > same) back = s;
      const hit = sign * (s.v - base.v) > same ? (sign * (base.v - far.v) > same ? back : s) : sign * (base.v - far.v) > same && sign * (s.v - far.v) >= step ? back : null;
      if (hit) return !next || hit.ns <= next.ns ? hit : null;
    }
    return null;
  };
  return reaction(order, q, i, CHANGES.gap, find, s => sign * (s.v - base.v) > same);
}

// The same telegraph position in an answer. An answer after the next order of the same position belongs to that order.
function telegraphReaction(order, q, again) {
  const { given, change } = order, i = q.samples.findLastIndex(s => s.ns < given.ns), shows = s => s.v === change.to.v;
  if (i >= 0 && shows(q.samples[i])) return { already: true, by: q.id };
  // A system that sends an answer only once is not silent between two answers.
  return reaction(order, q, i, CHANGES.repeat, later => later.find(s => shows(s) && (!again || s.ns < again.ns)), shows, q.samples.some((s, k) => k && s.v === q.samples[k - 1].v));
}

// The clearest answer comes first. Other senders are listed with it, because they can disagree.
function together(answers) {
  if (!answers.length) return { unknown: 'none' };
  const rank = a => (a.seconds > 0 || a.seconds === 0 ? 0 : a.seconds === null ? 1 : a.already ? 2 : a.replaced === undefined ? 3 : a.still ? 4 : 5), [first, ...rest] = answers.sort((a, b) => rank(a) - rank(b) || (a.seconds ?? 0) - (b.seconds ?? 0));
  const others = first.replaced === undefined ? rest : rest.filter(a => a.still);
  return others.length ? { ...first, others: others.map(({ ns, v, ref, ...a }) => a) } : first;
}

// Does this order belong to one of two rudders? The first field of ROR is the starboard or the single order.
export const namesRudder = (q, list) => q.header.endsWith('ROR') && list.some(x => x.what === q.what && x.part === 'port' && x.header === q.header && x.origin === q.origin);

// The text of an alarm without its numbers, because a distance or a pressure in it can change with every message.
const wording = s => (s.text ?? '').replace(/\d+/g, '#');

// All changes in the order of time.
export function findChanges({ list, unusable, begin = 0, end = Infinity }) {
  const changes = [], orders = [], widest = (samples, a, b) => { let n = 0; for (let i = a + 1; i <= b; i++) n = Math.max(n, samples[i].t - samples[i - 1].t); return n; };
  // The first state counts if it comes clearly later than the recording begins. A sender with a steady longer interval is allowed that.
  const late = samples => {
    const steps = samples.slice(1).map((s, i) => s.t - samples[i].t).sort((a, b) => a - b), usual = steps[steps.length >> 1] * 1.5;
    return samples[0].t - begin > Math.max(CHANGES.gap, steps.length >= 5 && steps[Math.floor(steps.length * 0.9)] <= usual ? usual : 0);
  };
  for (const q of list) {
    const { samples } = q, own = [], put = (change, given) => { changes.push(change); own.push({ q, change, given }); };
    if (STATE.has(q.what)) {
      const alarm = q.what === 'alarm' || q.what === 'alert', idle = q.what.endsWith('limit') ? 'A' : q.what === 'override' ? 'V' : null;
      for (let i = 0; i < samples.length; i++) {
        const before = samples[i - 1], { v } = samples[i];
        // An alarm that is not active when it is first seen is only a device reporting that all is well.
        if (before ? before.v !== v || alarm && /^(A|U$|S$|O$|V$)/.test(v) && (wording(before) !== wording(samples[i]) || before.priority !== samples[i].priority) : alarm ? /^(A|U$|S$|O$|V$)/.test(v) : v !== idle && late(samples)) put({ id: q.id, what: q.what, from: before ? point(before) : null, to: point(samples[i]), gap: null }, samples[i]);
      }
    } else {
      const rules = rulesOf(q.what, q.unit, samples), circular = q.what === 'heading' || q.what === 'course' || q.what === 'field' && samples.every(s => s.v >= 0 && s.v <= 360);
      for (const [a, b] of rules.calm ? calmMovements(samples, rules) : movements(samples, rules, circular)) {
        const gap = widest(samples, a, b);
        // An order counts from the first message that carries it, not from the last one with the old order.
        put({ id: q.id, what: q.what, from: point(samples[a]), to: point(samples[b]), gap: gap > CHANGES.gap ? gap : null, ...(q.what === 'heading' && { turn: turned(samples, a, b) }) }, samples[a + 1]);
      }
    }
    if (q.what === 'rudder-order' || q.what === 'telegraph-order') own.forEach((o, i) => orders.push({ ...o, end, next: own[i + 1]?.given, again: own.slice(i + 1).find(x => x.change.to.v === o.change.to.v)?.given }));
  }
  // ROR with an order for the port rudder names the rudders. A single order and HTD do not, so they are compared with every rudder.
  for (const o of orders) {
    const rudder = o.q.what === 'rudder-order', named = rudder && namesRudder(o.q, list);
    const answers = list.filter(q => (rudder ? q.what === 'rudder' && (!named || q.part === o.q.part) : q.what === 'telegraph-answer' && q.part === o.q.part)).map(q => (rudder ? rudderReaction(o, q) : telegraphReaction(o, q, o.again)));
    if (!rudder || !answers.length || answers.some(a => !a.already)) o.change.answer = together(answers);
  }
  changes.sort((a, b) => (BigInt(a.from?.ns ?? a.to.ns) < BigInt(b.from?.ns ?? b.to.ns) ? -1 : 1));
  return {
    rules: CHANGES, unusable, list: changes,
    quantities: list.map(({ samples, stream, ...q }) => ({ ...q, count: samples.length, first: point(samples[0]), last: point(samples.at(-1)),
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
  const m = /^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d)(:\d\d)?(Z|[+-]\d\d:\d\d)$/.exec(text.trim()), local = m && `${m[1]}T${m[2]}${m[3] ?? ':00'}`, t = m ? Date.parse(local + m[4]) : NaN;
  // JavaScript turns 30 February into 2 March. Such a date is refused.
  if (!Number.isFinite(t) || new Date(Date.parse(local + 'Z')).toISOString().slice(0, 19) !== local) throw Error('Write the time as 2026-03-14T22:16:00Z, or with the offset of the ship as 2026-03-15T01:16:00+03:00.');
  return BigInt(t) * 1000000n;
}
