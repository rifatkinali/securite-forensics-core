// Turn dropped files into reports. Runs in the background of the page and uses the tools of this repository.
import { importCaptures } from '../tools/capture.mjs';
import { AMBIGUOUS, dateOrder, importLogs, split } from '../tools/import.mjs';
import { inspectNetwork } from '../tools/network.mjs';
import { adviceFor, timeless } from '../tools/recorders.mjs';
import { renderNetwork } from '../tools/network-page.mjs';
import { NEEDED, importVdr } from '../tools/vdr.mjs';
import { RAW, layoutOf } from '../tools/vdr-raw.mjs';
import { CHANGES, readMoment } from '../tools/events.mjs';
import { readShip, shipTemplate } from '../tools/ship.mjs';
import { combineAll, readClock } from '../tools/timeline.mjs';
import { inspect } from '../tools/report.mjs';
import { render } from '../tools/report-page.mjs';
import { syntheticAccident } from '../examples/accident.mjs';
import { SHIP, syntheticBridge, syntheticNetwork } from '../examples/control.mjs';
import { clear, readFileSync, remove, writeFileSync } from './shim.mjs';

const CAPTURES = ['0a0d0d0a', 'a1b2c3d4', 'd4c3b2a1', 'a1b23c4d', '4d3cb2a1'];
const OURS = /\.index\.tsv$|^set-aside\.tsv$|^import\.json$/;      // written by the import tools
const PREPARED = /^\s*(?:[A-Za-z][A-Za-z0-9_.-]{0,63}|(?:[A-Za-z0-9_.-]{1,64}\s+)?(?:COM\d{1,5}|UDP|TCP)):[ \t]+[$!\\]/;      // the labels that the core reads
const latin1 = bytes => String.fromCharCode.apply(null, bytes);

// Files of the same name in different folders get their folder in the name. This mark stands for “/”, because the tools cut a path there.
const SLASH = '\ue000', plain = s => s.replaceAll(SLASH, '/');

// Decide what a file is: capture, prepared log, logger file or unknown. A line with a time but no message, such as a start line of the logger, decides nothing.
export function recognise({ name, bytes }) {
  if (CAPTURES.includes(Array.from(bytes.subarray(0, 4), b => b.toString(16).padStart(2, '0')).join(''))) return { kind: 'capture' };
  let dated = null, rest = '';
  for (let at = 0; at < bytes.length && (dated || !at); at += 32768) {
    const rows = (rest + latin1(bytes.subarray(at, at + 32768))).split(/\r\n?|\n/);
    rest = at + 32768 < bytes.length ? rows.pop().slice(0, 32768) : '';
    for (const text of rows) {
      const x = split(text, 0);
      if (x.reason) continue;
      const logger = { kind: 'logger', zone: x.format !== 'ISO Z', dated: x.format === AMBIGUOUS ? `${x.g.m}/${x.g.d}/${x.g.y}` : null, label: labelOf(name) };
      if (/^\s*[$!\\]/.test(x.sentence)) return logger;
      if (x.format === 'ISO Z' && PREPARED.test(x.sentence)) return { kind: 'prepared' };
      dated ??= { ...logger, bare: true };
      const between = /^(.*?)[$!][A-Z0-9]{3,10},/.exec(x.sentence);
      if (between) dated.between ??= between[1].replace(/[^ -~]/g, '?').trim().slice(0, 40);
    }
  }
  return dated ?? { kind: 'unknown' };
}
// Messages that stand only behind another text would be left out by the core, and the report would say that the file holds none.
const between = (name, text) => Error(`${name} has the text “${text}” between the time and the message. The page cannot read such lines. Export them without it. Or change a copy: write the time as 2024-02-11T00:00:00.100Z and then the device with a colon and a blank, such as “GYRO-1: ”, without blanks in the name.`);
// Daily files of one device share a name once their dates are gone.
export function labelOf(name) {
  const plain = name.replace(/\.[^.]*$/, '').replace(/\d{4}-\d\d-\d\d|\d{6,}/g, '').replace(/[^A-Za-z0-9_.-]+/g, '_').replace(/^[^A-Za-z]+|[-_.]+$/g, '').slice(0, 64);
  return !plain || /^(COM\d{1,5}|UDP|TCP)$/.test(plain) ? 'Device' + plain : plain;
}

