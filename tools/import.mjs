// Prepare logger files for a session comparison. See docs/IMPORT.md.
// Usage: node tools/import.mjs OUTPUT [--types=GGA,RMC,HDT,THS] [--zone=+00:00] LABEL=PATH...
import { createHash } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..'));
const MAX_LINES = 99000, MAX_BYTES = 31 * 1024 * 1024;           // below the core limits per session and file
const LENGTHS = [1440, 720, 480, 360, 240, 180, 120, 60, 30, 10, 5, 1];                       // minutes
const FORMATS = {
  'ISO Z': /^(?<y>\d{4})-(?<m>\d\d)-(?<d>\d\d)T(?<H>\d\d):(?<M>\d\d):(?<S>\d\d)(?<f>\.\d{1,9})?Z (?<s>.*)$/s,
  'MM/DD/YYYY': /^(?<m>\d\d)\/(?<d>\d\d)\/(?<y>\d{4}),(?<H>\d\d):(?<M>\d\d):(?<S>\d\d)(?<f>\.\d{1,9})?,(?<s>.*)$/s,
  'NAV': /^NAV (?<y>\d{4})\/(?<m>\d\d)\/(?<d>\d\d) (?<H>\d\d):(?<M>\d\d):(?<S>\d\d)(?<f>\.\d{1,9})? (?<dev>\S+) (?<s>.*)$/s
};
const two = n => String(n).padStart(2, '0');
const add = (map, key, n = 1) => map.set(key, (map.get(key) ?? 0) + n);
const visible = s => s.replace(/[^ -~]|\\/g, c => '\\x' + c.charCodeAt(0).toString(16).padStart(2, '0'));

