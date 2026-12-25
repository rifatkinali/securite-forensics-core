// Put the changes from navigation logs on the time line of a network capture, and list what each sign fits. See docs/NETWORK.md#one-time-line.
import { describe } from './report-page.mjs';

export const TIMELINE = {
  answer: 30,        // seconds before a change in which an order or a command is looked for
  step: 2,           // a change began within this many usual intervals after the last message with the old value. One message may be missing
  order: 1.5,        // the same for an order that is a number, such as a rudder order
  pause: 10,         // seconds without a message that count as a pause of a log. An interval of a sender is taken as at most this long
  edge: 2,           // seconds that a log may miss at the edge of the time shown before the page says so
  clock: 2,          // seconds of doubt when both clocks were compared with UTC
  whole: 0.5,        // seconds more when a log notes whole seconds only
  given: 1,          // seconds of doubt when the person gave the difference
  servers: 3, steady: 1 // a time server counts from three answers whose differences stay within one second
};
const ORDERS = { rudder: ['rudder-order'], rpm: ['telegraph-order', 'sub-order', 'lever'], pitch: ['telegraph-order', 'sub-order', 'lever'], thruster: ['thruster-order'] };

// `same`, or the seconds that the capture is ahead of the navigation log.
export function readClock(text) {
  if (text === 'same') return 'same';
  if (!/^[+-]?\d{1,9}(\.\d+)?$/.test(text)) throw Error('Write --clock=same if one computer recorded both, or the seconds that the capture is ahead of the log, such as --clock=+1.5.');
  return Number(text);
}

// Capture time minus log time in seconds, and how sure that is.
function compareClocks(d, nav, given) {
  if (given === 'same') return { kind: 'same', shift: 0, doubt: 0 };
  if (typeof given === 'number') return { kind: 'given', shift: given, doubt: TIMELINE.given };
  const good = d.clocks.filter(c => c.count >= TIMELINE.servers && c.high - c.low <= TIMELINE.steady), missing = [];
  if (!good.length || Math.max(...good.map(c => c.offset)) - Math.min(...good.map(c => c.offset)) > TIMELINE.steady) missing.push('capture');
  if (nav.time.reading === 'none' || nav.time.reading === 'mixed' || nav.time.varies) missing.push('log');
  return missing.length ? { kind: 'unknown', shift: 0, doubt: null, missing } : { kind: 'utc', shift: good[0].offset - nav.time.offset, doubt: TIMELINE.clock, server: good[0].address };
}

