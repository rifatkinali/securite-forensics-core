// Turn the data of report.mjs into one page for a browser or a printer.
export const escape = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

const t = {
  title: 'What this recording holds', record: 'Recording', path: 'Source in the recording', glance: 'At a glance',
  talkers: { HE: 'Gyro', HN: 'Gyro', HC: 'Magnetic compass', IN: 'INS', II: 'Instruments', EI: 'ECDIS', EC: 'ECDIS', GP: 'GPS', GN: 'GNSS', GL: 'GLONASS', GA: 'Galileo', RA: 'Radar', AI: 'AIS' },
  unknown: 'Sender', kinds: { heading: 'heading', position: 'position' }, count: 'Messages', rate: 'Average interval', when: 'Present in the recording',
  inventory: 'What was recorded', inventoryNote: 'Names come from the sender code in the message. They are not checked against the ship.',
  silences: 'Interruptions', silencesNote: n => `No usable position or heading for more than ${n} seconds. Slow senders are allowed five of their usual intervals.`,
  all: 'Whole recording', from: 'From', to: 'To', length: 'Length', place: 'Last and next message', place2: 'Place', none: 'None.', more: n => `${n} more in the data (--json).`,
  pairs: 'Where the senders differ', pairsNote: ms => `Messages that arrived within ${ms} ms of each other are compared. A moving ship travels a few metres in that time, and a receiver that sends late appears behind. In a turn a late repeat also differs.`,
  compared: 'Compared', median: 'Typical', largest: 'Largest', over: 'Difference over time', at: 'Largest at', repeat: 'Repeat of the other?',
  readings: { repeats: 'Yes', partial: 'In part', 'not-found': 'Not found', 'too-few-changes': 'Too few changes to tell', 'too-steady': 'Course too steady to tell', 'not-tested': 'Not tested' },
  crowded: 'Often several messages arrive at once. This series may hold more than one device.',
  time: 'The clock of the recorder', timeNote: 'Recorder time minus the UTC inside the position messages. A plus sign means the recorder is ahead. A message needs some time to arrive, often up to a second, so a small plus is normal.',
  checked: 'Checked', band: '90% of the messages', first: 'At the start', last: 'At the end', changes: 'Sudden change', moment: 'At', seen: 'Seen in', of: (n, all) => `${n} of ${all}`,
  overflow: names => `${names}: the date is 1,024 weeks off, a known counter overflow of GPS receivers. It was left out of the difference.`,
  notChecked: 'It could not be checked. That needs 30 usable positions of one sender.',
  changed: 'What changed', changesNote: 'Changes of the rudder, engine, course, heading and speed above fixed limits, and every change of a steering mode, telegraph or alarm.', noChanges: 'No change above the limits was found.',
  quantity: 'Quantity', listed: 'Changes', range: 'Lowest … highest', lastValue: 'Last',
  atMoment: x => `At ${x}`, stateNote: 'The last message before this moment.', value: 'Value', age: 'Age of the message', minutes: 'The minutes around it',
  minutesNote: (a, b) => `From ${a} to ${b}. The list gives the order in time. It does not say that one thing caused the other.`, whole: 'In the order of time', what: 'What', time2: 'Time',
  things: { rudder: 'Rudder', 'rudder-order': 'Rudder order', course: 'Course set', heading: 'Heading', speed: 'Speed over ground', rpm: 'Speed of', pitch: 'Pitch of', lever: 'Engine lever', 'thruster-order': 'Order to thruster', thruster: 'Thruster',
    steering: 'Steering mode', override: 'Steering override', 'rudder-limit': 'Rudder limit', 'heading-limit': 'Off-heading limit', 'track-limit': 'Off-track limit',
    'telegraph-order': 'Telegraph order', 'telegraph-answer': 'Telegraph answer', 'sub-order': 'Sub-telegraph order', 'sub-answer': 'Sub-telegraph answer', alarm: 'Alarm', alert: 'Alert' },
  steering: { M: 'manual', S: 'heading control', H: 'heading control with an external course', T: 'track control', R: 'rudder set by another device' }, override: { A: 'in use', V: 'not in use' }, limit: { A: 'within', V: 'reached' },
  telegraph: { '00': 'stop', '01': 'dead slow ahead', '02': 'slow ahead', '03': 'half ahead', '04': 'full ahead', '05': 'navigation full ahead', 11: 'dead slow astern', 12: 'slow astern', 13: 'half astern', 14: 'full astern', 15: 'crash astern', 20: 'stand-by', 30: 'full away', 40: 'finished with engine' },
  alarm: { AV: 'active, not acknowledged', AA: 'active, acknowledged', VV: 'ended, not acknowledged', VA: 'ended, acknowledged' },
  alert: { V: 'V, not acknowledged', S: 'S, silenced', A: 'A, acknowledged or active', O: 'O, responsibility transferred', U: 'U, ended, not acknowledged', N: 'N, normal' }, priorities: { E: 'emergency alarm', A: 'alarm', W: 'warning', C: 'caution' },
  side: ['port', 'starboard'], firstSeen: 'first seen', engineNo: 'engine', silent: 'No usable message', back: 'Messages again', set: 'Difference to the recorder clock changes', whenGap: s => `No message for ${s} in between`,
  answered: (s, who) => `${who} followed after ${s}`, notAnswered: (s, who) => `${who} did not follow within ${s}`, rudderWord: 'The rudder', answerWord: 'The answer', notRead: n => `${n} messages of these types had no valid value.`,
  aside: 'Set aside and not analysed', notes: 'Remarks on the files', rejected: 'Not usable', unread: n => `${n} lines without a valid message, for example with a wrong checksum`, others: 'Other message types, only counted',
  limits: 'What this page does not say', limitList: ['It does not name a cause and does not assign fault.', 'It does not show which device was right.',
    '“Not found” does not show that two devices measured separately.', 'It covers positions, headings, rudder, steering, engine, thrusters and alarms, as far as they were recorded in standard messages. Sound, radar pictures and AIS are not read.', 'A rudder sensor is not always exact. Its value is shown as recorded.'],
  times: checked => (checked ? 'Times are those of the recorder. They were not corrected.' : 'Times are those of the recorder. Its clock was not checked.'),
  weak: 'The recording is shorter than two hours and the headings are coarse. Separate instruments can look like repeats here. Check a longer recording.',
  line: 'line', packet: 'packet', file: 'file', start: 'start', end: 'end', by: 'SECURITE Forensics, research software. Keep the original recording unchanged. The digest identifies the file that was read.',
  duration: (d, h, m, s) => [d && `${d} d`, h && `${h} h`, m && `${m} min`, (s || !(d || h || m)) && `${s} s`].filter(Boolean).join(' '),
  said: {
    span: (d, a, b) => `The recording covers ${d}, from ${a} to ${b} (UTC).`,
    nothing: 'It holds no position or heading that can be compared.',
    alone: 'No two senders gave the same quantity at about the same time, so nothing could be compared.',
    noSilence: 'No interruption longer than the limit was found.', silence: (n, d, who, t) => `${n === 1 ? 'There is one interruption, ' : `There are ${n} interruptions. The longest is `}${d}: ${who}, from ${t}.`,
    difference: (kind, x, a, b, t) => `The largest ${kind} difference is ${x}, between ${a} and ${b} at ${t}.`,
    agrees: x => `The clock of the recorder agrees with the time in the position messages, typically within ${x}.`,
    differs: (x, ahead) => `The clock of the recorder is typically ${x} ${ahead ? 'ahead of' : 'behind'} the time in the position messages. Correct the times before comparing with another recording.`,
    varies: (a, b) => `The clock of the recorder differs from the time in the position messages by ${a} to ${b} during the recording. Correct the times before comparing with another recording.`,
    mixed: (a, b) => `The senders disagree about the time. The recorder differs from them by ${a} to ${b}.`,
    moment: (x, list) => `At ${x} the last messages gave ${list}.`, last: { speed: x => `a speed of ${x}`, heading: x => `a heading of ${x}`, rudder: x => `a rudder angle of ${x}` },
    changes: (n, m) => `${n === 1 ? 'One change' : `${n} changes`} of course, speed, steering, engine or alarms ${n === 1 ? 'was' : 'were'} found in the whole recording.${m ? '' : ' Give the time of an event to see the minutes around it.'}`,
    zone: 'The difference is close to whole or half hours. The time zone may be wrong.',
    jump: (n, x, t, who) => `The difference to the recorder clock changes suddenly${n > 1 ? ` ${n} times. The largest change is` : ' by'} ${x} at ${t}${who}`,
    jumpAll: ', in all senders. The recorder clock was probably set.', jumpOne: names => `, only in ${names}. This sender or its connection probably changed.`,
    jumpAlone: '. With one sender the page cannot tell whether the recorder or the sender changed.',
    group: (kind, names) => `These give the same ${kind}: ${names}. They are most likely one measurement and its repeats, so their agreement confirms nothing.`
  }
};

