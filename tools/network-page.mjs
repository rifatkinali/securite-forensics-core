// Turn the data of network.mjs into one page. It says what the network carried, not whether someone attacked.
import { STYLE, escape } from './report-page.mjs';
import { grave, nameOf, wordsOf } from './s7.mjs';
import { VERSION } from './shared.mjs';
import { meaningOf } from './ship.mjs';
import { signsOf } from './timeline.mjs';

const CODES = { 5: 'switch an output', 6: 'set a register', 15: 'switch outputs', 16: 'set registers', 21: 'write a file record', 22: 'change bits of a register', 23: 'read and set registers', 90: 'maker-specific command 90, used by some makers for programs and stop', 43: 'read or write through CANopen' };
const SIGNS = { sender: 'sender gave no command before', target: 'first command to this place', kind: 'first message of this kind', place: 'first command of this computer to this place', accepted: 'accepted for the first time, refused before', value: 'value not sent before', rate: 'far more often than before', range: 'outside its earlier range' };
const TITLE = 'Commands on the ship network';
const LIMITS = ['It does not say whether the cause was an attack or a fault. A technician at work looks like an intruder, and an intruder on the usual computer looks like the crew.',
  'It shows only what passed the place where the network was recorded. A command by a local panel, a cable, a USB stick or a program already inside the device does not appear here.',
  'Of control messages only Modbus TCP on its usual port 502 and the older S7 of Siemens on port 102 are read. Encrypted traffic and the newer S7 are counted as connections and not opened.',
  'What a register does is known to the yard and the maker of the device. The numbers of Modbus registers here are the addresses inside the message, which start at 0. Many lists start at 1. Places in a Siemens controller have the names of its own program, such as DB1.DBX0.3.',
  'An address names a place in the network. It does not prove which computer or person sent the message.'];
const FITS = ['Someone on the network', 'A fault or loss of power', 'The crew or work on board'];
// Only a device that was asked before can stop answering. Of any other computer it is only known that it sent nothing.
const halt = asker => (asker ? 'stopped sending' : 'stopped answering'), asker = s => s.devices.some(x => x.asked === null);
const FACTS = {
  unlisted: x => `${x.who} gave commands and may not do so according to the list of the ship. No work is noted for this time`, 'noted-work': x => `${x.who} gave commands and may not do so according to the list, but work is noted for this time`,
  'new-command': x => `${x.who} gave a command that is new in this recording`, 'command-before-change': x => `A command was seen shortly before this change: ${x.what}, ${x.time}`,
  'near-change': x => `A command or an order came at about the same time as this change, and which came first is not known: ${x.what}, ${x.time}`, 'routine-command': x => `Of all commands only some to places that always change were seen shortly before or at this change: ${x.what}, ${x.time}`,
  'order-before-change': x => `An order was recorded shortly before this change: ${x.what}, ${x.time}`, 'change-alone': x => `Neither an order nor a command that changes a value was recorded before this change: ${x.what}, ${x.time}`,
  alarm: x => (x.raw ? `An alarm was recorded: ${x.what}, ${x.time}. Whether it came before the event is not known` : `An alarm was recorded before the event: ${x.what}, ${x.time}`), silent: x => `${x.who} ${halt(x.asker)} at ${x.time}`, 'silent-together': x => `Several devices ${halt(x.asker)} together at ${x.time}: ${x.who}`,
  flood: x => `Many new addresses appeared from ${x.time}`, scan: x => `${x.who} tried many devices or ports`, double: x => `Two network cards claimed the address ${x.who}`, cut: x => `A connection to a control device was cut at ${x.time}`
};
const NEXT = {
  new: ['Ask the maker of the device or the yard what the listed registers do.', 'Find out which computer had the listed address at that time, and who used it. Ask about service work and remote support.', 'Keep that computer, the control device and its memory as they are. Let a specialist copy them before anyone updates or restarts them.'],
  usual: ['Compare the time of the stop with the alarm list and the log of the power management.', 'Let the maker check the device and its supply. Keep it as it is until then.', 'If doubt remains, let a specialist check the computer that gives the usual commands. An intruder there would not show here.'],
  odd: ['Find out which computers had the listed addresses, and who used them. Ask about service work and remote support.', 'Ask what the stopped device reports about its connections. A cut connection can look like a fault of the device.', 'Keep the devices and computers as they are. Let a specialist copy them before anyone updates or restarts them.'],
  other: ['Compare the time of the stop with the alarm list and the log of the power management.', 'Ask where in the network the recording was made, and whether the device can also be controlled from elsewhere.', 'Keep the control device as it is until the maker has checked it.']
};

const pad = n => String(n).padStart(2, '0'), number = n => n.toLocaleString('en-US'), plural = (n, one, many = one + 's') => `${n === 1 ? 'one' : number(n)} ${n === 1 ? one : many}`;
const day = t => new Date(Math.floor(t) * 1000).toISOString().slice(0, 10);
const long = s => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), r = s % 60; return [h && `${h} h`, m && `${m} min`, (r || !(h || m)) && `${r} s`].filter(Boolean).join(' '); };