// One log, or several. A log may be divided into parts. `source` is the same for all parts of one recording, `given` the entered difference of the clocks.
export const combine = (d, nav, given = null) => combineAll(d, [{ nav, given }]);
export function combineAll(d, logs) {
  const { from, to } = d.moment ?? { from: d.start.t, to: d.end.t }, middle = d.moment?.t ?? (from + to) / 2, seconds = ns => Number(BigInt(ns)) / 1e9, whole = ns => BigInt(ns) % 1000000000n === 0n;
  const parts = logs.map(({ nav, given = null, source = nav }) => {
    const clock = compareClocks(d, nav, given), q = nav.changes.quantities, coarse = q.length > 0 && q.every(x => whole(x.first.ns) && whole(x.last.ns)) && nav.changes.list.every(c => whole(c.to.ns) && (!c.from || whole(c.from.ns))) ? TIMELINE.whole : 0;
    const utc = nav.time.reading === 'none' || nav.time.reading === 'mixed' || nav.time.varies ? null : nav.time.offset;
    return { nav, source, coarse, utc, clock, begin: seconds(nav.start), stop: seconds(nav.end), quantities: new Map(q.map(x => [x.id, x])) };
  }).sort((a, b) => a.begin - b.begin);

  // Parts of one recording share its clock. A part that cannot be compared itself gets the difference of the others when these agree. Another log never does.
  const sources = [...new Set(parts.map(p => p.source))].map(source => {
    const own = parts.filter(p => p.source === source), known = own.filter(p => p.utc !== null), steady = known.length > 0 && Math.max(...known.map(p => p.utc)) - Math.min(...known.map(p => p.utc)) <= TIMELINE.steady;
    if (steady) {
      const away = p => Math.max(0, p.begin - middle, middle - p.stop), near = known.reduce((a, b) => (away(b) < away(a) ? b : a));
      for (const p of own) if (p.utc !== null || p.nav.time.reading === 'none') {
        const carried = p.utc === null;
        p.utc = near.utc;
        if (near.clock.kind === 'utc') p.clock = { ...near.clock, ...(carried && { doubt: near.clock.doubt + TIMELINE.steady, carried }) };
        else if (carried && p.clock.kind === 'unknown') p.clock = { ...p.clock, missing: near.clock.missing };
      }
    }
    for (const p of own) { p.known = p.clock.kind !== 'unknown'; p.shift = p.clock.shift; if (p.known && p.coarse) p.clock = { ...p.clock, doubt: p.clock.doubt + p.coarse, coarse: true }; }
    const files = [...new Map(own.flatMap(p => p.nav.files).map(f => [f.sha256 + f.name, f])).values()];
    return { own, files, name: files.length > 2 ? `${files[0].name} and ${files.length - 1} more` : files.map(f => f.name).join(' and ') };
  });
  // How the time of `b` is moved to compare it with `a`, and how sure that is. Null when it is not known.
  const relate = (a, b) => (a.source === b.source && a.known === b.known && a.clock.shift === b.clock.shift ? { move: 0, doubt: Math.max(a.coarse, b.coarse) } : a.known && b.known ? { move: 0, doubt: Math.max(a.clock.doubt, b.clock.doubt) }
    : a.utc !== null && b.utc !== null ? { move: a.utc + a.clock.shift - b.utc - b.clock.shift, doubt: TIMELINE.clock + Math.max(a.coarse, b.coarse) } : null);

  // The times that a list of parts covers, without the pauses of the recording.
  const covers = own => {
    const found = [];
    for (const p of own) {
      let begin = p.begin + p.shift;
      for (const g of p.nav.silences.filter(g => !g.id).map(g => [seconds(g.from) + p.shift, seconds(g.to) + p.shift]).sort((x, y) => x[0] - y[0])) { found.push([begin, g[0]]); begin = g[1]; }
      found.push([begin, p.stop + p.shift]);
    }
    return found.sort((x, y) => x[0] - y[0]).reduce((list, x) => { const last = list.at(-1); if (last && x[0] - last[1] <= TIMELINE.pause) last[1] = Math.max(last[1], x[1]); else list.push([...x]); return list; }, []);
  };
  const holes = list => {
    const found = [];
    let at = from;
    for (const [a, b] of list) { if (b < from || a > to) continue; if (a - at > TIMELINE.edge) found.push({ from: at, to: a }); at = Math.max(at, b); }
    if (to - at > TIMELINE.edge) found.push({ from: at, to });
    return found;
  };
  for (const s of sources) s.covers = covers(s.own);

  // The changes of all parts. Between two parts of one recording, or two logs with known clocks, the last and the first message are compared.
  parts.sort((a, b) => a.begin + a.shift - b.begin - b.shift);
  const single = sources.length === 1 && parts.every(p => p.nav.files.length === sources[0].files.length), usual = q => Math.min(TIMELINE.pause, q.count > 1 ? (seconds(q.last.ns) - seconds(q.first.ns)) / (q.count - 1) : TIMELINE.pause);
  const place = (p, r) => [single ? p.nav.files.length > 1 && `file ${r.file}` : p.nav.files[r.file - 1].name, r.packet ? `packet ${r.packet}` : `line ${r.line}`].filter(Boolean).join(' '), nameOf = q => [q.what, q.part, q.unit, q.header, q.origin].join('\n');
  const ruleOf = (p, q) => p.nav.changes.rules[q.what === 'rudder' || q.what === 'rudder-order' ? q.what : q.unit === ' rpm' ? 'rpm' : 'percent'];
  const measured = (q, c) => c.from && ('low' in q || c.what === 'heading' || c.what === 'course');
  for (const p of parts) {
    p.words = describe(p.nav, { number: (x, n = 0) => x.toLocaleString('en-GB', { minimumFractionDigits: n, maximumFractionDigits: n }), duration: s => `${Math.round(s)} s`, clock: () => '', oneDay: true, ref: r => place(p, r), name: id => p.nav.series.find(s => s.id === id).header });
    const before = parts.filter(x => x.changes && (x.source === p.source || x.known && p.known) && x.stop + x.shift <= p.begin + p.shift), list = [];
    const last = q => { for (const x of [...before].reverse()) { const old = x.nav.changes.quantities.find(y => nameOf(y) === nameOf(q)); if (old) return { x, old }; } return null; };
    const at = (part, r) => seconds(r.ns) + part.shift, make = (q, c, old, now = p) => {
      const begin = at(old, measured(q, c) ? c.from : c.to), end = at(now, c.to), width = Math.min(end - begin, c.gap ?? Infinity, c.gap ? Infinity : TIMELINE.step * usual(q));
      // A value that moves less than the tolerance between two messages began to move earlier than the change shows.
      const rule = ruleOf(p, q), lead = rule && 'low' in q && c.from && end > begin ? Math.max(rule.same, (rule.sameShare ?? 0) * Math.max(Math.abs(q.low), Math.abs(q.high))) * (end - begin) / Math.abs(c.to.v - c.from.v) : 0;
      return { p, q, c, old, now, begin, end, early: begin - (lead > usual(q) ? lead : 0), until: begin + width, ...(c.gap ? { given: end, late: end } : { given: begin + Math.min(end - begin, usual(q)), late: begin + Math.min(end - begin, TIMELINE.order * usual(q)) }) };
    };
    // An alarm that was active in the part before is not a new one.
    const own = p.nav.changes.list.filter(c => c.from || !last(p.quantities.get(c.id)));
    for (const q of p.nav.changes.quantities) {
      const b = last(q), top = 'low' in q ? Math.max(Math.abs(q.low), Math.abs(q.high), ...(b ? [Math.abs(b.old.low), Math.abs(b.old.high)] : [])) : 0, rule = ruleOf(p, q);
      if (!b || !rule || ['heading', 'course', 'speed'].includes(q.what)) continue;
      const step = at(p, q.first) - at(b.x, b.old.last), gap = step > TIMELINE.pause ? step : null, jump = 'low' in q ? q.first.v - b.old.last.v : 0;
      if (!('low' in q)) { if (q.first.v !== b.old.last.v) list.push(make(q, { id: q.id, what: q.what, from: b.old.last, to: q.first, gap }, b.x)); continue; }
      // The change that ends with the last message before the border, the step over it, and the change that begins with the first message after it are one change if they go the same way.
      const same = c => Math.sign(c.to.v - c.from.v) === Math.sign(jump) || !jump, head = gap ? null : b.x.changes.find(x => x.c.id === b.old.id && x.now === b.x && x.c.to.ns === b.old.last.ns), tail = gap ? null : own.find(c => c.id === q.id && c.from?.ns === q.first.ns);
      const one = head && same(head.c) ? head : null, two = tail && same(tail) && (!one || Math.sign(tail.to.v - tail.from.v) === Math.sign(one.c.to.v - one.c.from.v)) ? tail : null;
      if (!(Math.abs(jump) >= Math.max(rule.step, (rule.share ?? 0) * top) || one && (two || jump) || two && jump)) continue;
      const whole = make(one ? one.q : q, { id: q.id, what: q.what, from: one ? one.c.from : b.old.last, to: two ? two.to : q.first, gap: one?.c.gap || two?.gap ? Math.max(one?.c.gap ?? 0, two?.gap ?? 0) : gap }, one ? one.old : b.x);
      if (one) b.x.changes.splice(b.x.changes.indexOf(one), 1);
      if (two) own.splice(own.indexOf(two), 1);
      list.push(whole);
    }
    // An order may be sent only when it changes. The first one of a log is then the only message.
    for (const q of p.nav.changes.quantities) if (Object.values(ORDERS).flat().includes(q.what) && !last(q) && seconds(q.first.ns) - p.begin > TIMELINE.pause && !own.some(c => c.id === q.id && !c.from)) list.push(make(q, { id: q.id, what: q.what, from: null, to: q.first, gap: null }, p));
    p.changes = [...list, ...own.map(c => make(p.quantities.get(c.id), c, p))];
  }

  // The last order in the 30 s before a change. An order in the doubtful time around its beginning is named, but not called earlier.
  const orderBefore = x => {
    const kinds = ORDERS[x.c.what], holders = sources.filter(s => s.own.some(p => p.nav.changes.quantities.some(q => kinds.includes(q.what))));
    if (!holders.length) return { found: null };
    let lost = false, covered = false;
    const sure = [], close = [];
    for (const s of holders) {
      const related = s.own.map(p => [p, relate(x.p, p)]);
      if (related.some(([, r]) => !r)) lost = true;
      const reach = Math.max(0, ...related.map(([, r]) => r?.doubt ?? 0)), move = related.find(([, r]) => r)?.[1].move ?? 0;
      if (related.every(([, r]) => r) && s.covers.some(([a, b]) => a + move <= x.begin - TIMELINE.answer - reach && b + move >= x.begin)) covered = true;
      for (const [p, r] of related) if (r) for (const o of p.changes) {
        if (!kinds.includes(o.c.what) || !o.c.from && o.begin - p.begin - p.shift <= TIMELINE.pause) continue;     // an order that is already there when the log begins was given at an unknown time
        // An order that is only sent when it changes has a gap before it. It counts from the message with the new value, and that may have moved there in a few steps.
        if (o.given + r.move < x.begin - TIMELINE.answer - r.doubt || o.given - (o.c.gap ? TIMELINE.pause : 0) + r.move > x.until + r.doubt) continue;
        (o.late + r.move + r.doubt <= x.early ? sure : close).push({ seconds: x.begin - o.given - r.move, rank: kinds.indexOf(o.c.what), what: p.words.thing(o.q), text: p.words.change({ ...o.c, answer: undefined }).text });
      }
    }
    const nearest = list => { const { rank, ...o } = list.sort((a, b) => b.seconds - a.seconds || b.rank - a.rank).at(-1); return o; };
    if (sure.length) return { found: true, ...nearest(sure), ...(close.length && { near: nearest(close) }) };
    return close.length ? { found: null, why: 'order', ...nearest(close) } : lost ? { found: null, why: 'clock' } : covered ? { found: false } : { found: null, why: 'log' };
  };
  // The same for commands. Refused commands are only counted. A command to a place that always changes, or one that repeats a value, is named as such.
  const commandBefore = x => {
    if (!x.p.known) return { found: null, why: 'clock' };
    const { doubt } = x.p.clock, seen = d.looked(x.begin - TIMELINE.answer - doubt, x.until + doubt), given = seen.commands.filter(s => s.state !== 'refused'), refused = seen.commands.length - given.length, part = seen.gap && { partly: seen.gap };
    const name = s => ({ seconds: x.begin - s.t, switch: s });
    const own = given.filter(s => s.kind === 'switch'), sure = own.filter(s => s.t + doubt <= x.early).at(-1), close = own.filter(s => s.t + doubt > x.early).at(-1), settings = given.filter(s => s.kind === 'setting'), others = own.length + settings.length - 1 - Boolean(sure && close);
    const more = { ...(others > 0 && { others }), ...part };
    if (sure) return { found: true, ...name(sure), ...(close && { near: name(close) }), ...more };
    if (close) return { found: null, why: 'order', ...name(close), ...more };
    const last = settings.at(-1);
    if (last) return { ...(last.t + doubt <= x.early ? { found: true } : { found: null, why: 'order' }), routine: settings.length, ...name(last), ...part };
    const after = d.looked(x.until + doubt, x.begin + TIMELINE.answer).commands.find(s => s.kind === 'switch' && s.state !== 'refused'), rest = { ...(given.length && { repeats: given.length, last: name(given.at(-1)) }), ...(refused && { refused }), ...(after && { later: name(after) }) };
    return seen.gap ? { found: null, why: seen.gap, ...rest } : { found: false, ...rest };
  };
  const shown = x => x.end >= from && x.begin <= to, rows = parts.flatMap(p => p.changes.filter(shown).map(x => {
    const { what, text } = p.words.change(x.c), row = { t: x.begin, end: x.end, kind: x.c.what, what, text, place: [x.c.from && place(x.old, x.c.from.ref), place(x.now, x.c.to.ref)].filter(Boolean).join(' → '), log: sources.findIndex(s => s.own.includes(p)), known: p.known, order: null, command: null };
    return ORDERS[x.c.what] ? { ...row, order: orderBefore(x), command: commandBefore(x) } : row;
  })).sort((a, b) => b.known - a.known || (a.known ? 0 : a.log - b.log) || a.t - b.t);

  // A rudder, shaft or thruster whose messages end while the log goes on. A change after that is not recorded.
  const ended = sources.flatMap((s, log) => {
    const last = new Map();
    for (const p of s.own) for (const q of p.nav.changes.quantities) if (ORDERS[q.what]) last.set(nameOf(q), { log, known: p.known, what: p.words.thing(q), t: seconds(q.last.ns) + p.shift, limit: Math.max(TIMELINE.pause, 5 * usual(q)) });
    return [...last.values()].filter(x => x.t >= from && x.t + x.limit < to && s.covers.some(([, b]) => b > x.t + x.limit)).map(({ limit, ...x }) => x);
  });
  const reach = s => s.covers.some(([a, b]) => b >= from && a <= to), listed = sources.map(s => {
    const inside = s.own.filter(p => p.stop + p.shift >= from - TIMELINE.answer && p.begin + p.shift <= to), clocks = inside.length ? inside : s.own, worst = clocks.find(p => !p.known) ?? clocks.reduce((a, b) => (b.clock.doubt > a.clock.doubt ? b : a));
    return { name: s.name, ...(s.own.every(p => !p.nav.series.length && !p.quantities.size) && { empty: true }), files: s.files.length, parts: s.own.length, used: inside.length, clock: worst.clock, known: worst.known, covered: reach(s), covers: s.covers.map(([a, b]) => ({ from: a, to: b })), holes: holes(s.covers) };
  });
  const near = listed.filter(s => s.covered), main = near.find(s => !s.known) ?? near[0] ?? listed[0], all = (near.length ? near : listed).flatMap(s => s.covers);
  return { rules: TIMELINE, clock: main.clock, cover: { from: Math.min(...all.map(x => x.from)), to: Math.max(...all.map(x => x.to)) }, covered: near.length > 0, files: sources.flatMap(s => s.files), logs: listed,
    holes: holes(covers(parts.filter(p => p.known))), ended, rows };
}