export const STYLE = `
@page{size:A4;margin:11mm}
*{box-sizing:border-box}
body{margin:0 auto;max-width:960px;padding:24px;background:#fff;color:#191919;font:13px/1.45 system-ui,-apple-system,'Segoe UI',Arial,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
h1{font-size:22px;margin:0 0 4px}h2{font-size:15px;margin:20px 0 4px}p{margin:4px 0}
.note,.small{color:#666;font-size:12px}.hash{font-family:ui-monospace,Consolas,monospace;font-size:11px;overflow-wrap:anywhere}
.glance{border-left:3px solid #257de0;padding:2px 0 2px 14px;margin-top:14px}.glance h2{margin-top:0}.glance ul,.limits{margin:4px 0;padding-left:18px}.glance li{margin:3px 0;font-size:14px}
table{border-collapse:collapse;width:100%;margin-top:6px}th{text-align:left;font-weight:600;color:#666;font-size:12px}
th,td{padding:4px 10px 4px 0;border-bottom:1px solid #e4e4e4;vertical-align:middle}td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}
tr{break-inside:avoid}h2{break-after:avoid}svg{display:block}.wide{overflow-x:auto}.path{overflow-wrap:anywhere}
@media print{body{padding:0;max-width:none;font-size:10px;line-height:1.35}h1{font-size:18px}h2{font-size:12px;margin:9px 0 2px}.glance{margin-top:8px}.glance li{font-size:11px;margin:1px 0}.note,.small,th{font-size:9px}.hash{font-size:9px}table{margin-top:2px}th,td{padding-top:1px;padding-bottom:1px}.limits{margin:2px 0}}`;