// The name in the report and the suggested device. One device can have one folder for each day, so folders that are only a date do not count.
function apart(files) {
  return files.map(f => {
    const twins = files.filter(x => x.name === f.name);
    if (twins.length < 2) return f;
    if (!twins.every(x => x.path) || new Set(twins.map(x => x.path)).size < twins.length) return { ...f, name: `${f.name} (no. ${twins.indexOf(f) + 1})`, label: labelOf(f.name) };
    const ways = twins.map(x => x.path.split('/')), own = f.path.split('/').slice(0, -1).filter((p, i) => !ways.every(w => w[i] === p));
    return { ...f, name: f.path.replaceAll('/', SLASH), label: labelOf([...own, f.name].join('_')) };
  });
}
// The files beside the export of a voyage data recorder. Another log would be left out without being missed, so it is refused.
function look(files) {
  const kinds = files.map(f => recognise(f)), log = files[kinds.findIndex(k => ['logger', 'prepared'].includes(k.kind) && (!k.bare || k.between !== undefined))];
  if (log) throw Error(`${log.path ?? log.name} is a log and was chosen together with the export of a voyage data recorder. The page cannot read both at once. Choose only the files of the export, or only the other logs.`);
  return kinds.map(k => k.kind);
}

// First and last time in a file, as `read` finds it in a line. A line ends as in the core, also at a single carriage return.
function ends(bytes, read) {
  const stop = i => bytes[i] === 10 || bytes[i] === 13;
  let first = null, last = null;
  for (let i = 0; i < bytes.length && first === null;) { let end = i; while (end < bytes.length && !stop(end)) end++; first = read(bytes.subarray(i, end)); i = end + 1; }
  for (let end = bytes.length; end > 0 && last === null;) { let i = end; while (i > 0 && !stop(i - 1)) i--; last = read(bytes.subarray(i, end)); end = i - 1; }
  return [first ?? NaN, last ?? NaN];
}
// Files of one device follow each other. If files with the same suggested device were written at the same time, each gets its own number.
function distinct(logs) {
  const read = bytes => { const x = split(latin1(bytes.subarray(0, 4100)), 0); return x.reason ? null : x.minute * 60 + x.ns / 1e9; }, used = new Set(logs.map(k => k.label));
  for (const label of [...used]) {
    const same = logs.filter(k => k.label === label), spans = same.length > 1 ? same.map(k => ends(k.file.bytes, read)).sort((a, b) => a[0] - b[0]) : [];
    let [from, to] = spans[0] ?? [], n = 0;
    if (!spans.slice(1).some(([a, b]) => { const both = Math.min(b, to) - a > 0.1 * Math.min(b - a, to - from); if (b > to) [from, to] = [a, b]; return both; })) continue;
    for (const k of same) { do k.label = `${label.slice(0, 58)}_${++n}`; while (used.has(k.label)); used.add(k.label); }
  }
  return logs;
}

// An example of a date that can be read in two ways, if no file with the same suggested device shows the order.
function undecided(logs) {
  const order = ({ bytes }) => { for (let i = 0; i < bytes.length; i += 1 << 22) { const o = dateOrder(latin1(bytes.subarray(Math.max(i - 12, 0), i + (1 << 22)))); if (o) return o; } return null; };
  return logs.filter(k => k.dated && !order(k.file)).map(k => k.dated)[0] ?? null;
}

// Which of these files belong to the recording of a JRC or Danelec recorder? The first 4 KB of each are enough.
function exported(files) {
  const own = files.map(f => ({ f, path: f.path ?? f.name, head: () => f.bytes.subarray(0, 4096) })).filter(x => RAW.test(x.path)), found = layoutOf(own);
  return files.map(f => Boolean(found?.files.some(x => x.f === f)));
}
let parts = [];
const plainNote = s => s.replace('. They are in set-aside.tsv and not in the logs.', ' and left out.').replace(' were written separately. Use --join to compare them in one session.', ' are reported separately.')
  .replace(' Import each device under its own label.', ' Give each device its own name.');

const plainError = s => plain(s).replace(/^Write the time as .*/, 'Write the time as 2026-03-14 22:16:00 and choose its clock beside it.')
  .replace(/^Write --clock=same .*/, 'Write the seconds that the capture is ahead of the log, such as 1.5 or -7, or “same” if one computer recorded both.')
  .replace(/^No (sentence|packet with a sentence) of the requested types: .*/, 'No position, heading, rudder, engine, alarm or control message was found in these files.')
  .replace(/^(Limit of .*) No partial report\.$/, '$1 Divide the file into shorter ones.');