// What each sign fits: 2 = directly, 1 = only together with something that these recordings do not show, 0 = not. Set before any recording of an event was seen.
// The order is someone on the network, a fault or loss of power, the crew or work on board.
export const SIGNS = {
  unlisted: [2, 0, 2], 'noted-work': [1, 0, 2], 'new-command': [2, 0, 2], 'command-before-change': [2, 1, 2], 'near-change': [2, 2, 2], 'routine-command': [1, 2, 2], 'order-before-change': [1, 1, 2], 'change-alone': [1, 2, 1], alarm: [1, 2, 1],
  silent: [1, 2, 1], 'silent-together': [1, 2, 1], flood: [2, 1, 2], scan: [2, 0, 2], double: [2, 2, 2], cut: [2, 2, 2]
};
export function signsOf(d) {
  const out = [], m = d.moment, put = (sign, data = {}) => out.push({ sign, fits: SIGNS[sign], ...data }), inside = p => !m || p.t >= m.from && p.t <= m.to;
  const early = m ? d.commands.filter(c => c.start <= m.t) : [], unusual = early.filter(c => c.signs.some(s => s !== 'range'));
  const strange = d.ship?.senders.filter(s => ['unlisted', 'reads-only', 'device'].includes(s.status)) ?? [], open = strange.filter(s => s.outsideWork), noted = strange.filter(s => !s.outsideWork);
  if (open.length) put('unlisted', { who: open.map(s => s.address) });
  if (noted.length) put('noted-work', { who: noted.map(s => s.address) });
  const known = unusual.filter(c => !strange.some(s => s.address === c.client));
  if (known.length) put('new-command', { who: [...new Set(known.map(c => c.client))] });
  const moved = (d.timeline?.rows ?? []).filter(r => r.command);
  for (const r of moved) {
    const x = { what: r.what, t: r.t, ...(!r.known && { raw: true }) };
    if (r.command.routine) put('routine-command', x);
    else if (r.command.found) put('command-before-change', x);
    if (r.command.why === 'order' && !r.command.routine || r.order.why === 'order') put('near-change', x);
    if (r.order.found) put('order-before-change', x);
    if (r.command.found === false && r.order.found === false) put('change-alone', x);
  }
  const alarm = (d.timeline?.rows ?? []).find(r => (r.kind === 'alarm' || r.kind === 'alert') && (!m || r.t <= m.t));
  if (alarm) put('alarm', { what: alarm.what, t: alarm.t, ...(!alarm.known && { raw: true }) });
  const floods = d.floods.filter(f => !m || f.last.t >= m.from && f.first.t <= m.to), scans = d.scans.filter(s => !m || s.last.t >= m.from && s.first.t <= m.to), doubles = d.doubles.filter(x => inside(x.macs[1].first));
  for (const s of d.silences) if (inside({ t: s.from })) put(s.devices.length > 1 ? 'silent-together' : 'silent', { who: s.devices.map(x => x.address), t: s.from, ...(s.devices.some(x => x.asked === null) && { asker: true }) });
  if (floods.length) put('flood', { t: floods[0].first.t });
  if (scans.length) put('scan', { who: scans.map(s => s.client) });
  if (doubles.length) put('double', { who: doubles.map(x => x.address) });
  if (d.cuts.some(inside)) put('cut', { t: d.cuts.find(inside).t });
  return out;
}
