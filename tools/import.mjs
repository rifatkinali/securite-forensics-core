// Prepare logger files for a session comparison. See docs/IMPORT.md.
// Usage: node tools/import.mjs OUTPUT [--types=GGA,HDT,...] [--zone=+00:00] [--dates=day|month] LABEL=PATH...
import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { adviceFor, timeless } from './recorders.mjs';
import { DEFAULT_TYPES, add, atReturns, below, blockLength, blockWriter, command, compared, outputFolder, printable, typePattern, visible, writeReport } from './shared.mjs';

const FORMATS = {
  'ISO Z': /^(?<y>\d{4})-(?<m>\d\d)-(?<d>\d\d)T(?<H>\d\d):(?<M>\d\d):(?<S>\d\d)(?<f>\.\d{1,9})?Z (?<s>.*)$/s,
  'DD or MM first': /^(?<m>\d\d)\/(?<d>\d\d)\/(?<y>\d{4}),(?<H>\d\d):(?<M>\d\d):(?<S>\d\d)(?<f>\.\d{1,9})?,(?<s>.*)$/s,
  'NAV': /^NAV (?<y>\d{4})\/(?<m>\d\d)\/(?<d>\d\d) (?<H>\d\d):(?<M>\d\d):(?<S>\d\d)(?<f>\.\d{1,9})? (?<dev>\S+) (?<s>.*)$/s,
  'YYYY-MM-DD': /^(?<y>\d{4})-(?<m>\d\d)-(?<d>\d\d)[ T](?<H>\d\d):(?<M>\d\d):(?<S>\d\d)(?<f>\.\d{1,9})?, ?(?<s>[$!\\].*)$/s,
  // Written by the software of a voyage data recorder. The number after the time is the channel, so one file holds several devices.
  'YYYY/MM/DD': /^(?<y>\d{4})\/(?<m>\d\d)\/(?<d>\d\d) (?<H>\d\d):(?<M>\d\d):(?<S>\d\d)(?<f>\.\d{1,9})?,(?<ch>\d{1,3}),(?<s>.*)$/s
};
const patterns = Object.entries(FORMATS);
const two = n => String(n).padStart(2, '0');

// Yield [text, line number, byte offset, cut]. One character is one byte. `cut` is true for what follows a single carriage return.
function* lines(path, hash) {
  const fd = openSync(path, 'r'), buffer = Buffer.alloc(1 << 22);
  try {
    let rest = '', offset = 0, number = 0;
    function* line(text, byte) { let cut = false; for (const [part, at] of atReturns(text)) { yield [part, ++number, byte + at, cut]; cut = true; } }
    for (let n; (n = readSync(fd, buffer)) > 0;) {
      const part = buffer.subarray(0, n);
      hash?.update(part);
      const text = rest + part.toString('latin1');
      let start = 0;
      for (let end; (end = text.indexOf('\n', start)) >= 0; start = end + 1) {
        const one = text.slice(start, text[end - 1] === '\r' && end > start ? end - 1 : end);
        if (one.includes('\r')) yield* line(one, offset + start); else yield [one, ++number, offset + start, false];
      }
      offset += start;
      rest = text.slice(start);
    }
    if (rest) yield* line(rest, offset);
  } finally { closeSync(fd); }
}

const days = new Map();
function day(y, m, d) {                                           // minutes since 1970, or null
  const key = y + m + d;
  if (!days.has(key)) {
    const t = Date.UTC(+y, m - 1, +d), back = new Date(t);
    days.set(key, back.getUTCMonth() === m - 1 && back.getUTCDate() === +d ? t / 60000 : null);
  }
  return days.get(key);
}
// Dates such as 02/11/2024 can be read in two ways. A number above 12 in one of the files of a device shows the order.
export const AMBIGUOUS = 'DD or MM first';
export function dateOrder(text) {
  for (const [, a, b] of text.matchAll(/(?:^|[\r\n])(\d\d)\/(\d\d)\/\d{4},/g)) { if (a > 12) return 'day'; if (b > 12) return 'month'; }
  return null;
}
function orderOf(path) {
  const fd = openSync(path, 'r'), buffer = Buffer.alloc(1 << 22);
  try {
    let rest = '';
    for (let n; (n = readSync(fd, buffer)) > 0;) {
      const text = rest + buffer.subarray(0, n).toString('latin1'), order = dateOrder(text);
      if (order) return order;
      rest = text.slice(-12);
    }
    return null;
  } finally { closeSync(fd); }
}
// Split the logger prefix from the sentence. The digits of the second are kept as recorded.
export function split(text, zone, dates = 'month') {
  for (const [format, pattern] of patterns) {
    const g = pattern.exec(text)?.groups;
    if (!g) continue;
    if (format === AMBIGUOUS && dates === 'day') [g.m, g.d] = [g.d, g.m];
    const date = day(g.y, g.m, g.d);
    if (date === null || g.H > 23 || g.M > 59 || g.S > 60) return { format, g, reason: 'Invalid time' };
    const minute = date + g.H * 60 + +g.M - (format === 'ISO Z' ? 0 : zone);
    return { format, g, minute, ns: g.S * 1e9 + +(g.f ?? '.').slice(1).padEnd(9, '0'), sentence: g.s };
  }
  return { reason: 'No supported time prefix' };
}