// Names and values of what changed, in the words of the page.
export function describe(data, { number, duration, clock, ref, oneDay, name }) {
  const quantities = new Map(data.changes.quantities.map(q => [q.id, q]));
  const thing = q => (q.series ? `${t.things[q.what]}, ${name(q.series)}` : [t.things[q.what], ['telegraph-order', 'telegraph-answer', 'sub-order', 'sub-answer', 'lever'].includes(q.what) ? q.part && `${t.engineNo} ${q.part}` : ['alarm', 'alert'].includes(q.what) ? q.part : q.part].filter(Boolean).join(' '));
  const value = (q, p) => {
    const v = p.v;
    if (q.what === 'alarm' || q.what === 'alert') return t[q.what][v];
    if (q.what === 'steering' || q.what === 'override') return t[q.what][v];
    if (q.what.endsWith('limit')) return t.limit[v];
    if (/^(telegraph|sub)/.test(q.what)) return t.telegraph[v];
    if (q.what === 'heading' || q.what === 'course') return `${number(v, 1)}°`;
    if (q.what.startsWith('rudder')) return `${number(Math.abs(v), 1)}°${Math.abs(v) < 0.05 ? '' : ' ' + t.side[+(v > 0)]}`;
    return `${v < 0 ? '−' : ''}${number(Math.abs(v), 1)}${q.unit}`;
  };
  const label = p => (p.text ? `“${p.text}”${t.priorities[p.priority] ? `, ${t.priorities[p.priority]}` : ''}: ` : '');
  const change = c => {
    const q = quantities.get(c.id), notes = [], a = c.answer;
    if (c.gap) notes.push(t.whenGap(duration(c.gap)));
    if (a) notes.push(a.seconds === null ? t.notAnswered(`${data.changes.rules.answer} s`, c.what === 'rudder-order' ? t.rudderWord : t.answerWord) : t.answered(`${number(a.seconds, 1)} s`, c.what === 'rudder-order' ? t.rudderWord : t.answerWord));
    const one = !c.from || !('low' in q || q.what === 'heading' || q.what === 'course');
    return { ns: one ? c.to.ns : c.from.ns, time: one ? clock(c.to.ns) : `${clock(c.from.ns)} → ${clock(c.to.ns).slice(oneDay ? 0 : 11)}`, what: thing(q),
      text: `${label(c.to)}${c.from ? `${value(q, c.from)} → ${value(q, c.to)}` : `${value(q, c.to)}, ${t.firstSeen}`}${notes.length ? `. ${notes.join('. ')}` : ''}`,
      place: [c.from, c.to].filter(Boolean).map(p => ref(p.ref)).join(' → ') };
  };
  return { thing, value, label, change };
}