// First step. Returns what the page must ask, or the list of reports. A capture of the control network and a log of the bridge may come together.
export function start(files, options = {}) {
  clear();
  parts = [];
  files = files.filter(f => !OURS.test(f.name));
  if (!files.length) throw Error('No recording was chosen.');
  const track = files.some(f => f.name === 'Track.txt'), raw = track ? null : exported(files), recorder = track || raw.some(Boolean), own = files.filter((f, i) => (track ? NEEDED.test(f.name) : raw[i])), chosen = new Set(own);
  let left = options.left ?? 0;
  const names = files.map(f => f.path ?? f.name);
  if (recorder) {
    const others = files.filter(f => !chosen.has(f)), kinds = look(others), found = others.filter((f, i) => kinds[i] === 'capture');
    left += others.length - found.length;
    files = [...own, ...apart(found)];
  } else files = apart(files);
  const known = files.map(f => ({ ...(chosen.has(f) ? { kind: 'recorder' } : f.bytes.length ? { ...recognise(f), ...(f.label && { label: f.label }) } : { kind: 'empty' }), name: f.path ?? f.name, file: f }));
  const unknown = known.filter(k => k.kind === 'unknown'), hint = k => adviceFor([k.name], names), wrong = unknown.find(hint) ?? known.find(k => k.kind === 'empty') ?? unknown[0];
  if (wrong) {
    // Name the file, what to ask for, and what can be read without it.
    const good = known.find(k => !['unknown', 'empty'].includes(k.kind));
    throw Error([wrong.kind === 'empty' ? `${wrong.name} is empty.` : `${wrong.name} was not recognised.`, hint(wrong) ?? (wrong.kind === 'empty' ? '' : timeless(wrong.file.bytes)
      ?? 'It must be a network capture or a text log with a time in every line. Of voyage data recorders the exports of FURUNO and some files of JRC and Danelec can be read. Choose the whole folder. Export others as text with the software of the manufacturer.'),
      good ? `Leave it out to read the files that were recognised, such as ${good.name}.` : wrong.kind === 'empty' && 'Leave it out.'].filter(Boolean).join(' '));
  }
  const behind = known.find(k => k.between !== undefined);
  if (behind) throw between(behind.name, behind.between);
  const captures = known.filter(k => k.kind === 'capture').map(k => k.file), logs = known.filter(k => k.kind !== 'capture'), kinds = new Set(logs.map(k => k.kind));
  if (kinds.size > 1) throw Error('Choose prepared logs or logger files, not both at once.');
  if (kinds.has('logger') && !options.labels) return { ask: distinct(logs).map(({ name, label }) => ({ name, label })), zone: logs.some(k => k.zone), dates: undecided(logs) };

  const reports = readLogs([...kinds][0], logs.map(k => k.file), { ...options, left }), { found, network, join } = readCaptures(captures, options, logs.length > 0);
  parts = [...reports, ...found, ...network];
  const titles = parts.map(p => plain(p.name));
  if (!captures.length) return { parts: titles };
  return { parts: titles, join, ...(logs.length && network.length ? { open: parts.length - 1 } : {}) };
}
// The tools read and write files, so give them folders in memory.
const store = (path, f) => { writeFileSync(path, f.bytes, { flag: 'wx' }); return path; };
function readLogs(kind, files, options) {
  if (!kind) return [];
  if (kind === 'prepared') return files.map(f => ({ name: f.name, files: [f] })).sort((a, b) => (a.name < b.name ? -1 : 1));
  let source;
  if (kind === 'recorder') {
    const track = files.some(f => f.name === 'Track.txt'), place = f => (track ? f.name : f.path ?? f.name);
    if (new Set(files.map(place)).size < files.length) throw Error('Choose the folder of one recording only.');
    const paths = files.map(f => store('/in/logs/' + place(f), f));
    source = importVdr({ output: '/out/logs', folder: '/in/logs' });
    if (options.left) source.warnings.push(`${options.left === 1 ? 'One other file was' : `${options.left} other files were`} chosen with the export and not read. ${options.left === 1 ? 'It was' : 'They were'} not recognised as a log or a network capture.`);
    paths.forEach(remove);
  } else {
    const paths = files.map((f, i) => store(`/in/logs/${options.labels[i]}/${f.name}`, f));
    source = importLogs({ output: '/out/logs', zone: options.zone ?? null, dates: options.dates || null, sources: [...new Set(options.labels)].map(label => ({ label, path: '/in/logs/' + label })) });
    if (options.zone) source.warnings.unshift(`The logger clock was entered as UTC${options.zone === '+00:00' ? '' : options.zone}. The times of lines without a time zone were converted with it.`);
    paths.forEach(remove);
  }
  return source.blocks.map(p => ({ name: p.name, prepared: '/out/logs/', source }));
}
// Captures can hold navigation messages, control messages or both. Each gets its own report.
function readCaptures(files, options, mixed) {
  if (!files.length) return { found: [], network: [], join: false };
  const buffers = files.map((f, i) => store(`/in/${i}/${f.name}`, f)), data = inspectNetwork(buffers), control = data.messages || Object.keys(data.others).length;
  let source = null;
  try { source = importCaptures({ output: '/out/captures', files: buffers, text: true, join: Boolean(options.join) }); }
  catch (error) { if (!control && !mixed || !/^No packet with a sentence/.test(error.message)) throw error; }
  if (!source && !control) throw Error('No navigation or control message was found in the captures. Leave them out to see the report of the logs.');
  return { found: (source?.parts ?? []).map(p => ({ name: p.name, prepared: '/out/captures/', source, capture: true })), network: control ? [{ name: 'Network commands', network: buffers, data }] : [],
    join: Boolean(source) && !options.join && source.interfaces.filter(i => i.kept).length > 1 };
}

