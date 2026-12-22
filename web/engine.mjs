// Turn dropped files into reports. Runs in the background of the page and uses the tools of this repository.
import { importCaptures } from '../tools/capture.mjs';
import { importLogs, split } from '../tools/import.mjs';
import { NEEDED, importVdr } from '../tools/vdr.mjs';
import { readMoment } from '../tools/events.mjs';
import { inspect } from '../tools/report.mjs';
import { render } from '../tools/report-page.mjs';
import { syntheticAccident } from '../examples/accident.mjs';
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

let parts = [], source = null;
const plainNote = s => s.replace('. They are in set-aside.tsv and not in the logs.', ' and left out.').replace(' were written separately. Use --join to compare them in one session.', ' are reported separately.')
  .replace(' Import each device under its own label.', ' Give each device its own name.');

const plainError = s => s.replace(/^No (sentence|packet with a sentence) of the requested types: .*/, 'No position, heading, rudder, engine or alarm message was found in these files.')
  .replace(/^(Limit of .*) No partial report\.$/, '$1 Divide the file into shorter ones.');

// First step. Returns what the page must ask, or the list of reports.
export function start(files, options = {}) {
  clear();
  parts = []; source = null;
  files = files.filter(f => !OURS.test(f.name));
  if (!files.length) throw Error('No recording was chosen.');
  if (files.some(f => f.name === 'Track.txt')) {
    files = files.filter(f => NEEDED.test(f.name));
    if (new Set(files.map(f => f.name)).size < files.length) throw Error('Choose the folder of one recording only.');
    for (const f of files) writeFileSync('/in/' + f.name, f.bytes);
    source = importVdr({ output: '/out', folder: '/in' });
    files.forEach(f => remove('/in/' + f.name));
    parts = source.blocks.map(p => ({ name: p.name, prepared: true }));
    return { parts: parts.map(p => p.name) };
  }
  const empty = files.filter(f => !f.bytes.length);
  if (empty.length) throw Error(`${empty[0].name} is empty. Leave it out.`);
  const known = files.map(f => ({ ...recognise(f), name: f.name }));
  const unknown = known.find(k => k.kind === 'unknown');
  if (unknown) throw Error(`${unknown.name} was not recognised. It must be a network capture or a text log with a time in every line. Of voyage data recorders only the FURUNO export can be read, as a whole folder with the file Track.txt. Export others as text with the software of the manufacturer.`);
  const kinds = new Set(known.map(k => k.kind));
  if (kinds.size > 1) throw Error('Choose captures or logs, not both at once.');
  const [kind] = kinds;
  if (kind === 'prepared') {
    parts = files.map(f => ({ name: f.name, files: [f] })).sort((a, b) => (a.name < b.name ? -1 : 1));
    return { parts: parts.map(p => p.name) };
  }
  if (kind === 'logger' && !options.labels) return { ask: known.map(({ name, label }) => ({ name, label })), zone: known.some(k => k.zone) };

  // The tools read and write files, so give them folders in memory.
  const buffers = files.map((f, i) => {
    const folder = kind === 'capture' ? `/in/${i}` : `/in/${options.labels[i]}`, path = `${folder}/${f.name}`;
    writeFileSync(path, f.bytes, { flag: 'wx' });
    return path;
  });
  source = kind === 'capture' ? importCaptures({ output: '/out', files: buffers, text: true, join: Boolean(options.join) })
    : importLogs({ output: '/out', zone: options.zone ?? null, sources: [...new Set(options.labels)].map(label => ({ label, path: '/in/' + label })) });
  buffers.forEach(remove);
  parts = (source.parts ?? source.blocks).map(p => ({ name: p.name, prepared: true }));
  return { parts: parts.map(p => p.name), join: kind === 'capture' && !options.join && source.interfaces.filter(i => i.kept).length > 1 };
}

// Second step. The data of one report, with places in the files that were chosen.
export async function report(index, moment = null) {
  const part = parts[index], options = { at: moment ? readMoment(moment) : null };
  if (!part.prepared) return inspect(part.files, options);
  const data = await inspect([{ name: part.name, bytes: new Uint8Array(readFileSync('/out/' + part.name)) }], options);
  const rows = readFileSync('/out/' + part.name.replace(/\.log$/, '.index.tsv')).toString('latin1').split('\n');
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
  data.notes = [...(parts.length > 1 ? [`This report covers part ${index + 1} of ${parts.length}. The remarks below cover the whole recording.`] : []), ...source.warnings.map(plainNote)];
  return data;
}

export async function answer({ step, files, options, index, moment }) {
  if (step === 'sample') return start([syntheticAccident()]);
  if (step === 'start') return start(files, options);
  const data = await report(index, moment);
  return { page: render(data), data: JSON.stringify(data, null, 1) };
}
if (typeof self !== 'undefined') self.onmessage = async ({ data }) => {
  try { self.postMessage({ id: data.id, result: await answer(data) }); }
  catch (error) { self.postMessage({ id: data.id, error: plainError(error.message) }); }
};