export function renderNetwork(d) {
  const several = day(d.start.t) !== day(d.end.t), m = d.moment;
  const time = (t, fine = false) => { const x = new Date(Math.floor(t * 1000)).toISOString(); return (several ? x.slice(0, 10) + ' ' : '') + x.slice(11, fine ? 23 : 19); };
  const place = p => `${d.files.length > 1 ? `file ${p.file} ` : ''}packet ${p.packet}`;
  const table = (heads, rows, right = [], widths = null) => `${widths ? '<p class="small slide">Slide the table sideways to see all columns.</p>' : ''}<div class="wide"><table${widths ? ' style="table-layout:fixed;min-width:760px"' : ''}>${widths ? `<colgroup>${widths.map(w => `<col style="width:${w}%">`).join('')}</colgroup>` : ''}<thead><tr>${heads.map((h, i) => `<th${right.includes(i) ? ' class="n"' : ''}>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td${right.includes(i) ? ' class="n"' : ''}>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  const some = (list, n, row) => [...list.slice(0, n).map(row)], more = (list, n) => (list.length > n ? `<p class="small">${number(list.length - n)} more in the data (--json).</p>` : '');
  const list = a => { const u = [...new Set(a)]; return escape(u.slice(0, 5).join(', ')) + (u.length > 5 ? ` and ${u.length - 5} more` : ''); };

  const names = new Map([...(d.ship?.devices ?? []), ...(d.ship?.computers ?? [])].map(x => [x.address, x.name])), called = a => (names.has(a) ? `${escape(names.get(a))} (${escape(a)})` : escape(a)), meanings = new Map((d.ship?.places ?? []).map(p => [p.key, p.name]));
  const units = new Map(d.devices.map(x => [x.address, x.units])), upTo = c => Array.from({ length: Math.min(c.count ?? 1, 64) }, (_, k) => k);
  const meaning = (c, keys = upTo(c)) => c.s7 ? keys.map(k => meanings.get(`${c.server} s7 ${nameOf(c.s7, k)}`)).filter(Boolean).slice(0, 3).map(escape).join(', ') : (c.table === 'coil' || c.table === 'register') && c.address !== null ? keys.map(k => meaningOf(meanings, units.get(c.server) ?? [], c.server, c.unit, c.table, c.address + k)).filter(Boolean).slice(0, 3).map(escape).join(', ') : '';

  const state = (x, table) => (x === null ? '?' : table === 'coil' || table === 'bit' ? (x ? 'on' : 'off') : x), states = (v, table) => v.map(x => state(x, table)).slice(0, 8).join(' ') + (v.length > 8 ? ' …' : '');
  const element = c => (c.table === 'coil' ? 'output' : c.table === 'file' ? `file ${c.file}, record ${c.address}, value` : 'register'), first = c => (c.table === 'file' ? 1 : c.address);
  const spot = (c, x) => (c.s7 ? x.address : `${element(c)} ${x.address - c.address + first(c)}`);                 // one value of a command, by its mark
  const where = c => (c.s7 ? `${c.name}${c.count > 1 ? ` to ${nameOf(c.s7, c.count - 1)}` : ''}` : '') || `${c.unit > 0 && c.unit < 255 ? `unit ${c.unit}, ` : ''}${c.table === 'device' ? 'the device itself' : c.table === 'file' ? `file ${c.file}, record ${c.address}` : `${element(c)} ${c.address}${c.count > 1 ? ` to ${c.address + c.count - 1}` : ''}`}`;
  const byte = n => n.toString(16).padStart(2, '0');
  const what = c => (typeof c.code === 'string' ? escape(wordsOf(c)) : c.code === 8 ? (c.address === 1 ? 'restart the connection of the device' : 'make the device listen only') : `${CODES[c.code] ?? `maker-specific command ${c.code}`}${c.part !== undefined ? `, ${c.code === 90 ? 'function' : c.code === 43 ? 'option' : 'first byte'} ${byte(c.part)}` : ''}`);
  const change = (was, v, table) => `${was === null || was === undefined || was === v ? '' : `${state(was, table)} → `}${state(v, table)}`;
  // The commands that carry a mark, with their own time and place.
  const marks = c => {
    const list = c.marks.filter(x => x.sign !== 'place' && (c.times > 1 || c.count > 1));
    return list.slice(0, 4).map(x => `<br><span class="small">${x.value === null ? 'new' : `${c.count > 1 ? `${spot(c, x)}: ` : ''}${change(x.was, x.value, c.table)}`} at ${time(x.t, true)}, ${place(x)}${x.accepted ? `, accepted at ${time(x.accepted.t, true)}, ${place(x.accepted)}` : ''}</span>`).join('') + (list.length > 4 ? `<br><span class="small">${number(c.marked - 4)} more in the data (--json)</span>` : '');
  };
  const value = c => {
    const last = c.runs.at(-1);
    if (c.table === 'device' && typeof c.code === 'string') return `${c.kinds > 1 ? `${number(c.kinds)} different ones, the last ` : ''}${last.bytes ? `<span class="hash">${escape(last.bytes)}</span>` : ''}${c.rough || c.code === 'S7 download' ? '<br><span class="small">content not compared</span>' : ''}`;
    if (last.bytes && !c.runs.some(r => r.value)) return `${c.kinds > 1 ? `${number(c.kinds)} different messages, the last ` : ''}<span class="hash">${last.bytes}</span>${c.rough ? '<br><span class="small">content not compared</span>' : ''}`;
    if (c.mask) return `AND ${last.value ? `${last.value[0]}, OR ${last.value[1]}` : 'unreadable'}${c.kinds > 1 ? `, the last of ${number(c.kinds)}` : ''}`;
    if (c.kinds > 4 && c.low !== null && (c.table === 'register' || c.table === 'value')) return `${c.low} … ${c.high}, last ${last.value ? last.value[0] : 'unreadable'}<br><span class="small">${number(c.kinds)} settings</span>`;
    const shown = c.runs.slice(0, 4).map(r => (r.value ? states(r.value, c.table) : 'unreadable')), was = c.runs[0].was, before = was && was.join() !== c.runs[0].value?.join() ? `${states(was, c.table)} → ` : '';
    return before + shown.join(' → ') + (c.kinds > 4 ? ` … ${last.value ? states(last.value, c.table) : 'unreadable'}<br><span class="small">${number(c.kinds)} values in a row</span>` : '');
  };
  const answered = c => [c.done && (c.done === c.sent ? 'accepted' : `${number(c.done)} accepted`), c.refused && (c.refused === c.sent ? 'refused' : `${number(c.refused)} refused`), c.unclear && (c.unclear === c.sent ? 'answered, result open' : `${number(c.unclear)} answered, result open`), c.done + c.refused + c.unclear < c.sent && (c.done + c.refused + c.unclear ? `${number(c.sent - c.done - c.refused - c.unclear)} without an answer` : 'no answer seen')].filter(Boolean).join(', ');
  const row = c => [time(c.start, true) + (c.times > 1 ? `<br><span class="small">until ${time(c.stop)}, ${number(c.times)} times</span>` : ''), `${called(c.client)} →<br>${called(c.server)}`, `${what(c)}<br><span class="small">${where(c)}</span>${meaning(c) ? `<br>${meaning(c)}` : ''}`, value(c) + marks(c), answered(c), c.signs.map(s => SIGNS[s]).join(', '), place(c.first)];
  const widths = [13, 16, 19, 18, 9, 16, 9], heads = ['Time', 'From → to', 'Command', 'Value', 'Answer', 'New here', 'Place'];

  const before = m ? d.commands.filter(c => c.start <= m.t) : [], after = m ? d.commands.filter(c => c.start > m.t) : [], isNew = c => c.signs.some(s => s !== 'range'), odd = before.filter(isNew), plain = before.filter(c => !isNew(c)), away = plain.filter(c => c.signs.length);
  const span = m && `the ${long(m.t - m.from)} before ${time(m.t)}`, glance = [`The recording covers ${long(d.end.t - d.start.t)}, from ${day(d.start.t)} ${time(d.start.t).slice(-8)} to ${day(d.end.t)} ${time(d.end.t).slice(-8)} (UTC).`];
  const n = d.notes, gaps = [...d.unopened.map(x => `${plural(x.count, 'packet')} that could not be opened: ${escape(x.what)}`), ...d.elsewhere.map(x => `${plural(x.messages, 'message')} between ${escape(x.client)} and ${escape(x.server)} on ${x.udp ? 'UDP ' : ''}port ${x.port} that ${x.messages === 1 ? 'looks' : 'look'} like ${x.like}, where this tool does not read them`),
    ...d.files.filter(f => f.unread).map(f => `the last ${number(f.unread)} B of ${escape(f.name)}, which is damaged or incomplete`), ...d.files.filter(f => f.dropped).map(f => `${plural(f.dropped, 'packet')} that the recording computer missed by its own count in ${escape(f.name)}`), n.twice && `${plural(n.twice, 'packet')} that came a second time with other content`, n.begun && `${plural(n.begun, 'transfer')} of a program block whose beginning was not recorded`, n.lost && `${plural(n.lost, 'gap')} in connections, where the capture missed packets`, n.cut && `${plural(n.cut, 'packet')} recorded only in part`, n.unread && `${plural(n.unread, 'piece')} on the Modbus or S7 port that could not be read`, n.half && `${plural(n.half, 'message')} of which the capture holds only the beginning`, n.sent && `${plural(n.sent, 'block')} of data that Siemens controllers sent to each other (BSEND)`, n.alone && `${plural(n.alone, 'answer')} to ${n.alone === 1 ? 'a command' : 'commands'} for which no question was found`, n.pieces && `${plural(n.pieces, 'divided packet')} not read`, n.untimed && `${plural(n.untimed, 'packet')} without a time`].filter(Boolean);
  const otherNames = Object.keys(d.others);
  if (d.reading === 'no-control') glance.push('<b>This recording holds no control messages that this tool can read. It cannot say whether a command came over the network.</b>' + (otherNames.length ? ` It holds connections of another kind: ${escape(otherNames.join(', '))}.` : ''));
  if (d.reading === 'no-moment') glance.push(`${d.senders.length ? `${plural(d.senders.length, 'computer')} gave commands to ${plural(new Set(d.senders.flatMap(s => s.devices)).size, 'device')}.` : 'No command was seen.'} Give the time of the event to see what came before it.`);
  const inside = x => !m || x.last.t >= m.from && x.first.t <= m.to, floods = d.floods.filter(inside), fresh2 = m ? d.contacts.filter(c => c.fresh) : [];
  if (d.reading === 'odd') glance.push(`<b>No unusual command was seen in ${span}, but other unusual things happened on the network around it.</b>`);
  if (d.reading === 'none') glance.push(`<b>No command was seen in ${span}.</b> That does not rule one out, see the end of this page.`);
  if (d.reading === 'too-short') glance.push(`<b>Commands were seen in ${span}.</b> The recording begins only ${long(m.t - d.start.t)} before the event, too late to tell usual from unusual commands. It needs at least ${long(2 * d.rules.known)}.`);
  if (d.reading === 'usual') glance.push(before.some(c => c.rough || c.mixed) ? `<b>In ${span} the usual computers gave commands to the usual places.</b> Not every message was the same as an earlier one. ${[before.some(c => c.rough && c.table !== 'device') && 'Values that always change were compared one by one and by their range only.', before.some(c => c.rough && c.table === 'device') && 'The content of maker-specific messages was not compared.', before.some(c => c.mixed && !c.rough) && 'Some messages set several values together that had been sent before, but not in this combination.'].filter(Boolean).join(' ')}` : `<b>In ${span} only commands were seen that had also been given earlier in the recording.</b>`);
  if (d.reading === 'new') {
    const fresh = d.senders.filter(s => s.fresh && s.first.t <= m.t);
    glance.push(`<b>In ${span} commands were seen that had not been given earlier in the recording:</b> ${plural(odd.length, 'kind')}, to ${list(odd.map(c => c.server))}. The last began ${long(m.t - Math.max(...odd.map(c => Math.max(c.start, ...c.marks.filter(x => x.sign !== 'range').map(x => x.t)))))} before the event.`);
    glance.push(fresh.length ? `${list(fresh.map(s => s.address))} gave ${fresh.length === 1 ? 'its' : 'their'} first command in this time.${fresh.some(s => s.arrived) ? ` ${list(fresh.filter(s => s.arrived).map(s => s.address))} had not appeared in the recording before.` : ''}` : 'They came from a computer that had also given commands before.');
  }
  // Commands that stop, start or reprogram a controller. They count without a time of the event as well.
  const heavy = d.commands.filter(grave), kinds2 = [...new Map(heavy.map(c => [wordsOf(c), heavy.filter(x => wordsOf(x) === wordsOf(c))]))];
  for (const [words, all] of kinds2.slice(0, 5)) {
    const by = [...new Set(all.map(c => c.client))], to = [...new Set(all.map(c => c.server))], sent = all.reduce((n, c) => n + c.sent, 0), refused = all.reduce((n, c) => n + c.refused, 0), silent = sent - refused - all.reduce((n, c) => n + c.done + c.unclear, 0), begin = all.reduce((a, b) => (b.start < a.start ? b : a));
    glance.push(`<b>Command to ${escape(words)}</b>, sent ${sent === 1 ? 'once' : `${number(sent)} times`} by ${by.slice(0, 3).map(called).join(', ')}${by.length > 3 ? ` and ${by.length - 3} more` : ''} to ${to.slice(0, 6).map(called).join(', ')}${to.length > 6 ? ` and ${to.length - 6} more` : ''}. The first at ${time(begin.start)}, ${place(begin.first)}${sent > 1 ? `, the last at ${time(Math.max(...all.map(c => c.stop)))}` : ''}.${refused ? ` ${number(refused)} of them ${refused === 1 ? 'was' : 'were'} refused.` : ''}${silent ? ` For ${number(silent)} no answer was seen.` : ''}${m && begin.start > m.t ? ` This was after ${time(m.t)}.` : ''}`);
  }
  if (gaps.length) glance.push(`Not everything in this recording could be read: ${gaps.slice(0, 6).join(', ')}${gaps.length > 6 ? ` and ${number(gaps.length - 6)} more kinds, see “Not read” below` : ''}. A command can be hidden there.${m?.unread ? ' Some of it lies in the time around the event.' : m?.missed ? ' Some of it may lie in the time around the event.' : ''}`);
  if (d.messages && otherNames.length) glance.push(`The recording also holds connections of other control protocols, which this tool does not read: ${escape(otherNames.join(', '))}. A command there does not appear on this page.${m?.hidden ? ' Some of it lies in the time around the event.' : ''}`);
  if (n.back) glance.push(`<b>The clock of the recording computer went back ${plural(n.back.times, 'time')}, by up to ${long(n.back.most)}, first at ${place(n.back.first)}.</b> Some times occur twice, so the order of the messages on this page can be wrong. Divide the capture there and read each part alone.`);
  for (const x of d.shared.slice(0, 3)) glance.push(`Messages between ${called(x.client)} and ${called(x.server)} passed through more than one virtual network (VLAN ${escape(x.networks.slice(0, 5).join(', '))}). They were read as one. If the ship uses these addresses twice, two devices are mixed up here.`);
  const news = after.filter(isNew);
  for (const c of news.filter(c => !c.signs.includes('sender')).slice(0, 3)) { const x = c.marks.find(k => k.sign !== 'range') ?? { ...c.first, value: null }; glance.push(`After ${time(m.t)} ${called(c.client)} gave a command that was new (${c.signs.filter(s => s !== 'range').map(s => SIGNS[s]).join(', ')}): ${what(c)}, ${where(c)}${x.value === null ? '' : `, ${c.count > 1 ? `${spot(c, x)}: ` : ''}${change(x.was, x.value, c.table)}`}, at ${time(x.t)}.`); }
  // The list of the ship. It counts also when the recording is too short for a comparison.
  if (d.ship) {
    const when = m ? `from ${time(m.from)} to ${time(m.to)}` : 'in the recording', open = d.ship.senders.filter(s => ['unlisted', 'reads-only', 'device'].includes(s.status));
    for (const s of open.slice(0, 3)) glance.push(`<b>${called(s.address)} gave ${plural(s.commands, 'command')} ${when} and is ${s.status === 'unlisted' ? 'not on the list of the ship' : s.status === 'device' ? 'on the list of the ship as a device, not as a computer that gives commands' : 'on the list of the ship as a computer that gives no commands'}.</b> ${s.outsideWork ? `No work is noted for ${s.outsideWork === s.commands ? 'this time' : `${number(s.outsideWork)} of them`}.` : `Work is noted for this time: ${escape(s.works.join(', '))}.`}`);
    if (!open.length && d.ship.senders.length && d.ship.computers.length) glance.push(`All commands ${when} came from computers that may give commands according to the list of the ship.`);
    if (!d.ship.computers.length) glance.push('The list of the ship names no computers, so the senders were not compared with it.');
    if (d.ship.unseen.length) glance.push(`${plural(d.ship.unseen.length, 'address', 'addresses')} on the list of the ship ${d.ship.unseen.length === 1 ? 'does' : 'do'} not appear in the capture: ${list(d.ship.unseen)}. Check the spelling.`);
    const vague = d.devices.filter(x => x.units.length > 1 && d.ship.places.some(p => p.key.startsWith(x.address + ' ') && !p.key.startsWith(x.address + ' unit ')));
    for (const x of vague.slice(0, 3)) glance.push(`The list of the ship names registers or outputs of ${called(x.address)} without a unit, but this address serves the units ${x.units.slice(0, 8).join(', ')}. These entries were not used, because the unit is not clear.`);
  }
  const line = d.timeline, some2 = list => list.slice(0, 3).join(' and '), since = x => (x.seconds < 1 ? 'less than 1 s before' : `${number(Math.round(x.seconds))} s before`), unclear = 'at about the same time, which came first is not known';
  const place2 = s => meaning(s, s.keys) || (s.value && s.count > 1 ? `${s.unit > 0 && s.unit < 255 ? `unit ${s.unit}, ` : ''}${s.s7 ? '' : element(s) + ' '}${some2(s.keys.map(k => (s.s7 ? nameOf(s.s7, k) : first(s) + k)))}` : s.table === 'device' ? `the device itself (${what(s)})` : where(s)) + ` of ${called(s.server)}`;
  const value2 = s => (s.mask ? `AND ${s.value?.[0]}, OR ${s.value?.[1]}` : s.value ? some2(s.keys.map(k => change(s.was?.[k], s.value[k], s.table))) : `message ${s.bytes}`) + (s.again ? ', sent again' : '');
  // A command to a Siemens controller as a whole has a name of its own.
  const own2 = s => typeof s.code === 'string' && s.table === 'device', said = (s, mark) => (own2(s) ? `${escape(wordsOf(s))} ${called(s.server)}${s.bytes ? ` (${escape(s.bytes)})` : ''}${s.again ? ', sent again' : ''}` : `${place2(s)}${mark} ${value2(s)}`);
  const named = x => `command to ${said(x.switch, ',')}, by ${called(x.switch.client)}`;
  const commandText = c => {
    if (c.why === 'clock') return 'commands not compared, the clocks differ by an unknown time';
    const partly = c.partly === 'capture' ? '. The capture does not cover all of this time' : c.partly === 'unread' ? '. Some packets of this time could not be read' : c.partly === 'lost' ? '. The capture missed packets, perhaps in this time' : '', others = c.others ? `. ${plural(c.others, 'other command').replace(/^o/, 'O')} in this time` : '';
    if (c.routine) return `no change of a switch, but ${plural(c.routine, 'command')} to ${c.routine === 1 ? 'a place that always changes' : 'places that always change'}, the last a ${named(c)}, ${c.found ? since(c) : unclear}${partly}`;
    if (c.found || c.why === 'order') return `${named(c)}, ${c.found ? since(c) : unclear}${c.near ? `. ${named(c.near)}, ${unclear}`.replace('. c', '. C') : ''}${others}${partly}`;
    const base = c.repeats ? `only ${c.repeats === 1 ? 'a command that repeats' : 'commands that repeat'} a value, the last to ${place2(c.last.switch)}` : c.refused ? `no command on the network except ${plural(c.refused, 'refused one')}` : 'no command on the network';
    return `${base}${c.why === 'capture' ? '. The capture does not cover all of this time' : c.why === 'unread' ? '. Some packets of this time could not be read, so one may be missing' : c.why === 'lost' ? '. The capture missed packets, perhaps in this time' : ''}${c.later ? `. ${named(c.later)}, ${number(Math.max(1, Math.round(-c.later.seconds)))} s after the change began`.replace('. c', '. C') : ''}`;
  };
  const orderName = x => `${escape(x.what.toLowerCase())} (${escape(x.text)})`, orderText = o => (o.found ? `${orderName(o)}, ${since(o)}${o.near ? `. ${orderName(o.near)}, ${unclear}` : ''}` : o.found === false ? 'no order recorded' : o.why === 'order' ? `${orderName(o)}, ${unclear}` : o.why === 'clock' ? 'orders of another log could not be compared' : o.why === 'log' ? 'the log does not cover all of this time' : 'orders are not in the log');
  const beforeIt = r => [commandText(r.command), orderText(r.order)], spans = list => some2(list.map(h => `${time(h.from)} to ${time(h.to)}`)) + (list.length > 3 ? ` and ${number(list.length - 3)} more parts` : '');
  if (line) {
    const several2 = line.logs.length > 1, own = x => (x.known ? '' : ' by its own clock'), unknown = line.logs.filter(x => !x.known && !x.empty);
    if (!line.covered) glance.push(`The navigation log does not cover this time${several2 ? `. This holds for all of them: ${line.logs.map(x => escape(x.name)).join(', ')}` : own(line.logs[0])}.`);
    if (unknown.length) glance.push(`The clocks of the capture and the navigation log could not be compared. The order between the two recordings is not known.${several2 ? ` This holds for ${unknown.map(x => escape(x.name)).join(', ')}.` : ''}`);
    if (line.covered) {
      if (several2 && line.holes.length && line.logs.some(x => x.known && x.covered)) glance.push(`No log with a known clock covers ${spans(line.holes)}.`);
      for (const x of line.logs.slice(0, 8)) if (x.empty) glance.push(`${escape(x.name)} holds no message that can be read.`); else if (x.holes.length) glance.push(`${several2 ? escape(x.name) : 'The navigation log'} does not cover ${x.covered ? spans(x.holes) : 'this time'}${own(x)}. ${several2 && x.covered ? 'What only this log records is not shown there.' : `A change ${x.covered ? 'there' : 'in this log'} is not shown.`}`);
    }
    for (const x of line.ended.slice(0, 4)) glance.push(`${escape(x.what)} is not recorded after ${time(x.t)}${x.known ? '' : ' by the clock of the log'}, although ${several2 ? escape(line.logs[x.log].name) : 'the log'} goes on.`);
    for (const r of line.rows.filter(r => r.command && (!m || Math.abs(r.t - m.t) <= m.t - m.from)).sort((a, b) => (m ? Math.abs(a.t - m.t) - Math.abs(b.t - m.t) : a.t - b.t)).slice(0, 2)) glance.push(`${escape(r.what)} changed from ${time(r.t)}${r.known ? '' : ' by the clock of the log'}: ${escape(r.text)}. In the ${line.rules.answer} s before: ${beforeIt(r).join('; ')}.`);
  }
  for (const f of floods.slice(0, 2)) glance.push(`${number(f.count)} new addresses appeared from ${time(f.first.t)} to ${time(f.last.t)}. A tool that floods a network with false addresses can do that, and so can a network that is joined to another one.`);
  const unknown = fresh2.filter(c => !d.senders.some(s => s.address === c.client && s.devices.includes(c.server))), later = m ? d.senders.filter(s => s.fresh && s.first.t > m.t && s.first.t <= m.to) : [];
  if (unknown.length) glance.push(`${list(unknown.map(c => c.client))} spoke to ${list(unknown.map(c => c.server))} for the first time in the recording, from ${time(unknown[0].first.t)}. No command was seen between them.`);
  if (later.length) glance.push(`${list(later.map(s => s.address))} gave ${later.length === 1 ? 'its' : 'their'} first command after ${time(m.t)}, at ${time(Math.min(...later.map(s => s.first.t)))}.`);
  if (away.length) glance.push(`${plural(away.length, 'changing value')} left ${away.length === 1 ? 'its' : 'their'} earlier range. The process itself can do that. ${away.slice(0, 3).map(c => { const x = c.marks.find(k => k.sign === 'range'); return `${called(c.server)}, ${spot(c, x)}: ${change(x.was, x.value, c.table)} at ${time(x.t)}.`; }).join(' ')}`);
  const near = m ? d.silences.filter(s => s.from >= m.from && s.from <= m.to) : d.silences, big = [...near].sort((a, b) => b.devices.length - a.devices.length)[0];
  if (big) glance.push(big.devices.length > 1 ? `${number(big.devices.length)} devices ${halt(asker(big))} within ${d.rules.together} s of each other, at ${time(big.from)}. A loss of power or of the network${floods.length ? ', or the flood of new addresses,' : ''} can do that.` : `${escape(big.devices[0].address)} ${halt(asker(big))} at ${time(big.from)}.`);
  else if (d.messages) glance.push(`No device stopped answering${m ? ' around the event' : ''}.`);
  const pauses = m ? d.pauses.filter(p => p.from <= m.to && (p.to ?? Infinity) >= m.from) : d.pauses;
  if (pauses.length) glance.push(`The recording itself pauses from ${time(pauses[0].from)}${pauses[0].to ? ` to ${time(pauses[0].to)}` : ''}. Nothing is known about this time.`);
  const cuts = d.cuts.filter(c => !m || c.t >= m.from && c.t <= m.to), old = m ? d.cuts.filter(c => c.t < m.from).length : 0;
  if (cuts.length) glance.push(`${plural(cuts.length, 'connection')} to control devices ${cuts.length === 1 ? 'was' : 'were'} cut by a reset${m ? ` around the event, ${old ? number(old) : 'none'} before` : ''}. A restart, a program and an outsider can all do that.`);
  const remote = d.remote.filter(inside), scans = d.scans.filter(inside);
  if (scans.length) glance.push(`${list(scans.map(s => s.client))} tried many devices or ports in a short time.`);
  const doubles = d.doubles.filter(x => !m || x.macs[1].first.t >= m.from && x.macs[1].first.t <= m.to);
  if (doubles.length) glance.push(`Two network cards claimed the address ${list(doubles.map(x => x.address))}. A wrong setting, a replaced device and an outsider can all do that.`);
  if (remote.length) glance.push(`Remote access was used${m ? ' around the event' : ''}: ${escape([...new Set(remote.map(r => r.name))].join(', '))}.`);

  const parts = [];
  if (line?.covered) {
    const net = [...d.switches.map(s => ({ t: s.t, where: 'Network', what: `Command to ${said(s, ':')}${s.state === 'refused' ? ', refused' : s.state === 'done' ? '' : s.state === 'unclear' ? ', answered, result open' : ', no answer seen'}<br><span class="small">by ${called(s.client)}</span>`, before: '', place: place(s) })),
      ...near.map(s => ({ t: s.from, where: 'Network', what: `${list(s.devices.map(x => x.address))} ${halt(asker(s))}`, before: '', place: '' })), ...floods.map(f => ({ t: f.first.t, where: 'Network', what: `${number(f.count)} new addresses`, before: '', place: place(f.first) })),
      ...cuts.map(c => ({ t: c.t, where: 'Network', what: `Connection from ${called(c.client)} to ${called(c.server)} cut`, before: '', place: place(c) }))];
    const ship = r => ({ t: r.t, where: 'Ship', what: `${escape(r.what)}: ${escape(r.text)}`, before: r.command ? beforeIt(r).join('<br>') : '', place: `${line.logs.length > 1 ? '' : 'log '}${escape(r.place)}` }), some60 = list => (m ? [...list].sort((a, b) => Math.abs(a.t - m.t) - Math.abs(b.t - m.t)) : list).slice(0, 60).sort((a, b) => a.t - b.t);
    const how = ({ clock: c, files }) => ({ same: 'One computer recorded both, so the times are used as they are.', given: `The capture was taken as ${c.shift} s ahead of the log, as entered.`, utc: `Both clocks were compared with UTC, the capture through the time server ${escape(c.server ?? '')} and the log through its position messages${c.carried ? ' in another part of the same recording' : ''}. The log was moved by ${c.shift.toFixed(1)} s.`,
      unknown: `The clocks could not be compared (${c.missing?.map(x => (x === 'capture' ? 'the capture holds no usable time server' : 'the log holds no steady UTC')).join(', ')}).` }[c.kind] + (c.coarse ? ' The log notes whole seconds only.' : '') + (c.doubt ? ` The order is uncertain by about ${c.doubt} s.` : '') + (files > 1 ? ` The ${number(files)} files of this log were read as one recording with one clock.` : ''));
    const known = line.logs.filter(x => x.known), rows = [...net, ...line.rows.filter(r => r.known).map(ship)], also = ' One thing after the other is not cause and effect.';
    parts.push(known.length ? `<h2>On one time line</h2><p class="note">${line.logs.length === 1 ? how(known[0]) : `${known.length === line.logs.length ? 'All logs' : 'The logs with a known clock'} and the capture. The clock of each log is given below.`}${also}</p>` : `<h2>On the network</h2><p class="note">These times are those of the capture.${also}</p>`,
      rows.length ? table(['Time', 'Recording', 'What', `In the ${line.rules.answer} s before`, 'Place'], some60(rows).map(r => [time(r.t, true), r.where, r.what, r.before, `<span class="small">${r.place}</span>`]), [], [12, 9, 33, 32, 14]) : '<p>No change was found.</p>', more(rows, 60));
    for (const [i, x] of line.logs.entries()) if (!x.known && x.covered) {
      const own = line.rows.filter(r => r.log === i).map(ship);
      parts.push(`<h2>By the clock of ${escape(x.name)}</h2><p class="note">${how(x)} Each line has the time of its own recording. It cannot be put in one order with the network or another log. Shown are the times ${time(m?.from ?? d.start.t)} to ${time(m?.to ?? d.end.t)} of this clock, and the event may be at another time there.${also}</p>`,
        own.length ? table(['Time', 'What', `In the ${line.rules.answer} s before`, 'Place'], some60(own).map(r => [time(r.t, true), r.what, r.before, `<span class="small">${r.place}</span>`]), [], [12, 38, 34, 16]) : '<p>No change was found.</p>', more(own, 60));
    }
  }
  if (line && line.logs.length > 1) parts.push('<h2>The logs</h2>', table(['Log', 'Covers', 'Clock'], line.logs.map(x => [escape(x.name), x.empty ? 'nothing that can be read' : `${time(x.covers[0].from)} to ${time(x.covers.at(-1).to)}${x.covers.length > 1 ? `, with ${plural(x.covers.length - 1, 'pause')}` : ''}${x.known ? '' : ', by its own clock'}`, { same: 'Same computer as the capture', given: `Capture ${x.clock.shift} s ahead, as entered for all logs`, utc: `Compared with UTC, moved by ${x.clock.shift.toFixed(1)} s`, unknown: 'Not known' }[x.clock.kind] + (x.clock.doubt ? `, uncertain by about ${x.clock.doubt} s` : '') + (x.files > 1 ? `. ${number(x.files)} files, read as one recording with one clock` : '')]), [], [38, 34, 28]));
  const signs = d.ship || line || m ? signsOf(d) : [];
  if (signs.length) parts.push('<h2>What each sign fits</h2><p class="note">● fits directly. ○ fits only together with something that these recordings do not show, such as a command that did not pass this place or work by hand. A mark does not mean that it happened. The marks are not counted or weighed, and a missing sign proves nothing.</p>',
    table(['Sign', ...FITS], some(signs, 25, s => [FACTS[s.sign]({ who: s.who && list(s.who), what: s.what && escape(s.what), raw: s.raw, asker: s.asker, time: s.t && time(s.t) + (s.raw ? ' by the clock of the log' : '') }), ...s.fits.map(f => ['', '○', '●'][f])]), [], [52, 16, 16, 16]), more(signs, 25));
  if (m && d.messages) {
    parts.push(`<h2>Commands before ${time(m.t)}</h2><p class="note">From ${time(m.from)}. ${m.history >= d.rules.known ? `“New here” compares them with the ${long(m.history)} of recording before.` : ''} The order in time does not show that one thing caused the other.</p>`);
    parts.push(before.length ? '' : '<p>None.</p>');
    if (odd.length) parts.push(table(heads, some(odd, 25, row), [], widths), more(odd, 25));
    if (plain.length) parts.push(`<p class="note">${odd.length ? 'Also given earlier in the recording:' : ''}</p>`, table(heads, some(plain, 12, row), [], widths), more(plain, 12));
    // Judged by the marks, or in a short recording by whether the same command was seen before the event.
    const id = c => ['client', 'server', 'unit', 'code', 'file', 'address', 'count', 'part'].map(k => c[k]).join('\n'), earlier = new Set(before.map(id)), first = c => isNew(c) || !earlier.has(id(c)), firsts = after.filter(first), again = after.filter(c => !first(c));
    if (firsts.length) parts.push(`<h2>First seen after ${time(m.t)}</h2>`, table(heads, some(firsts, 10, row), [], widths), more(firsts, 10));
    if (again.length) parts.push(`<h2>Commands that went on after ${time(m.t)}</h2>`, table(heads, some(again, 10, row), [], widths), more(again, 10));
  }
  if (d.senders.length) parts.push('<h2>Who gave commands in the whole recording</h2>', table(['Computer', 'First seen', 'First command', 'Commands', ...(m ? ['Before the event'] : []), 'To'], some(d.senders, 15, s => [called(s.address), time(s.seen.t), `${time(s.first.t)} <span class="small">${place(s.first)}</span>`, number(s.commands), ...(m ? [number(s.before)] : []), list(s.devices)]), m ? [3, 4] : [3]), more(d.senders, 15));
  if (near.length) parts.push('<h2>Devices that stopped</h2><p class="note">A device is listed after 10 s without a message, or after five of its usual intervals.</p>', table(['From', 'To', 'Devices', 'Questions without an answer'], some(near, 15, s => { const ends = s.devices.map(x => x.to); return [time(s.from), ends.includes(null) ? 'not again' : time(Math.max(...ends)), list(s.devices.map(x => x.address)), s.devices.every(x => x.asked === null) ? '' : number(s.devices.reduce((n, x) => n + (x.asked ?? 0), 0))]; }), [3]), more(near, 15));
  if (remote.length || scans.length || d.doubles.length || floods.length || cuts.length || fresh2.length) {
    parts.push('<h2>Connections to look at</h2><p class="note">All of these also have harmless reasons, such as remote support or an inventory of the network.</p>');
    parts.push(table(['Time', 'What', 'From → to', 'Place'], [
      ...some(floods, 5, f => [`${time(f.first.t)} → ${time(f.last.t)}`, `${number(f.count)} new addresses`, '', place(f.first)]),
      ...some(fresh2, 10, c => [time(c.first.t), `First contact with this control device, ${plural(c.messages, 'message')}`, `${escape(c.client)} → ${escape(c.server)}`, place(c.first)]),
      ...some(cuts, 10, c => [time(c.t, true), `Connection cut in the name of ${escape(c.by)}`, `${escape(c.client)} → ${escape(c.server)}`, place(c)]),
      ...some(scans, 10, s => [`${time(s.first.t)} → ${time(s.last.t)}`, `${number(s.targets)} ports or devices tried`, `${escape(s.client)} → ${plural(s.devices, 'device')}`, place(s.first)]),
      ...some(remote, 15, r => [`${time(r.first.t)} → ${time(r.last.t)}`, `${escape(r.name)}${r.times > 1 ? `, ${number(r.times)} connections` : ''}`, `${escape(r.client)} → ${escape(r.server)}`, place(r.first)]),
      ...some(d.doubles, 10, x => [time(x.macs[1].first.t), 'Two network cards claim one address', `${escape(x.address)}: ${x.macs.map(k => k.mac).slice(0, 3).join(', ')}`, place(x.macs[1].first)])]), more(remote, 15));
  }
  if (m) parts.push('<h2>What to do next</h2>', `<ul class="limits">${(NEXT[d.reading] ?? NEXT.other).map(x => `<li>${x}</li>`).join('')}</ul>`);
  if (gaps.length || n.odd || d.plain.length) parts.push('<h2>Not read</h2>', gaps.length ? `<p>${gaps.join('. ')}. Commands may be missing there.</p>` : '', n.odd ? `<p>${plural(n.odd, 'answer')} that ${n.odd === 1 ? 'does' : 'do'} not fit the question.</p>` : '',
    d.plain.length ? `<p class="small">Packets of other kinds, which cannot hold Modbus TCP or S7: ${d.plain.map(x => `${escape(x.what)} ${number(x.count)}`).join(', ')}.</p>` : '');

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><meta name="viewport" content="width=device-width"><title>${TITLE}</title><style>${STYLE}</style></head><body>
<h1>${TITLE}</h1>
${d.files.slice(0, 3).map((f, i) => `<p class="small">Recording${d.files.length > 1 ? ' ' + (i + 1) : ''}: <b>${escape(f.name)}</b>, ${number(f.bytes)} B, ${number(f.packets)} packets<br><span class="hash">SHA-256 ${f.sha256}</span></p>`).join('')}${more(d.files, 3)}${line ? line.files.slice(0, 8).map((f, i) => `<p class="small">Navigation log${line.files.length > 1 ? ' ' + (i + 1) : ''}: <b>${escape(f.name)}</b><br><span class="hash">SHA-256 ${f.sha256}</span></p>`).join('') + (line.files.length > 8 ? `<p class="small">${number(line.files.length - 8)} more files of the logs: ${line.files.slice(8, 48).map(f => escape(f.name)).join(', ')}${line.files.length > 48 ? ' …' : ''}</p>` : '') : ''}${d.ship ? `<p class="small">List of the ship<br><span class="hash">SHA-256 ${d.ship.sha256}</span></p>` : ''}
<div class="glance"><h2>At a glance</h2><ul>${glance.map(x => `<li>${x.replace(/^one /, 'One ')}</li>`).join('')}</ul></div>
${parts.join('\n')}
<h2>What this page does not say</h2><ul class="limits">${[...LIMITS, ...(d.ship ? ['The list of the ship was used as given. This page does not check whether it is right or was changed after the event.'] : [])].map(x => `<li>${x}</li>`).join('')}</ul>
<p class="small">SECURITE Forensics ${VERSION}, research software. Keep the original recording unchanged. The digest identifies the file that was read.</p>
</body></html>
`;
}
