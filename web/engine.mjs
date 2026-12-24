// Turn dropped files into reports. Runs in the background of the page and uses the tools of this repository.
import { importCaptures } from '../tools/capture.mjs';
import { importLogs, split } from '../tools/import.mjs';
import { inspectNetwork } from '../tools/network.mjs';
import { renderNetwork } from '../tools/network-page.mjs';
import { NEEDED, importVdr } from '../tools/vdr.mjs';
import { readMoment } from '../tools/events.mjs';
import { readShip, shipTemplate } from '../tools/ship.mjs';
import { combineAll, readClock } from '../tools/timeline.mjs';
import { inspect } from '../tools/report.mjs';
import { render } from '../tools/report-page.mjs';
import { syntheticAccident } from '../examples/accident.mjs';
import { SHIP, syntheticBridge, syntheticNetwork } from '../examples/control.mjs';
import { clear, readFileSync, remove, writeFileSync } from './shim.mjs';

const CAPTURES = ['0a0d0d0a', 'a1b2c3d4', 'd4c3b2a1', 'a1b23c4d', '4d3cb2a1'];
const OURS = /\.index\.tsv$|^set-aside\.tsv$|^import\.json$/;      // written by the import tools
const latin1 = bytes => String.fromCharCode.apply(null, bytes);

// Decide what a file is from its first bytes: capture, prepared log, logger file or unknown.
export function recognise({ name, bytes }) {
  if (CAPTURES.includes(Array.from(bytes.subarray(0, 4), b => b.toString(16).padStart(2, '0')).join(''))) return { kind: 'capture' };
  for (const text of latin1(bytes.subarray(0, 32768)).split(/\r?\n/)) {
    const x = split(text, 0);
    if (x.reason) continue;
    if (x.format === 'ISO Z' && !/^[$!\\]/.test(x.sentence)) return { kind: 'prepared' };
    return { kind: 'logger', zone: x.format !== 'ISO Z', label: labelOf(name) };
  }
  return { kind: 'unknown' };
}
// Daily files of one device share a name once their dates are gone.
export function labelOf(name) {
  const plain = name.replace(/\.[^.]*$/, '').replace(/\d{4}-\d\d-\d\d|\d{6,}/g, '').replace(/[^A-Za-z0-9_.-]+/g, '_').replace(/^[^A-Za-z]+|[-_.]+$/g, '').slice(0, 64);
  return !plain || /^(COM\d{1,5}|UDP|TCP)$/.test(plain) ? 'Device' + plain : plain;
}

let parts = [];
const plainNote = s => s.replace('. They are in set-aside.tsv and not in the logs.', ' and left out.').replace(' were written separately. Use --join to compare them in one session.', ' are reported separately.')
  .replace(' Import each device under its own label.', ' Give each device its own name.');

const plainError = s => s.replace(/^Write --clock=same .*/, 'Write the seconds that the capture is ahead of the log, such as 1.5 or -7, or “same” if one computer recorded both.')
  .replace(/^No (sentence|packet with a sentence) of the requested types: .*/, 'No position, heading, rudder, engine, alarm or control message was found in these files.')
  .replace(/^(Limit of .*) No partial report\.$/, '$1 Divide the file into shorter ones.');

// First step. Returns what the page must ask, or the list of reports. A capture of the control network and a log of the bridge may come together.
export function start(files, options = {}) {
  clear();
  parts = [];
  files = files.filter(f => !OURS.test(f.name));
  if (!files.length) throw Error('No recording was chosen.');
  const recorder = files.some(f => f.name === 'Track.txt');
  if (recorder) files = files.filter(f => NEEDED.test(f.name) || recognise(f).kind === 'capture');
  const empty = files.filter(f => !f.bytes.length);
  if (empty.length && !recorder) throw Error(`${empty[0].name} is empty. Leave it out.`);
  const known = files.map(f => ({ ...(recorder && NEEDED.test(f.name) ? { kind: 'recorder' } : recognise(f)), name: f.name, file: f }));
  const unknown = known.find(k => k.kind === 'unknown');
  if (unknown) throw Error(`${unknown.name} was not recognised. It must be a network capture or a text log with a time in every line. Of voyage data recorders only the FURUNO export can be read, as a whole folder with the file Track.txt. Export others as text with the software of the manufacturer.`);
  const captures = known.filter(k => k.kind === 'capture').map(k => k.file), logs = known.filter(k => k.kind !== 'capture'), kinds = new Set(logs.map(k => k.kind));
  if (kinds.size > 1) throw Error('Choose prepared logs or logger files, not both at once.');
  if (kinds.has('logger') && !options.labels) return { ask: logs.map(({ name, label }) => ({ name, label })), zone: logs.some(k => k.zone) };

  const own = readLogs([...kinds][0], logs.map(k => k.file), options), { found, network, join } = readCaptures(captures, options, logs.length > 0);
  parts = [...own, ...found, ...network];
  if (!captures.length) return { parts: parts.map(p => p.name) };
  return { parts: parts.map(p => p.name), join, ...(logs.length && network.length ? { open: parts.length - 1 } : {}) };
}
// The tools read and write files, so give them folders in memory.
const store = (path, f) => { writeFileSync(path, f.bytes, { flag: 'wx' }); return path; };
function readLogs(kind, files, options) {
  if (!kind) return [];
  if (kind === 'prepared') return files.map(f => ({ name: f.name, files: [f] })).sort((a, b) => (a.name < b.name ? -1 : 1));
  let source;
  if (kind === 'recorder') {
    if (new Set(files.map(f => f.name)).size < files.length) throw Error('Choose the folder of one recording only.');
    const paths = files.map(f => store('/in/logs/' + f.name, f));
    source = importVdr({ output: '/out/logs', folder: '/in/logs' });
    paths.forEach(remove);
  } else {
    const paths = files.map((f, i) => store(`/in/logs/${options.labels[i]}/${f.name}`, f));
    source = importLogs({ output: '/out/logs', zone: options.zone ?? null, sources: [...new Set(options.labels)].map(label => ({ label, path: '/in/logs/' + label })) });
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
  const others = new Map();
  for (const f of originals) for (const [h, n] of Object.entries(f.otherSentences ?? {})) others.set(h, (others.get(h) ?? 0) + n);
  data.others = [...others].sort((a, b) => b[1] - a[1]);
  const same = parts.filter(p => p.source === source), own = same.length;
  data.notes = [...(own > 1 ? [`This report covers part ${same.indexOf(part) + 1} of ${own}. The remarks below cover the whole recording.`] : []), ...source.warnings.map(plainNote)];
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
export async function answer({ step, files, options, index, moment, ship, clock }) {
  if (step === 'sample') return options?.network ? { ...start([{ name: 'synthetic-network.pcap', bytes: syntheticNetwork('stranger') }, syntheticBridge('stranger')]), ship: SHIP } : start([syntheticAccident()]);
  if (step === 'start') return start(files, options);
  const part = parts[index], data = part.network ? await networkReport(part, { moment, ship, clock }) : await report(index, moment);
  const both = part.network ? { network: true, template: shipTemplate(part.data), logs: parts.some(p => !p.network && !p.capture) } : {};
  return { page: part.network ? renderNetwork(data) : render(data), data: JSON.stringify(data, null, 1), ...both };
}
if (typeof self !== 'undefined') self.onmessage = async ({ data }) => {
  try { self.postMessage({ id: data.id, result: await answer(data) }); }
  catch (error) { self.postMessage({ id: data.id, error: plainError(error.message) }); }
};