export function render(data) {
  const start = BigInt(data.start), span = Math.max(Number(BigInt(data.end) - start), 1);
  const number = (x, digits = 0) => x.toLocaleString('en-GB', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const day = ns => new Date(Number(BigInt(ns) / 1000000n)).toISOString();
  const oneDay = day(data.start).slice(0, 10) === day(data.end).slice(0, 10);
  const full = ns => day(ns).slice(0, 19).replace('T', ' '), clock = ns => (oneDay ? full(ns).slice(11) : full(ns));
  const duration = seconds => { const s = Math.round(seconds); return t.duration(Math.floor(s / 86400), Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60, s % 60); };
  const byId = new Map(data.series.map(s => [s.id, s]));
  const name = id => { const s = byId.get(id); return `${t.talkers[s.header.slice(0, 2)] ?? t.unknown} ${s.header} (${id})`; };
  const size = (x, kind) => (kind === 'heading' ? `${number(x, 2)}°` : `${number(x, x < 100 ? 1 : 0)} m`);
  const ref = r => [data.files.length > 3 ? escape(data.files[r.file - 1].name) : data.files.length > 1 && `${t.file} ${r.file}`, r.packet ? `${t.packet} ${r.packet}` : `${t.line} ${r.line}`].filter(Boolean).join(' ');
  const signed = x => `${x < 0 ? '−' : '+'}${number(Math.abs(x), Math.abs(x) < 100 ? 2 : 0)} s`, plainTime = x => (Math.abs(x) < 60 ? `${number(Math.abs(x), 1)} s` : duration(Math.abs(x)));
  const cell = (x, n) => `<td${n ? ' class="n"' : ''}>${x}</td>`, row = cells => `<tr>${cells.join('')}</tr>`;
  const table = (heads, rows) => `<div class="wide"><table><thead><tr>${heads.map(([h, n]) => `<th${n ? ' class="n"' : ''}>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
  const W = 210, x = ns => Number(BigInt(ns) - start) / span * W;

  // Blue where usable messages arrive. A short interruption keeps a visible width.
  const presence = s => `<svg width="${W}" height="12" role="img" aria-label="${s.silent.length}"><rect width="${W}" height="12" fill="#257de0"/>${s.silent.map(g => {
    const w = Math.max(x(g.to) - x(g.from), 2);
    return `<rect x="${Math.min(x(g.from), W - w).toFixed(1)}" width="${w.toFixed(1)}" height="12" fill="#fff"/><rect x="${Math.min(x(g.from), W - w).toFixed(1)}" y="11" width="${w.toFixed(1)}" height="1" fill="#b4b4b4"/>`;
  }).join('')}</svg>`;
  const curve = p => {
    const step = W / p.bins.length, top = p.largest || 1;
    return `<svg width="${W}" height="26" role="img" aria-label="${t.over}"><path d="M0 25.5H${W}" stroke="#d0d0d0"/>${p.bins.map((v, i) => v === null ? '' :
      `<rect x="${(i * step + 0.5).toFixed(1)}" y="${(25 - v / top * 24).toFixed(1)}" width="${(step - 1).toFixed(1)}" height="${Math.max(v / top * 24, 0.5).toFixed(1)}" fill="#257de0"/>`).join('')}</svg>`;
  };

  const { thing, value, label, change } = describe(data, { number, duration, clock, ref, oneDay, name });
  const quantities = new Map(data.changes.quantities.map(q => [q.id, q]));
  const timeline = (from, to) => [
    ...data.changes.list.filter(c => BigInt(c.to.ns) >= from && BigInt(c.from?.ns ?? c.to.ns) <= to && (BigInt(c.to.ns) <= to || BigInt(c.from.ns) >= from)).map(change),
    ...data.silences.flatMap(g => [[g.from, g.before, t.silent], [g.to, g.after, t.back]].filter(([ns, , w]) => BigInt(ns) >= from && BigInt(ns) <= to && ns !== data.start && ns !== data.end)
      .map(([ns, r, what]) => ({ ns, time: clock(ns), what: g.id ? name(g.id) : t.all, text: what + (what === t.silent ? `, ${duration(g.seconds)}` : ''), place: r ? ref(r) : '' }))),
    ...data.time.jumps.filter(j => BigInt(j.ns) >= from && BigInt(j.ns) <= to).map(j => ({ ns: j.ns, time: clock(j.ns), what: t.time, text: `${t.set}, ${signed(j.seconds)}`, place: ref(data.time.senders.find(s => s.id === j.ids[0]).jumps.find(x => x.after.ns === j.ns).after.ref) }))
  ].sort((a, b) => (BigInt(a.ns) < BigInt(b.ns) ? -1 : 1));
  const listing = rows => (rows.length ? table([[t.time2], [t.what], [t.value], [t.place2]], rows.map(r => row([cell(r.time), cell(escape(r.what)), cell(escape(r.text)), `<td class="small">${r.place}</td>`]))) : `<p>${t.noChanges}</p>`);
  const ORDER = Object.keys(t.things), ranked = list => [...list].sort((a, b) => ORDER.indexOf(a.what) - ORDER.indexOf(b.what) || a.id - b.id);
  const WHOLE = 20, m = data.moment;
  const around = () => {
    if (!m) { const all = data.changes.list.length ? timeline(start, BigInt(data.end)) : []; return !all.length ? '' : all.length > WHOLE ? '' : `<h2>${t.whole}</h2>${listing(all)}`; }
    const age = s => (s < 60 ? `${number(s, 1)} s` : duration(s)), state = ranked(m.state.map(s => ({ ...s, what: quantities.get(s.id).what }))).filter(s => !(s.what.endsWith('limit') && s.v === 'A') && !(s.what === 'override' && s.v === 'V') && !s.what.startsWith('sub-'));
    return `<h2>${t.atMoment(clock(m.at))}</h2><p class="note">${t.stateNote}</p>${table([[t.quantity], [t.value], [t.age, 1], [t.place2]], state.map(s => row([cell(escape(thing(quantities.get(s.id)))), cell(escape(label(s) + value(quantities.get(s.id), s))), cell(age(s.age), 1), `<td class="small">${ref(s.ref)}</td>`])))}
<h2>${t.minutes}</h2><p class="note">${t.minutesNote(clock(m.from), clock(m.to))}</p>${listing(timeline(BigInt(m.from), BigInt(m.to)))}`;
  };
  const summary = () => {
    const rows = ranked(data.changes.quantities).map(q => [q, data.changes.list.filter(c => c.id === q.id).length]);
    return `<h2>${t.changed}</h2><p class="note">${t.changesNote}</p>${table([[t.quantity], [t.path], [t.count, 1], [t.listed, 1], [t.range], [t.lastValue]], rows.map(([q, n]) => row([cell(escape(thing(q))), `<td class="path">${escape(q.series ? q.origin : `${q.origin} ${q.header}`)}</td>`, cell(number(q.count), 1), cell(number(n), 1),
      cell('low' in q ? `${value(q, { v: q.low })} … ${value(q, { v: q.high })}` : ''), cell(escape(label(q.last) + value(q, q.last)))])))}${data.changes.unusable ? `<p class="small">${t.notRead(number(data.changes.unusable))}</p>` : ''}`;
  };

  const said = [t.said.span(duration(data.seconds), full(data.start), full(data.end))];
  if (!data.series.length) said.push(t.said.nothing);
  else {
    const g = data.silences[0];
    said.push(g ? t.said.silence(data.silences.length, duration(g.seconds), g.id ? name(g.id) : t.all, clock(g.from)) : t.said.noSilence);
    if (!data.pairs.some(p => p.compared)) said.push(t.said.alone);
    for (const kind of ['heading', 'position']) {
      const p = data.pairs.find(p => p.kind === kind && p.largest > 0);
      if (p) said.push(t.said.difference(t.kinds[kind], size(p.largest, kind), name(p.left), name(p.right), clock(p.at.ns)));
    }
    for (const g of data.groups) said.push(t.said.group(t.kinds[g.kind], g.ids.map(name).join(', ')));
    if (data.weak) said.push(t.weak);
    const { reading, offset, senders, jumps, zone, range, varies, rules } = data.time, typical = senders.map(s => s.typical);
    if (reading === 'agrees') said.push(t.said.agrees(`${number(Math.max(Math.ceil(Math.max(...range.map(Math.abs)) * 10) / 10, 0.1), 1)} s`));
    if (reading === 'differs' && varies && range[1] - range[0] > rules.jump) said.push(t.said.varies(signed(range[0]), signed(range[1])));
    else if (reading === 'differs') said.push(t.said.differs(plainTime(offset), offset > 0));
    if (reading === 'mixed') said.push(t.said.mixed(signed(Math.min(...typical)), signed(Math.max(...typical))));
    if (zone !== null) said.push(t.said.zone);
    if (jumps.length) {
      const j = jumps.reduce((a, b) => (Math.abs(b.seconds) > Math.abs(a.seconds) ? b : a));
      said.push(t.said.jump(jumps.length, signed(j.seconds), clock(j.ns), j.of < 2 ? t.said.jumpAlone : j.ids.length === j.of ? t.said.jumpAll : t.said.jumpOne(j.ids.map(name).join(', '))));
    }
  }

  if (m) {
    const last = ['speed', 'heading', 'rudder'].map(what => m.state.filter(s => quantities.get(s.id).what === what && s.age <= data.changes.rules.gap).sort((a, b) => quantities.get(b.id).count - quantities.get(a.id).count)[0]).filter(Boolean);
    if (last.length) said.push(t.said.moment(clock(m.at), last.map(s => t.said.last[quantities.get(s.id).what](value(quantities.get(s.id), s))).join(', ')));
  }
  if (data.changes.list.length) said.push(t.said.changes(data.changes.list.length, Boolean(m)));

  const SHOWN = 8, more = list => (list.length > SHOWN ? `<p class="small">${t.more(list.length - SHOWN)}</p>` : '');
  const crowded = data.pairs.filter(p => p.crowded);
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${t.title}</title><style>${STYLE}</style></head><body>
<h1>${t.title}</h1>
${data.files.slice(0, 3).map((f, i) => `<p class="small">${t.record}${data.files.length > 1 ? ' ' + (i + 1) : ''}: <b>${escape(f.name)}</b>, ${number(f.bytes)} B<br><span class="hash">SHA-256 ${f.sha256}</span></p>`).join('')}${data.files.length > 3 ? `<p class="small">${t.more(data.files.length - 3)}</p>` : ''}
<div class="glance"><h2>${t.glance}</h2><ul>${said.map(s => `<li>${escape(s)}</li>`).join('')}</ul></div>
${m ? around() : ''}
<h2>${t.inventory}</h2><p class="note">${t.inventoryNote}</p>
${table([['#'], [t.unknown], [t.path], [t.count, 1], [t.rate, 1], [t.when]], data.series.map(s => row([cell(s.id), cell(`${t.talkers[s.header.slice(0, 2)] ?? t.unknown} ${s.header}, ${t.kinds[s.kind]}`),
    `<td class="path">${escape(s.origin)}</td>`, cell(number(s.count), 1), cell(`${number(s.averageMs / 1000, 1)} s`, 1), cell(presence(s))])))}
<h2>${t.silences}</h2><p class="note">${t.silencesNote(data.rules.silenceMs / 1000)}</p>
${data.silences.length ? table([[t.unknown], [t.from], [t.to], [t.length], [t.place]], data.silences.slice(0, SHOWN).map(g => row([cell(g.id ? name(g.id) : t.all), cell(clock(g.from)), cell(clock(g.to)),
    cell(duration(g.seconds)), cell(g.id ? `${g.before ? ref(g.before) : t.start} → ${g.after ? ref(g.after) : t.end}` : '')]))) + more(data.silences) : `<p>${t.none}</p>`}
<h2>${t.pairs}</h2><p class="note">${t.pairsNote(data.rules.windowMs)}</p>
${data.pairs.length ? table([[t.unknown], [t.compared, 1], [t.median, 1], [t.largest, 1], [t.over], [t.at], [t.repeat]], data.pairs.slice(0, SHOWN).map(p => row([
    cell(`${name(p.left)}<br>${name(p.right)}`), cell(number(p.compared), 1), cell(p.at ? size(p.median, p.kind) : '', 1), cell(p.at ? size(p.largest, p.kind) : '', 1), cell(curve(p)),
    cell(p.largest ? `${clock(p.at.ns)}<br><span class="small">${ref(p.at.left)}, ${ref(p.at.right)}</span>` : ''),
    cell(t.readings[p.repeat.reading] + (p.repeat.compared ? `<br><span class="small">${number(p.repeat.matched)} / ${number(p.repeat.compared)}</span>` : ''))]))) + more(data.pairs) : `<p>${t.said.alone}</p>`}
${crowded.length ? `<p class="small">${[...new Set(crowded.flatMap(p => [p.left, p.right]))].sort((a, b) => a - b).map(name).join(', ')}: ${t.crowded}</p>` : ''}
${data.changes.quantities.length ? summary() + (m ? '' : around()) : ''}
<h2>${t.time}</h2>
${data.time.senders.length ? `<p class="note">${t.timeNote}</p>` + table([[t.unknown], [t.checked, 1], [t.median, 1], [t.band, 1], [t.first, 1], [t.last, 1]], data.time.senders.slice(0, SHOWN).map(s => row([cell(name(s.id)), cell(number(s.count), 1),
    cell(signed(s.typical), 1), cell(`${signed(s.low)} … ${signed(s.high)}`, 1), cell(signed(s.start), 1), cell(signed(s.end), 1)]))) + more(data.time.senders) : `<p>${t.notChecked}</p>`}
${data.time.jumps.length ? table([[t.changes], [t.moment], [t.seen], [t.place]], data.time.jumps.slice(0, SHOWN).map(j => {
    const id = j.ids[0], own = data.time.senders.find(s => s.id === id).jumps.find(x => x.after.ns === j.ns);
    return row([cell(signed(j.seconds)), cell(clock(j.ns)), cell(`${t.of(j.ids.length, j.of)}: ${j.ids.map(name).join(', ')}`), cell(`${ref(own.before.ref)} → ${ref(own.after.ref)}`)]);
  })) + more(data.time.jumps) : ''}
${data.time.senders.some(s => s.weeks) ? `<p>${t.overflow(data.time.senders.filter(s => s.weeks).map(s => name(s.id)).join(', '))}</p>` : ''}
${data.rejected.length || data.unread || data.others.length ? `<h2>${t.aside}</h2>` : ''}
${data.rejected.length ? `<p>${t.rejected}: ${data.rejected.map(r => `${number(r.count)} × ${escape(r.header)} (${escape(r.reason)}, ${ref(r.first)})`).join(', ')}.</p>` : ''}
${data.unread ? `<p>${t.unread(number(data.unread))}.</p>` : ''}
${data.others.length ? `<p>${t.others}: ${data.others.slice(0, 12).map(([h, n]) => `${escape(h)} ${number(n)}`).join(', ')}${data.others.length > 12 ? ' …' : '.'}</p>` : ''}
${data.notes?.length ? `<h2>${t.notes}</h2><p>${data.notes.map(escape).join('<br>')}</p>` : ''}
<h2>${t.limits}</h2><ul class="limits">${[...t.limitList, t.times(data.time.senders.length)].map(x => `<li>${x}</li>`).join('')}</ul>
<p class="small">${t.by}</p>
</body></html>
`;
}
