// Turn the data of network.mjs into one page. It says what the network carried, not whether someone attacked.
import { STYLE, escape } from './report-page.mjs';

const CODES = { 5: 'switch an output', 6: 'set a register', 15: 'switch outputs', 16: 'set registers', 21: 'write a file record', 22: 'change bits of a register', 23: 'read and set registers', 90: 'maker-specific command 90, used by some makers for programs and stop' };
const SIGNS = { sender: 'sender gave no command before', target: 'first command to this place', value: 'value not sent before', rate: 'far more often than before', range: 'outside its earlier range' };
const TITLE = 'Commands on the ship network';
const LIMITS = ['It does not say whether the cause was an attack or a fault. A technician at work looks like an intruder, and an intruder on the usual computer looks like the crew.',
  'It shows only what passed the place where the network was recorded. A command by a local panel, a cable, a USB stick or a program already inside the device does not appear here.',
  'Of control messages only Modbus TCP is read. Encrypted traffic is counted as a connection and not opened.',
  'What a register does is known to the yard and the maker of the device. The numbers here are the addresses inside the message, which start at 0. Many lists start at 1.',
  'An address names a place in the network. It does not prove which computer or person sent the message.'];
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
  const table = (heads, rows, right = [], widths = null) => `<div class="wide"><table${widths ? ' style="table-layout:fixed;min-width:760px"' : ''}>${widths ? `<colgroup>${widths.map(w => `<col style="width:${w}%">`).join('')}</colgroup>` : ''}<thead><tr>${heads.map((h, i) => `<th${right.includes(i) ? ' class="n"' : ''}>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td${right.includes(i) ? ' class="n"' : ''}>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  const some = (list, n, row) => [...list.slice(0, n).map(row)], more = (list, n) => (list.length > n ? `<p class="small">${number(list.length - n)} more in the data (--json).</p>` : '');
  const list = a => { const u = [...new Set(a)]; return escape(u.slice(0, 5).join(', ')) + (u.length > 5 ? ` and ${u.length - 5} more` : ''); };

  const states = (v, table) => v.map(x => (x === null ? '?' : table === 'coil' ? (x ? 'on' : 'off') : x)).slice(0, 8).join(' ') + (v.length > 8 ? ' …' : '');
  const where = c => `${c.unit > 0 && c.unit < 255 ? `unit ${c.unit}, ` : ''}${c.table === 'device' ? 'the device itself' : c.table === 'file' ? 'file record' : `${c.table === 'coil' ? 'output' : 'register'} ${c.address}${c.count > 1 ? ` to ${c.address + c.count - 1}` : ''}`}`;
  const what = c => (c.code === 8 ? (c.address === 1 ? 'restart the connection of the device' : 'make the device listen only') : CODES[c.code] ?? `maker-specific command ${c.code}`);
  const value = c => {
    if (c.mask || !c.runs.some(r => r.value)) return '';
    if (c.kinds > 4 && c.low !== null && c.table === 'register') return `${c.low} … ${c.high}<br><span class="small">${number(c.kinds)} settings</span>`;
    const shown = c.runs.slice(0, 4).map(r => (r.value ? states(r.value, c.table) : 'unreadable')), was = c.runs[0].was;
    return (was ? `${states(was, c.table)} → ` : '') + shown.join(' → ') + (c.kinds > 4 ? ` … ${number(c.kinds)} values in a row` : '');
  };
  const answered = c => (c.refused ? `${number(c.refused)} refused` : c.done >= c.sent ? 'accepted' : c.done ? `${number(c.done)} of ${number(c.sent)} accepted` : 'no answer');
  const row = c => [time(c.start, true) + (c.times > 1 ? `<br><span class="small">until ${time(c.stop)}, ${number(c.times)} times</span>` : ''), `${escape(c.client)} →<br>${escape(c.server)}`, `${what(c)}<br><span class="small">${where(c)}</span>`, value(c), answered(c), c.signs.map(s => SIGNS[s]).join(', '), c.first ? place(c.first) : ''];
  const widths = [15, 17, 20, 12, 8, 18, 10], heads = ['Time', 'From → to', 'Command', 'Value', 'Answer', 'New here', 'Place'];

  const before = m ? d.commands.filter(c => c.start <= m.t) : [], after = m ? d.commands.filter(c => c.start > m.t) : [], isNew = c => c.signs.some(s => s !== 'range'), odd = before.filter(isNew), plain = before.filter(c => !isNew(c)), away = plain.filter(c => c.signs.length);
  const span = m && `the ${long(m.t - m.from)} before ${time(m.t)}`, glance = [`The recording covers ${long(d.end.t - d.start.t)}, from ${day(d.start.t)} ${time(d.start.t).slice(-8)} to ${day(d.end.t)} ${time(d.end.t).slice(-8)} (UTC).`];
  const otherNames = Object.keys(d.others);
  if (d.reading === 'no-control') glance.push('<b>This recording holds no control messages that this tool can read. It cannot say whether a command came over the network.</b>' + (otherNames.length ? ` It holds connections of another kind: ${escape(otherNames.join(', '))}.` : ''));
  if (d.reading === 'no-moment') glance.push(`${d.senders.length ? `${plural(d.senders.length, 'computer')} gave commands to ${plural(new Set(d.senders.flatMap(s => s.devices)).size, 'device')}.` : 'No command was seen.'} Give the time of the event to see what came before it.`);
  const inside = x => !m || x.last.t >= m.from && x.first.t <= m.to, floods = d.floods.filter(inside), fresh2 = m ? d.contacts.filter(c => c.fresh) : [];
  if (d.reading === 'odd') glance.push(`<b>No unusual command was seen in ${span}, but other unusual things happened on the network around it.</b>`);
  if (d.reading === 'none') glance.push(`<b>No command was seen in ${span}.</b> That does not rule one out, see the end of this page.`);
  if (d.reading === 'too-short') glance.push(`<b>Commands were seen in ${span}.</b> The recording begins only ${long(m.t - d.start.t)} before the event, too late to tell usual from unusual commands. It needs at least ${long(2 * d.rules.known)}.`);
  if (d.reading === 'usual') glance.push(`<b>In ${span} only commands were seen that had also been given earlier in the recording.</b>`);
  if (d.reading === 'new') {
    const fresh = d.senders.filter(s => s.fresh && s.first.t <= m.t);
    glance.push(`<b>In ${span} commands were seen that had not been given earlier in the recording:</b> ${plural(odd.length, 'kind')}, to ${list(odd.map(c => c.server))}. The last began ${long(m.t - Math.max(...odd.map(c => c.start)))} before the event.`);
    glance.push(fresh.length ? `${list(fresh.map(s => s.address))} gave ${fresh.length === 1 ? 'its' : 'their'} first command in this time.${fresh.some(s => s.arrived) ? ` ${list(fresh.filter(s => s.arrived).map(s => s.address))} had not appeared in the recording before.` : ''}` : 'They came from a computer that had also given commands before.');
  }
  for (const f of floods.slice(0, 2)) glance.push(`${number(f.count)} new addresses appeared from ${time(f.first.t)} to ${time(f.last.t)}. A tool that floods a network with false addresses can do that, and so can a network that is joined to another one.`);
  const unknown = fresh2.filter(c => !d.senders.some(s => s.address === c.client && s.devices.includes(c.server))), later = m ? d.senders.filter(s => s.fresh && s.first.t > m.t && s.first.t <= m.to) : [];
  if (unknown.length) glance.push(`${list(unknown.map(c => c.client))} spoke to ${list(unknown.map(c => c.server))} for the first time in the recording, from ${time(unknown[0].first.t)}. No command was seen between them.`);
  if (later.length) glance.push(`${list(later.map(s => s.address))} gave ${later.length === 1 ? 'its' : 'their'} first command after ${time(m.t)}, at ${time(Math.min(...later.map(s => s.first.t)))}.`);
  if (away.length) glance.push(`${plural(away.length, 'changing value')} left ${away.length === 1 ? 'its' : 'their'} earlier range. The process itself can do that.`);
  const near = m ? d.silences.filter(s => s.from >= m.from && s.from <= m.to) : d.silences, big = [...near].sort((a, b) => b.devices.length - a.devices.length)[0];
  if (big) glance.push(big.devices.length > 1 ? `${number(big.devices.length)} devices stopped answering within ${d.rules.together} s of each other, at ${time(big.from)}. A loss of power or of the network${floods.length ? ', or the flood of new addresses,' : ''} can do that.` : `${escape(big.devices[0].address)} stopped answering at ${time(big.from)}.`);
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
  if (m && d.messages) {
    parts.push(`<h2>Commands before ${time(m.t)}</h2><p class="note">From ${time(m.from)}. ${m.history >= d.rules.known ? `“New here” compares them with the ${long(m.history)} of recording before.` : ''} The order in time does not show that one thing caused the other.</p>`);
    parts.push(before.length ? '' : '<p>None.</p>');
    if (odd.length) parts.push(table(heads, some(odd, 25, row), [], widths), more(odd, 25));
    if (plain.length) parts.push(`<p class="note">${odd.length ? 'Also given earlier in the recording:' : ''}</p>`, table(heads, some(plain, 12, row), [], widths), more(plain, 12));
    if (after.length) parts.push(`<h2>First seen after ${time(m.t)}</h2>`, table(heads, some(after, 10, row), [], widths), more(after, 10));
  }
  if (d.senders.length) parts.push('<h2>Who gave commands in the whole recording</h2>', table(['Computer', 'First seen', 'First command', 'Commands', ...(m ? ['Before the event'] : []), 'To'], some(d.senders, 15, s => [escape(s.address), time(s.seen.t), `${time(s.first.t)} <span class="small">${place(s.first)}</span>`, number(s.commands), ...(m ? [number(s.before)] : []), list(s.devices)]), m ? [3, 4] : [3]), more(d.senders, 15));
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
  const n = d.notes, gaps = [n.lost && `${plural(n.lost, 'gap')} in connections, where the capture missed packets`, n.cut && `${plural(n.cut, 'packet')} recorded only in part`, n.odd && `${plural(n.odd, 'answer')} that ${n.odd === 1 ? 'does' : 'do'} not fit the question`, n.unread && `${plural(n.unread, 'piece')} on the Modbus port that ${n.unread === 1 ? 'is' : 'are'} not Modbus`, n.pieces && `${plural(n.pieces, 'divided packet')} not read`, n.untimed && `${plural(n.untimed, 'packet')} without a time`].filter(Boolean);
  if (gaps.length) parts.push('<h2>Not read</h2>', `<p>${gaps.join('. ')}. Commands may be missing there.</p>`);

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${TITLE}</title><style>${STYLE}</style></head><body>
<h1>${TITLE}</h1>
${d.files.slice(0, 3).map((f, i) => `<p class="small">Recording${d.files.length > 1 ? ' ' + (i + 1) : ''}: <b>${escape(f.name)}</b>, ${number(f.bytes)} B, ${number(f.packets)} packets<br><span class="hash">SHA-256 ${f.sha256}</span></p>`).join('')}${more(d.files, 3)}
<div class="glance"><h2>At a glance</h2><ul>${glance.map(x => `<li>${x.replace(/^one /, 'One ')}</li>`).join('')}</ul></div>
${parts.join('\n')}
<h2>What this page does not say</h2><ul class="limits">${LIMITS.map(x => `<li>${x}</li>`).join('')}</ul>
<p class="small">SECURITE Forensics, research software. Keep the original recording unchanged. The digest identifies the file that was read.</p>
</body></html>
`;
}
