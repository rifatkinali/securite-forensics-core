// Put the changes from a navigation log on the time line of a network capture, and list what each sign fits. See docs/NETWORK.md#one-time-line.
import { describe } from './report-page.mjs';

export const TIMELINE = {
  answer: 30,        // seconds before a change in which an order or a command is looked for
  step: 2.5,         // seconds, messages of navigation devices come once in one or two seconds
  clock: 2,          // seconds of doubt when both clocks were compared with UTC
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

export function combine(d, nav, given = null) {
  const clock = compareClocks(d, nav, given), at = ns => Number(BigInt(ns)) / 1e9 + clock.shift, { from, to } = d.moment ?? { from: d.start.t, to: d.end.t };
  const cover = { from: at(nav.start), to: at(nav.end) }, quantities = new Map(nav.changes.quantities.map(q => [q.id, q]));
  const words = describe(nav, { number: (x, n = 0) => x.toLocaleString('en-GB', { minimumFractionDigits: n, maximumFractionDigits: n }), duration: s => `${Math.round(s)} s`, clock: () => '', oneDay: true,
    ref: r => [nav.files.length > 1 && `file ${r.file}`, r.packet ? `packet ${r.packet}` : `line ${r.line}`].filter(Boolean).join(' '), name: id => nav.series.find(s => s.id === id).header });
  const state = c => !c.from || !('low' in quantities.get(c.id) || c.what === 'heading' || c.what === 'course');
  const all = nav.changes.list.map(c => ({ c, begin: at(state(c) ? c.to.ns : c.from.ns), end: at(c.to.ns) }));

  const rows = all.filter(x => x.end >= from && x.begin <= to).map(({ c, begin, end }) => {
    const { what, text, place } = words.change(c), row = { t: begin, end, kind: c.what, what, text, place, order: null, command: null };
    if (!ORDERS[c.what]) return row;
    const until = Math.min(end, begin + TIMELINE.step), orders = [...quantities.values()].filter(q => ORDERS[c.what].includes(q.what));
    const order = all.filter(x => ORDERS[c.what].includes(x.c.what) && x.begin >= begin - TIMELINE.answer && x.begin <= until).at(-1);
    row.order = !orders.length ? { found: null } : order ? { found: true, seconds: Math.max(0, begin - order.begin), what: words.thing(quantities.get(order.c.id)) } : { found: false };
    if (clock.kind === 'unknown') row.command = { found: null, why: 'clock' };
    else {
      const near = d.switches.filter(s => !s.refused && s.t >= begin - TIMELINE.answer - clock.doubt && s.t <= until + clock.doubt).at(-1);
      row.command = near ? { found: true, seconds: Math.max(0, begin - near.t), close: begin - near.t <= Math.max(TIMELINE.step, clock.doubt), switch: near }
        : begin - TIMELINE.answer < d.start.t || begin > d.end.t ? { found: null, why: 'capture' } : { found: false };
    }
    return row;
  }).sort((a, b) => a.t - b.t);
  return { rules: TIMELINE, clock, cover, covered: cover.to >= from && cover.from <= to, files: nav.files, rows };
}

// What each sign fits: 2 = directly, 1 = only together with something that these recordings do not show, 0 = not. Set before any recording of an event was seen.
// The order is someone on the network, a fault or loss of power, the crew or work on board.
export const SIGNS = {
  unlisted: [2, 0, 2], 'noted-work': [1, 0, 2], 'new-command': [2, 0, 2], 'command-before-change': [2, 1, 2], 'order-before-change': [1, 1, 2], 'change-alone': [1, 2, 1], alarm: [1, 2, 1],
  silent: [1, 2, 1], 'silent-together': [1, 2, 1], flood: [2, 1, 2], scan: [2, 0, 2], double: [2, 2, 2], cut: [2, 2, 2]
};
export function signsOf(d) {
  const out = [], m = d.moment, put = (sign, data = {}) => out.push({ sign, fits: SIGNS[sign], ...data }), inside = p => !m || p.t >= m.from && p.t <= m.to;
  const early = m ? d.commands.filter(c => c.start <= m.t) : [], unusual = early.filter(c => c.signs.some(s => s !== 'range'));
  const strange = d.ship?.senders.filter(s => s.status === 'unlisted' || s.status === 'reads-only') ?? [], open = strange.filter(s => s.outsideWork), noted = strange.filter(s => !s.outsideWork);
  if (open.length) put('unlisted', { who: open.map(s => s.address) });
  if (noted.length) put('noted-work', { who: noted.map(s => s.address) });
  const known = unusual.filter(c => !strange.some(s => s.address === c.client));
  if (known.length) put('new-command', { who: [...new Set(known.map(c => c.client))] });
  const moved = (d.timeline?.rows ?? []).filter(r => r.command);
  for (const r of moved) {
    if (r.command.found) put('command-before-change', { what: r.what, t: r.t });
    if (r.order.found) put('order-before-change', { what: r.what, t: r.t });
    if (r.command.found === false && r.order.found === false) put('change-alone', { what: r.what, t: r.t });
  }
  const alarm = (d.timeline?.rows ?? []).find(r => (r.kind === 'alarm' || r.kind === 'alert') && (!m || r.t <= m.t));
  if (alarm) put('alarm', { what: alarm.what, t: alarm.t });
  const floods = d.floods.filter(f => !m || f.last.t >= m.from && f.first.t <= m.to), scans = d.scans.filter(s => !m || s.last.t >= m.from && s.first.t <= m.to), doubles = d.doubles.filter(x => inside(x.macs[1].first));
  for (const s of d.silences) if (inside({ t: s.from })) put(s.devices.length > 1 ? 'silent-together' : 'silent', { who: s.devices.map(x => x.address), t: s.from });
  if (floods.length) put('flood', { t: floods[0].first.t });
  if (scans.length) put('scan', { who: scans.map(s => s.client) });
  if (doubles.length) put('double', { who: doubles.map(x => x.address) });
  if (d.cuts.some(inside)) put('cut', { t: d.cuts.find(inside).t });
  return out;
}