// Second step. The data of one report, with places in the files that were chosen.
export async function report(index, moment = null) {
  const part = parts[index], { source } = part, options = { at: moment ? readMoment(moment) : null };
  if (!part.prepared) return inspect(part.files, options);
  const data = await inspect([{ name: part.name, bytes: new Uint8Array(readFileSync(part.prepared + part.name)) }], options);
  const rows = readFileSync(part.prepared + part.name.replace(/\.log$/, '.index.tsv')).toString('latin1').split('\n');
  const packets = source.parts !== undefined;
  const place = ref => {
    if (!ref) return ref;
    const [file, number, byte] = rows[ref.line].split('\t').map(Number);    // row 0 is the heading
    return { file, line: packets ? null : number, packet: packets ? number : null, byte };
  };
  for (const s of [...data.series.flatMap(s => s.silent), ...data.silences]) { s.before = place(s.before); s.after = place(s.after); }
  for (const p of data.pairs) if (p.at) { p.at.left = place(p.at.left); p.at.right = place(p.at.right); }
  for (const r of data.rejected) r.first = place(r.first);
  for (const j of data.time.senders.flatMap(s => s.jumps)) { j.before.ref = place(j.before.ref); j.after.ref = place(j.after.ref); }
  for (const c of data.changes.list) for (const p of [c.from, c.to, c.answer]) if (p?.ref) p.ref = place(p.ref);
  for (const q of data.changes.quantities) { q.first.ref = place(q.first.ref); q.last.ref = place(q.last.ref); }
  for (const s of data.moment?.state ?? []) s.ref = place(s.ref);
  const originals = source.files ?? (packets ? source.sources : source.sources.flatMap(s => s.files));
  data.files = originals.map(({ name, sha256, bytes }) => ({ name, sha256, bytes }));
  if (source.closed?.length) data.closed = source.closed;
  const others = new Map();
  for (const f of originals) for (const [h, n] of Object.entries(f.otherSentences ?? {})) others.set(h, (others.get(h) ?? 0) + n);
  data.others = [...others].sort((a, b) => b[1] - a[1]);
  const same = parts.filter(p => p.source === source), own = same.length;
  if (own > 1) data.part = `${same.indexOf(part) + 1} of ${own}`;
  data.notes = [...(own > 1 ? [`This report covers part ${same.indexOf(part) + 1} of ${own}. Above, “the recording” means this part only. The remarks below cover the whole recording.`] : []), ...source.warnings.map(plainNote)];
  return data;
}

// The report of the control network. With a time of the event, the changes on the bridge at that time go on the same time line.
async function networkReport(part, { moment, ship, clock }) {
  const at = moment ? readMoment(moment) : null, data = at || ship ? inspectNetwork(part.network, { at, ship: ship ? readShip(ship) : null }) : part.data, given = clock ? readClock(clock) : null;
  // All parts of all logs. Parts with one source come from one recording and share its clock.
  const logs = [];
  if (at) for (const [i, p] of parts.entries()) if (!p.network) logs.push({ nav: p.nav ??= await report(i), given: p.capture ? 'same' : given, source: p.source ?? p });
  if (logs.length) data.timeline = combineAll(data, logs);
  return data;
}
// The text of the list with its byte order mark, so that the digest is that of the file. Another encoding would give wrong names and another digest.
function listText(list) {
  if (!list || typeof list === 'string') return list;
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(list);
  if (text.includes('\ufffd') && !/^(PK\x03\x04|\ufffd\ufffd\x11)/.test(text)) throw Error('The list of the ship holds letters that cannot be read. Save it as “CSV UTF-8” or as text in UTF-8 and choose it again.');
  return text;
}