// Yield [text, line number, byte offset]. One character is one byte.
function* lines(path, hash) {
  const fd = openSync(path, 'r'), buffer = Buffer.alloc(1 << 22);
  try {
    let rest = '', offset = 0, number = 0;
    for (let n; (n = readSync(fd, buffer)) > 0;) {
      const part = buffer.subarray(0, n);
      hash?.update(part);
      const text = rest + part.toString('latin1');
      let start = 0;
      for (let end; (end = text.indexOf('\n', start)) >= 0; start = end + 1) {
        yield [text.slice(start, text[end - 1] === '\r' && end > start ? end - 1 : end), ++number, offset + start];
      }
      offset += start;
      rest = text.slice(start);
    }
    if (rest) yield [rest, ++number, offset];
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
// Split the logger prefix from the sentence. The digits of the second are kept as recorded.
function split(text, zone) {
  for (const [format, pattern] of Object.entries(FORMATS)) {
    const g = pattern.exec(text)?.groups;
    if (!g) continue;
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
function firstTime(path, zone) {
  for (const [text] of lines(path)) {
    const x = split(text, zone);
    if (!x.reason && x.g.S !== '60') return x.minute * 6e10 + x.ns;
  }
  return null;
}

// Yield the kept lines of one source in recorded order. `note` receives everything else.
function* read(source, wanted, zone, note) {
  let last = null;
  for (const file of source.files) {
    const hash = createHash('sha256');
    for (const [text, line, byte] of lines(file.path, hash)) {
      const x = split(text, zone), at = { file, line, byte, text };
      if (x.format) note.format(file, x);
      if (x.reason) { note.aside(at, x.reason); continue; }
      note.line(file, x.sentence);
      if (!wanted.test(x.sentence)) continue;
      const leap = x.g.S === '60';                                // the core excludes and counts these
      if (leap) note.leap(file);
      else if (last && (x.minute < last.minute || (x.minute === last.minute && x.ns < last.ns))) {
        note.aside(at, 'Time runs backwards', (last.minute - x.minute) * 60 + (last.ns - x.ns) / 1e9);
        continue;
      }
      const order = leap ? last ?? { minute: x.minute, ns: 59e9 } : { minute: x.minute, ns: x.ns };
      if (!leap) last = order;
      const iso = new Date(x.minute * 60000).toISOString().slice(0, 17);
      yield { ...order, file, line, byte, leap, text: `${iso}${x.g.S}${x.g.f ?? ''}Z ${source.label}: ${x.sentence}\n` };
    }
    note.done(file, hash.digest('hex'));
  }
}

export function importLogs({ output, sources, types = ['GGA', 'RMC', 'HDT', 'THS'], zone = null }) {
  if (!sources.length) throw Error('Name at least one source as LABEL=PATH.');
  if (!types.length || types.some(t => !/^([A-Z]{2})?[A-Z]{3}$/.test(t))) throw Error('Types are three letters, or five with the talker.');
  const zoned = zone === null ? null : /^([+-])(\d\d):([0-5]\d)$/.exec(zone);
  if (zone !== null && (!zoned || zoned[2] > 14)) throw Error('Write the zone as +00:00.');
  const shift = zoned ? (zoned[1] + '1') * (zoned[2] * 60 + +zoned[3]) : 0;
  const wanted = new RegExp('\\$(' + types.map(t => t.length === 3 ? '[A-Z]{2}' + t : t).join('|') + '),');

  output = resolve(output);
  let parent = output;
  while (!existsSync(parent)) parent = dirname(parent);
  const real = realpathSync(parent);
  if (real === ROOT || real.startsWith(ROOT + sep)) throw Error('Choose an output folder outside the repository.');
  if (existsSync(output) && readdirSync(output).length) throw Error('The output folder is not empty. Nothing was changed.');

  // Order the files of each source by their first recorded time.
  const labels = new Set(), warnings = [], all = [];
  sources = sources.map(({ label, path }) => {
    if (!/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(label) || /^(COM\d{1,5}|UDP|TCP)$/.test(label)) throw Error('Unsupported label: ' + label);
    if (labels.has(label)) throw Error('Label used twice: ' + label);
    labels.add(label);
    const found = files(path).filter(p => statSync(p).size || !warnings.push(`${label}: ${basename(p)} is empty.`))
      .map(p => ({ path: p, first: firstTime(p, shift) }));
    const bad = found.find(f => f.first === null);
    if (bad) throw Error(`No supported log line in ${basename(bad.path)}. Remove it from the folder or name the files one by one.`);
    if (!found.length) throw Error('No file for ' + label);
    found.sort((a, b) => a.first - b.first);
    for (const f of found) {
      Object.assign(f, { id: all.length + 1, label, formats: new Set(), devices: new Set(), kept: 0, second60: 0, other: new Map(), aside: new Map(), largestStepBack: 0, monthFirstProven: false });
      all.push(f);
    }
    return { label, files: found };
  });

  // First pass: count. No output is written if the input cannot be read.
  const slots = new Map(), asides = [];
  const count = {
    format(file, { format, g }) {
      file.formats.add(format);
      if (g.dev) file.devices.add(g.dev);
      if (format === 'ISO Z') return;
      if (zoned === null) throw Error(`${basename(file.path)} does not state a time zone. Add --zone=+00:00 for UTC, or the offset of the logger clock.`);
      if (format === 'MM/DD/YYYY') {
        if (g.m > 12) throw Error(`${basename(file.path)} has ${g.m} in place of the month. Dates with the day first are not supported.`);
        if (g.d > 12) file.monthFirstProven = true;
      }
    },
    line(file, sentence) {
      if (!wanted.test(sentence)) add(file.other, /[$!]([A-Z0-9]{3,10}),/.exec(sentence)?.[1] ?? '(no sentence)');
    },
    leap(file) { file.second60++; },
    aside({ file, line, byte, text }, reason, step = 0) {
      add(file.aside, reason);
      file.largestStepBack = Math.max(file.largestStepBack, step);
      asides.push([file.id, line, byte, reason, visible(text)].join('\t'));
    },
    done(file, digest) { file.sha256 = digest; }
  };
  for (const source of sources) {
    let last = null;
    source.longestGap = 0;
    for (const x of read(source, wanted, shift, count)) {
      x.file.kept++;
      const slot = slots.get(x.minute) ?? { lines: 0, bytes: 0 };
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

  // Longest block that fits the core limits everywhere.
  const length = LENGTHS.find(n => {
    const blocks = new Map();
    for (const [minute, s] of slots) {
      const b = blocks.get(Math.floor(minute / n)) ?? { lines: 0, bytes: 0 };
      b.lines += s.lines;
      b.bytes += s.bytes;
      blocks.set(Math.floor(minute / n), b);
    }
    return [...blocks.values()].every(b => b.lines <= MAX_LINES && b.bytes <= MAX_BYTES);
  });
  if (!length) throw Error('More than ' + MAX_LINES + ' sentences in one minute. Request fewer types.');

  // Second pass: merge by time and write. A source that changed in between stops the run.
  mkdirSync(output, { recursive: true });
  const none = () => {}, check = { format: none, line: none, leap: none, aside: none, done(file, digest) {
    if (digest !== file.sha256) throw Error(basename(file.path) + ' changed while it was read. Discard this output.');
  } };
  const queue = sources.map(s => read(s, wanted, shift, check)).map(rows => ({ rows, next: rows.next() }));
  const blocks = [];
  let block = null, text = [], index = [];
  const flush = () => {
    if (!block) return;
    const minute = new Date(block.key * length * 60000).toISOString(), name = minute.slice(0, 13) + minute.slice(14, 16);
    const bytes = Buffer.from(text.join(''), 'latin1');
    writeFileSync(join(output, name + '.log'), bytes, { flag: 'wx' });
    writeFileSync(join(output, name + '.index.tsv'), 'source\tline\tbyte\n' + index.join('\n') + '\n', { flag: 'wx' });
    blocks.push({ name: name + '.log', lines: text.length, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
  };
  for (;;) {
    let best = null;
    for (const q of queue) {
      if (q.next.done) continue;
      const a = q.next.value, b = best?.next.value;
      if (!b || a.minute < b.minute || (a.minute === b.minute && a.ns < b.ns)) best = q;
    }
    if (!best) break;
    const x = best.next.value, key = Math.floor(x.minute / length);
    if (block?.key !== key) { flush(); block = { key }; text = []; index = []; }
    text.push(x.text);
    index.push(`${x.file.id}\t${x.line}\t${x.byte}`);
    best.next = best.rows.next();
  }
  flush();

  for (const s of sources) {
    const devices = new Set(s.files.flatMap(f => [...f.devices]));
    if (devices.size > 1) warnings.push(`${s.label} joins ${devices.size} logger device names: ${[...devices].sort().join(', ')}. Import each device under its own label.`);
  }
  for (const f of all) {
    const name = `${f.label}: ${basename(f.path)}`, back = f.aside.get('Time runs backwards');
    if (back) warnings.push(`${name} has ${back} lines whose time runs backwards, by up to ${f.largestStepBack.toFixed(3)} s. They are in set-aside.tsv and not in the logs.`);
    for (const [reason, n] of f.aside) if (reason !== 'Time runs backwards') warnings.push(`${name} has ${n} lines set aside: ${reason}.`);
    if (f.second60) warnings.push(`${name} has ${f.second60} lines with second 60. They are in the logs, and the core excludes them.`);
    if (f.formats.has('MM/DD/YYYY') && !f.monthFirstProven) warnings.push(`${name} has no day above 12, so the month-first order is assumed.`);
  }
  const report = {
    format: 'SECURITE-IMPORT/1', types, zone: zoned ? zone : 'Z in every line', blockMinutes: length, warnings,
    sources: sources.map(s => ({
      label: s.label, first: s.first ?? null, last: s.last ?? null, longestGapSeconds: +s.longestGap.toFixed(3),
      files: s.files.map(f => ({
        id: f.id, name: basename(f.path), bytes: statSync(f.path).size, sha256: f.sha256, formats: [...f.formats], devices: [...f.devices].sort(), kept: f.kept, second60: f.second60,
        otherSentences: Object.fromEntries([...f.other].sort()), setAside: Object.fromEntries(f.aside)
      }))
    })),
    blocks
  };
  writeFileSync(join(output, 'set-aside.tsv'), 'source\tline\tbyte\treason\ttext\n', { flag: 'wx' });
  for (let i = 0; i < asides.length; i += 10000) appendFileSync(join(output, 'set-aside.tsv'), asides.slice(i, i + 10000).join('\n') + '\n');
  writeFileSync(join(output, 'import.json'), JSON.stringify(report, null, 1) + '\n', { flag: 'wx' });
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    const args = process.argv.slice(2), options = {}, rest = [];
    for (const a of args) {
      const m = /^--(types|zone)=(.+)$/.exec(a);
      if (m) options[m[1]] = m[1] === 'types' ? m[2].split(',') : m[2];
      else if (a.startsWith('--')) throw Error('Unknown option ' + a);
      else rest.push(a);
    }
    const [output, ...named] = rest;
    if (!output || !named.length) throw Error('Usage: node tools/import.mjs OUTPUT [--types=GGA,RMC,HDT,THS] [--zone=+00:00] LABEL=PATH...');
    const sources = named.map(n => {
      const at = n.indexOf('=');
      if (at < 1) throw Error('Write each source as LABEL=PATH.');
      return { label: n.slice(0, at), path: n.slice(at + 1) };
    });
    const r = importLogs({ output, sources, ...options });
    for (const s of r.sources) console.log(`${s.label}: ${s.files.length} files, ${s.files.reduce((n, f) => n + f.kept, 0)} sentences, ${s.first} to ${s.last}`);
    console.log(`${r.blocks.length} logs of up to ${r.blockMinutes} minutes`);
    for (const w of r.warnings) console.log('Check: ' + w);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