function files(path) {
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path, { withFileTypes: true }).filter(e => e.isFile()).map(e => join(path, e.name)).sort();
}
// What to ask for instead, if the name of the file, its first lines or the names beside it show it.
function advice(path, file) {
  const names = file ? [] : below(path), beside = file && statSync(path).isDirectory() ? files(path) : [];
  if (!file) return adviceFor(names.length ? names : [path]);
  const start = Buffer.alloc(32768), fd = openSync(file, 'r');
  try { return adviceFor([file], beside) ?? timeless(start.subarray(0, readSync(fd, start, 0, start.length))) ?? adviceFor(beside); } finally { closeSync(fd); }
}
function firstTime(path, zone, dates) {
  for (const [text] of lines(path)) {
    const x = split(text, zone, dates);
    if (!x.reason && x.g.S !== '60') return x.minute * 6e10 + x.ns;
  }
  return null;
}

// Yield the kept lines of one source in recorded order. `note` receives everything else.
// Every channel of a logger has its own order. Lines of different channels can be a little out of order, so they are sorted.
const AHEAD = 60, APART = 10;             // seconds: a jump ahead that is checked against the next line, and how far channels may be apart
const apart = (a, b) => (a.minute - b.minute) * 60 + (a.ns - b.ns) / 1e9;
function* read(source, wanted, zone, note) {
  const last = new Map();                                          // the last line of every channel
  let waiting = [], newest = null, gone = null, ahead = null;
  const ready = [];
  const use = row => {
    if (!row.channel) { ready.push(row); return; }
    if (gone && apart(row, gone) < 0) { note.aside(row, `More than ${APART} s behind another channel`); return; }
    waiting.push(row);
    if (waiting.length < 2 || waiting.length % 64 && apart(newest, waiting[0]) <= 2 * APART) return;
    release(x => apart(newest, x) > APART);
  };
  const release = old => {
    waiting.sort((a, b) => a.minute - b.minute || a.ns - b.ns);
    const n = waiting.findIndex(x => !old(x)), out = n < 0 ? waiting : waiting.slice(0, n);
    waiting = n < 0 ? [] : waiting.slice(n);
    ready.push(...out);
    gone = out.at(-1) ?? gone;
  };
  const accept = row => { last.set(row.channel, row); if (!newest || apart(row, newest) > 0) newest = row; use(row); };
  // A line far ahead of all others is used once the next one does not show that its time is wrong.
  const settle = () => { if (ahead) { const row = ahead; ahead = null; accept(row); } };
  for (const file of source.files) {
    const hash = createHash('sha256');
    for (const [text, line, byte, cut] of lines(file.path, hash)) {
      if (cut) note.cut(file);
      const x = split(text, zone, source.dates), at = { file, line, byte, text };
      if (x.format) note.format(file, x);
      if (x.reason) { note.aside(at, x.reason); continue; }
      // The core refuses the entire log if it contains a NUL. Preserve the line in the review table.
      if (x.sentence.includes('\0')) { note.aside(at, 'NUL byte in sentence'); continue; }
      note.line(file, x.sentence);
      if (!wanted.test(x.sentence)) continue;
      const channel = x.g.ch ?? '', leap = x.g.S === '60';          // the core excludes and counts these
      const iso = new Date(x.minute * 60000).toISOString().slice(0, 17);
      const row = { minute: x.minute, ns: x.ns, file, line, byte, leap, channel, source: text, text: `${iso}${x.g.S}${x.g.f ?? ''}Z ${source.label}${channel && '_' + channel}: ${x.sentence}\n` };
      if (leap) {
        settle();
        note.leap(file);
        const { minute, ns } = last.get(channel) ?? { minute: x.minute, ns: 59e9 };
        use({ ...row, minute, ns });
      } else {
        if (ahead && apart(ahead, row) > AHEAD && !(last.has(channel) && apart(row, last.get(channel)) < 0)) {
          note.aside(ahead, 'Time jumps ahead in this line only');
          ahead = null;
        }
        settle();
        const before = last.get(channel);
        if (before && apart(row, before) < 0) { note.aside(at, 'Time runs backwards', -apart(row, before)); continue; }
        if (!newest || apart(row, newest) > AHEAD) ahead = row; else accept(row);
      }
      if (ready.length) { yield* ready; ready.length = 0; }
    }
    note.done(file, hash.digest('hex'));
  }
  settle();
  release(() => true);
  yield* ready;
}