// First and last time of a part in seconds. Every part except the network commands is a log.
const seconds = bytes => {
  const m = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(\.\d{1,9})?Z\s[\t -~]*$/.exec(latin1(bytes.subarray(0, 4100))), t = m ? Date.parse(m[1] + 'Z') : NaN;
  return Number.isFinite(t) ? t / 1000 + Number(m[2] ?? 0) : null;
};
const spanOf = part => (part.network ? [part.data.start.t, part.data.end.t] : ends(part.prepared ? readFileSync(part.prepared + part.name) : part.files[0].bytes, seconds));
// Find the part for the time of the event. With `keep` the part was chosen by the person and stays, also if the time does not fit.
function locate(index, moment, keep) {
  if (!moment) return { index, moment: null };
  const day = /^\s*(\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))/.exec(moment)?.[1];
  if (day && new Date(day + 'T00:00:00Z').toISOString().slice(0, 10) !== day) throw Error('This date is not in the calendar.');
  const at = Number(readMoment(moment)) / 1e9, own = parts[index], covers = p => { const [a, b] = spanOf(p); return at >= a && at <= b; };
  if (covers(own)) return { index, moment };
  if (keep) return { index, moment: null, note: 'This part does not cover the time of the event. The report does not use it.' };
  const same = parts.filter(p => p === own || own.source && p.source === own.source), better = same.find(covers), others = parts.filter(covers);
  if (better) return { index: parts.indexOf(better), moment, note: `Part ${parts.indexOf(better) + 1} covers this time and was opened.` };
  if (others.length) throw Error(`The chosen time is not in this part. By its own clock ${others.map(p => `“${p.name}”`).join(' and ')} covers it. Choose it beside “Part”.`);
  const [begins, stops] = [0, 1].map(k => same.map(p => spanOf(p)[k]).filter(Number.isFinite)), text = t => new Date(Math.round(t * 1000)).toISOString().replace('T', ' ').replace(/(\.000)?Z$/, '');
  const before = stops.filter(t => t < at), after = begins.filter(t => t > at);
  if (before.length && after.length) throw Error(`No part of the recording covers the chosen time. One part ends at ${text(Math.max(...before))} and the next begins at ${text(Math.min(...after))} (UTC).`);
  if (!before.length && !after.length) throw Error('The chosen time is outside the recording.');
  throw Error(`The chosen time is outside the recording. ${same.length < parts.length ? `“${own.name}”` : 'It'} covers ${text(Math.min(...begins))} to ${text(Math.max(...stops))} (UTC).`);
}
// A part can end shortly before the event or begin shortly after it. What the other parts hold of these minutes must not be missed.
function beside(part, moment) {
  const at = Number(readMoment(moment)) / 1e9, near = parts.filter(p => p !== part && !p.network && p.source === part.source).filter(p => { const [a, b] = spanOf(p); return a <= at + CHANGES.after && b >= at - CHANGES.before; });
  return near.length ? `${near.map(p => `“${p.name.replace(/\.log$/, '')}”`).join(' and ')} also ${near.length > 1 ? 'hold' : 'holds'} messages from the ${CHANGES.before / 60} min before or the ${CHANGES.after / 60} min after this time. They are not in this report.` : null;
}

export async function answer({ step, names, files, options, index, moment, keep, ship, clock }) {
  if (step === 'advice') return adviceFor(names);
  if (step === 'look') return look(files);
  if (step === 'exported') return exported(files);
  if (step === 'sample') return options?.network ? { ...start([{ name: 'synthetic-network.pcap', bytes: syntheticNetwork('stranger') }, syntheticBridge('stranger')]), ship: SHIP } : start([syntheticAccident()]);
  if (step === 'start') return start(files, options);
  const found = locate(index, moment, keep), part = parts[found.index], data = part.network ? await networkReport(part, { moment: found.moment, ship: listText(ship), clock }) : await report(found.index, found.moment);
  const near = part.network || !found.moment ? null : beside(part, found.moment), note = [found.note, near].filter(Boolean).join(' ');
  if (near) data.notes = [near, ...(data.notes ?? [])];
  const both = part.network ? { network: true, template: shipTemplate(part.data), logs: parts.some(p => !p.network && !p.capture) } : {};
  return { index: found.index, ...(note && { note: plain(note) }), page: plain(part.network ? renderNetwork(data) : render(data)), data: plain(JSON.stringify(data, null, 1)), ...both };
}
if (typeof self !== 'undefined') self.onmessage = async ({ data }) => {
  try { self.postMessage({ id: data.id, result: await answer(data) }); }
  catch (error) { self.postMessage({ id: data.id, error: plainError(error.message) }); }
};