export function importLogs({ output, sources, types = DEFAULT_TYPES, zone = null, dates = null }) {
  if (!sources.length) throw Error('Name at least one source as LABEL=PATH.');
  const wanted = typePattern(types);
  const zoned = zone === null ? null : /^([+-])(\d\d):([0-5]\d)$/.exec(zone);
  if (zone !== null && (!zoned || zoned[2] > 14)) throw Error('Write the zone as +00:00.');
  if (![null, 'day', 'month'].includes(dates)) throw Error('Write --dates=day for dates such as 31/12/2026, or --dates=month for 12/31/2026.');
  const shift = zoned ? (zoned[1] + '1') * (zoned[2] * 60 + +zoned[3]) : 0;
  output = outputFolder(output);

  // Order the files of each source by their first recorded time.
  const labels = new Set(), warnings = [], all = [];
  sources = sources.map(({ label, path }) => {
    if (!/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(label) || /^(COM\d{1,5}|UDP|TCP)$/.test(label)) throw Error('Unsupported label: ' + label);
    if (labels.has(label)) throw Error('Label used twice: ' + label);
    labels.add(label);
    const full = files(path).filter(p => statSync(p).size || !warnings.push(`${label}: ${basename(p)} is empty.`));
    let shown = null;
    for (const p of full) if ((shown = orderOf(p))) break;
    const order = shown ?? dates ?? 'month', found = full.map(p => ({ path: p, first: firstTime(p, shift, order) }));
    const bad = found.find(f => f.first === null);
    if (bad) throw Error(`No supported log line in ${basename(bad.path)}. ${advice(path, bad.path) ?? 'Remove it from the folder or name the files one by one.'}`);
    if (!found.length) throw Error(`No file for ${label}. ${advice(path) ?? ''}`.trim());
    found.sort((a, b) => a.first - b.first);
    for (const f of found) {
      Object.assign(f, { id: all.length + 1, label, formats: new Set(), devices: new Set(), kept: 0, second60: 0, other: new Map(), aside: new Map(), largestStepBack: 0, cuts: 0 });
      all.push(f);
    }
    return { label, files: found, dates: order, sure: Boolean(shown ?? dates), told: !shown };
  });

  // First pass: count. No output is written if the input cannot be read.
  const slots = new Map(), asides = [], channels = new Set();
  const orders = new Map(sources.map(s => [s.label, s]));
  const count = {
    format(file, { format, g }) {
      file.formats.add(format);
      if (g.ch && !channels.has(`${file.label}_${g.ch}`)) {
        const own = `${file.label}_${g.ch}`;
        if (labels.has(own) || own.length > 64) throw Error(`The channel ${g.ch} of ${file.label} gets the label ${own}, which is ${labels.has(own) ? 'used by another source' : 'too long'}. Choose another label.`);
        channels.add(own);
      }
      if (g.dev) file.devices.add(g.dev);
      if (format === 'ISO Z') return;
      if (zoned === null) throw Error(`${basename(file.path)} does not state a time zone. Add --zone=+00:00 for UTC, or the offset of the logger clock.`);
      if (format === AMBIGUOUS) {
        const { sure, dates: order } = orders.get(file.label);
        if (!sure) throw Error(`The dates in ${basename(file.path)}, such as ${g.m}/${g.d}/${g.y}, can be read in two ways. Add --dates=day if the day is first, or --dates=month if the month is first.`);
        if (g.m > 12) throw Error(`${basename(file.path)} has ${g.m} in place of the month, but other lines of ${file.label} have the ${order} first. Import files with another order under their own label.`);
      }
    },
    line(file, sentence) {
      if (!wanted.test(sentence)) add(file.other, /[$!]([A-Z0-9]{3,10}),/.exec(sentence)?.[1] ?? '(no sentence)');
    },
    leap(file) { file.second60++; },
    cut(file) { file.cuts++; },
    aside({ file, line, byte, text, source: own }, reason, step = 0) {
      add(file.aside, reason);
      file.largestStepBack = Math.max(file.largestStepBack, step);
      asides.push([file.id, line, byte, reason, visible(own ?? text)].join('\t'));
    },
    done(file, digest) { file.sha256 = digest; }
  };
  for (const source of sources) {
    let last = null;
    source.longestGap = 0;
    for (const x of read(source, wanted, shift, count)) {
      x.file.kept++;
      const slot = slots.get(x.minute) ?? { sentences: 0, lines: 0, bytes: 0 };
      slot.sentences += compared(x.text);
      slot.lines++;
      slot.bytes += x.text.length;
      slots.set(x.minute, slot);
      if (x.leap) continue;
      const now = x.minute * 60 + x.ns / 1e9;
      if (last !== null) source.longestGap = Math.max(source.longestGap, now - last);
      source.first ??= x.text.slice(0, x.text.indexOf(' '));
      source.last = x.text.slice(0, x.text.indexOf(' '));
      last = now;
    }
  }
  if (!slots.size) throw Error('No sentence of the requested types: ' + types.join(', '));

  const length = blockLength(slots);

  // Second pass: merge by time and write. A source that changed in between stops the run.
  mkdirSync(output, { recursive: true });
  const none = () => {}, check = { format: none, line: none, leap: none, cut: none, aside: none, done(file, digest) {
    if (digest !== file.sha256) throw Error(basename(file.path) + ' changed while it was read. Discard this output.');
  } };
  const queue = sources.map(s => read(s, wanted, shift, check)).map(rows => ({ rows, next: rows.next() }));
  const writer = blockWriter(output, length);
  for (;;) {
    let best = null;
    for (const q of queue) {
      if (q.next.done) continue;
      const a = q.next.value, b = best?.next.value;
      if (!b || a.minute < b.minute || (a.minute === b.minute && a.ns < b.ns)) best = q;
    }
    if (!best) break;
    const x = best.next.value;
    writer.add(x.minute, x.text, `${x.file.id}\t${x.line}\t${x.byte}`);
    best.next = best.rows.next();
  }
  const blocks = writer.close();

  for (const s of sources) {
    const devices = new Set(s.files.flatMap(f => [...f.devices]));
    if (devices.size > 1) warnings.push(`${s.label} joins ${devices.size} logger device names: ${[...devices].sort().join(', ')}. Import each device under its own label.`);
  }
  if (channels.size) warnings.push(`The lines name their channel, so each channel is a device of its own: ${[...channels].sort().join(', ')}.`);
  for (const s of sources) if (s.told && s.files.some(f => f.formats.has(AMBIGUOUS))) warnings.push(`${s.label} has no day above 12. Its dates were read with the ${s.dates} first, as entered.`);
  for (const f of all) {
    const name = `${f.label}: ${basename(f.path)}`, back = f.aside.get('Time runs backwards');
    if (back) warnings.push(`${name} has ${back} lines whose time runs backwards, by up to ${f.largestStepBack.toFixed(3)} s. They are in set-aside.tsv and not in the logs.`);
    for (const [reason, n] of f.aside) if (reason !== 'Time runs backwards') warnings.push(`${name} has ${n} lines set aside: ${reason}.`);
    if (f.second60) warnings.push(`${name} has ${f.second60} lines with second 60. They are in the logs, and the core excludes them.`);
    if (f.cuts) warnings.push(`${name} has ${f.cuts} single carriage returns inside its lines. The text after each was read as a line of its own. A program that counts only line feeds gives lower line numbers from there on.`);
  }
  const report = {
    format: 'SECURITE-IMPORT/1', types, zone: zoned ? zone : 'Z in every line', blockMinutes: length, warnings,
    sources: sources.map(s => ({
      label: s.label, first: s.first ?? null, last: s.last ?? null, longestGapSeconds: +s.longestGap.toFixed(3),
      files: s.files.map(f => ({
        id: f.id, name: basename(f.path), bytes: statSync(f.path).size, sha256: f.sha256, formats: [...f.formats], devices: [...f.devices].sort(), kept: f.kept, second60: f.second60, cuts: f.cuts,
        otherSentences: Object.fromEntries([...f.other].sort()), setAside: Object.fromEntries(f.aside)
      }))
    })),
    blocks
  };
  writeReport(output, 'source\tline\tbyte\treason\ttext', asides, report);
  return report;
}

command(import.meta.url, { types: true, zone: true, dates: true }, ([output, ...named], options) => {
  if (!output || !named.length) throw Error('Usage: node tools/import.mjs OUTPUT [--types=GGA,HDT,...] [--zone=+00:00] [--dates=day|month] LABEL=PATH...');
  const sources = named.map(n => {
    const at = n.indexOf('=');
    if (at < 1) throw Error('Write each source as LABEL=PATH.');
    return { label: n.slice(0, at), path: n.slice(at + 1) };
  });
  const r = importLogs({ output, sources, ...options });
  for (const s of r.sources) console.log(`${s.label}: ${s.files.length} files, ${s.files.reduce((n, f) => n + f.kept, 0)} sentences, ${s.first} to ${s.last}`);
  console.log(`${r.blocks.length} logs of up to ${r.blockMinutes} minutes`);
  for (const w of r.warnings) console.log('Check: ' + printable(w));
});
