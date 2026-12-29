// Prepare the export of a voyage data recorder for a session comparison. See docs/IMPORT.md.
// Usage: node tools/vdr.mjs OUTPUT [--types=GGA,HDT,...] FOLDER     (or one .vee file)
import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { adviceFor } from './recorders.mjs';
import { DEFAULT_TYPES, add, atReturns, below, blockLength, blockWriter, command, compared, outputFolder, printable, typePattern, visible, writeReport } from './shared.mjs';
import { RAW, importRaw, layoutOf } from './vdr-raw.mjs';

// The files that are read. Sound, pictures and all other files of the recorder stay closed.
export const NEEDED = /^(?:Track(?:Info)?\.txt|VdrCheck(?:List|File)\.dat|viewerConfig\.dat|(?:serial|configure)\.\d+\.\d+|block\.\d+\.\d+(?:\.gz)?)$/;
const LINE = /^\d{3}\/[\d/]+:<([0-9a-f]+),([0-9a-f]+),\w+>:[^|]*\|(\d\d)\/(\d\d)\/(\d{4}) (\d\d):(\d\d):(\d\d)\.(\d{3}) (.*)$/s;
const EARLY = 30, LATE = 75;                                      // seconds around the start of a block of 15 s
const LARGEST = 256 * 1024 * 1024, HELD = 128 * 1024 * 1024;      // bytes of one unpacked block, and of messages kept in memory
const digest = (name, bytes) => createHash(name).update(bytes).digest('hex');

// The recorder lists the MD5 of its files as a Windows program reads text: up to the byte 1A, with CRLF as LF.
export function textDigest(bytes) {
  const end = bytes.indexOf(0x1a), text = end < 0 ? bytes : bytes.subarray(0, end), out = new Uint8Array(text.length);
  let n = 0;
  for (let i = 0; i < text.length; i++) if (text[i] !== 13 || text[i + 1] !== 10) out[n++] = text[i];
  return digest('md5', out.subarray(0, n));
}
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');

// A block of the newer recorders is a compressed tar archive. Its members are called serial.5000 and so on, with the number of the block.
// Returns the messages and the settings, or the reason why the block cannot be used. Sound and pictures are passed over.
function unpack(bytes, number) {
  let tar;
  try { tar = gunzipSync(bytes, { maxOutputLength: LARGEST }); } catch { return { reason: 'cannot be unpacked' }; }
  const text = (at, size) => tar.toString('latin1', at, at + size).replace(/\0.*$/s, ''), octal = (at, size) => (/^ *[0-7]+ *$/.test(text(at, size)) ? parseInt(text(at, size), 8) : NaN), found = {};
  for (let at = 0; ; ) {
    if (at && at === tar.length) break;                             // no empty header at the end
    if (at + 512 > tar.length) return { reason: 'ends too early' };
    if (tar[at] === 0) break;                                      // an empty header ends the archive
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : tar[at + i];
    const size = octal(at + 124, 12), begin = at + 512, [, kind, own] = /^(?:\.\/)?(serial|configure)\.(\d+)$/.exec(text(at, 100)) ?? [];
    if (octal(at + 148, 8) !== sum || !(size >= 0)) return { reason: 'is damaged' };
    if (begin + size > tar.length) return { reason: 'ends too early' };
    if (kind && (tar[at + 156] === 48 || tar[at + 156] === 0)) {
      if (Number(own) !== number || found[kind]) return { reason: 'holds messages of another block' };
      found[kind] = { name: text(at, 100), bytes: Buffer.from(tar.subarray(begin, begin + size)) };
    }
    at = begin + Math.ceil(size / 512) * 512;
  }
  return found.serial?.bytes.length ? found : { ...found, reason: 'holds no messages' };
}

// Compare the files that are read with the list. Returns the names that differ and those without an entry. `packed` files are listed with
// the digest of all their bytes, and the list may leave out the ending .gz.
function checkList(folder, names, digests, packed) {
  const result = { listed: 0, equal: 0, different: [], missing: [], gone: [], sealed: null };
  if (!names.includes('VdrCheckList.dat')) return null;
  const list = readFileSync(join(folder, 'VdrCheckList.dat')), entries = new Map();
  if (list.length % 64) return null;
  for (let i = 0; i < list.length; i += 64) entries.set(list.subarray(i, i + 48).toString('latin1').replace(/[\0 ]+$/, ''), hex(list.subarray(i + 48, i + 64)));
  for (const [name, value] of digests) {
    const own = entries.get(name) ?? (packed ? entries.get(name.replace(/\.gz$/, '')) : undefined);
    if (own === undefined) { result.missing.push(name); continue; }
    result.listed++;
    if (own === value) result.equal++; else result.different.push(name);
  }
  const plain = name => name.replace(/\.gz$/, ''), there = new Set(names.map(plain));
  result.gone = [...entries.keys()].filter(n => /^(?:serial|block)\.\d+\.\d+(?:\.gz)?$/.test(n) && !there.has(plain(n)));
  if (names.includes('VdrCheckFile.dat') && names.includes('TrackInfo.txt')) {
    const seal = readFileSync(join(folder, 'VdrCheckFile.dat'));
    const over = ['Track.txt', 'TrackInfo.txt', 'VdrCheckList.dat', ...(seal.length === 64 ? ['viewerConfig.dat'] : [])];
    if (seal.length === over.length * 16 && over.every(n => names.includes(n))) result.sealed = over.every((n, i) => {
      const bytes = readFileSync(join(folder, n)), own = hex(seal.subarray(i * 16, i * 16 + 16));
      return own === textDigest(bytes) || packed && own === digest('md5', bytes);
    });
  }
  return result;
}

// Device names from the settings. The ship's name and all other entries are not read.
function deviceNames(texts) {
  const names = new Map();
  // Every opening tag ends the piece before it, so a tag that is never closed costs no time.
  const inside = (text, tag) => text.split(`<${tag} `).slice(1).map(x => x.slice(0, Math.max(0, x.indexOf(`</${tag}>`))));
  for (const text of new Set(texts)) for (const category of inside(text, 'category')) {
    const group = /^id="(Serial|Sensor)">/.exec(category)?.[1];
    if (group) for (const channel of inside(category, 'channel')) {
      const id = /^id="(\d+)"[^>]*>/.exec(channel)?.[1];
      if (!id) continue;
      const name = channel.split('<parameter ').slice(1).map(x => /^[^>]*name="Data Name" value="([^"]*)"/.exec(x)).find(Boolean)?.[1] ?? '', key = group + id;
      names.set(key, names.has(key) && names.get(key) !== name ? '' : name);     // changed during the recording
    }
  }
  return names;
}
// The group c9 is the serial board, d9 the network. Serial inputs 1 to 8 carry the numbers 41 to 48. The numbers are hexadecimal.
// In packed blocks each input carries its number in the settings, so the label shows it in decimal as the settings do.
function labelOf(group, port, names, packed) {
  const n = parseInt(port.slice(-4), 16), key = group === 'd9' ? 'Sensor' + n : group !== 'c9' ? null : packed ? 'Serial' + n : n > 64 && n < 73 ? 'Serial' + (n - 64) : null;
  const name = (names.get(key) ?? '').replace(/&\w+;/g, ' ').replace(/[^A-Za-z0-9.-]+/g, '_').replace(/^[^A-Za-z]+|[_.-]+$/g, '').slice(0, 40);
  return `${name || 'Port'}.${group}-${n.toString(packed ? 10 : 16)}`;
}

function parse(text, dayFirst) {
  const m = LINE.exec(text);
  if (!m) return null;
  const [, group, port, a, b, year, H, M, S, ms, sentence] = m, day = dayFirst ? a : b, month = dayFirst ? b : a;
  const t = Date.UTC(+year, month - 1, +day, +H, +M, +S), back = new Date(t);
  const valid = back.getUTCMonth() === month - 1 && back.getUTCDate() === +day && H < 24 && M < 60 && S < 60;
  return { group, port, sentence, t: valid ? t + +ms : null };
}
function* linesOf(bytes) {                                          // [text, line number, byte offset, follows a single carriage return]
  const text = bytes.toString('latin1');
  for (let start = 0, number = 0; start < text.length;) {
    const next = text.indexOf('\n', start), stop = next < 0 ? text.length : next;
    let cut = false;
    for (const [part, at] of atReturns(text.slice(start, stop))) { yield [part, ++number, start + at, cut]; cut = true; }
    start = stop + 1;
  }
}

// Yield the kept lines of all devices in the order of their time. `note` receives everything else.
function* read(open, blocks, wanted, dayFirst, names, packed, note) {
  const last = new Map(), labels = new Map();
  let waiting = [];
  for (const [i, file] of blocks.entries()) {
    const bytes = open(file, note.file);
    for (const [text, line, byte, cut] of linesOf(bytes)) {
      if (!text) continue;
      if (cut) note.cut(file);
      const at = { file, line, byte, text }, x = parse(text, dayFirst);
      if (!x) { note.aside(at, 'Unknown line'); continue; }
      if (x.t === null) { note.aside(at, 'Invalid time'); continue; }
      const key = x.group + ' ' + x.port, away = x.t / 1000 - file.start;
      if (!labels.has(key)) labels.set(key, labelOf(x.group, x.port, names, packed));
      const label = labels.get(key);
      note.line(file, label, x.sentence);
      if (!wanted.test(x.sentence)) continue;
      if (away < -EARLY || away > LATE) { note.aside(at, 'Time far from its block'); continue; }
      if (x.t < last.get(key)) { note.aside(at, 'Time runs backwards'); continue; }
      last.set(key, x.t);
      waiting.push({ t: x.t, minute: Math.floor(x.t / 60000), file, line, byte, label, text: `${new Date(x.t).toISOString()} ${label}: ${x.sentence}\n` });
    }
    // Lines of different devices can be a little out of order. Sorting keeps the order of equal times.
    waiting.sort((a, b) => a.t - b.t);
    const safe = i + 1 < blocks.length ? (blocks[i + 1].start - EARLY) * 1000 : Infinity, n = waiting.findIndex(x => x.t >= safe);
    yield* n < 0 ? waiting : waiting.slice(0, n);
    waiting = n < 0 ? [] : waiting.slice(n);
  }
}

// The files of another recorder in a folder, or a single .vee file. Its own name belongs to the paths, because it can be a date.
function otherLayout(place) {
  const full = resolve(place), above = dirname(full).length, shut = [], paths = [], add = path => paths.push({ full: path, path: short(path) }), open = [];
  const short = path => path.slice(above).split(sep).join('/').replace(/^\//, '');
  if (statSync(full).isDirectory()) open.push(full); else add(full);
  // Folders that cannot be opened and links to folders are named, so that a missing hour is seen. macOS writes files that begin with ._ beside others.
  while (open.length) {
    const own = open.shift();
    let list;
    try { list = readdirSync(own, { withFileTypes: true }); } catch { shut.push({ name: short(own), reason: 'is a folder that cannot be opened' }); continue; }
    for (const e of list) {
      const path = join(own, e.name);
      if (e.name.startsWith('._')) continue;
      if (e.isDirectory()) { open.push(path); continue; }
      if (e.isSymbolicLink?.()) {
        let folder = null;
        try { folder = statSync(path).isDirectory(); } catch { /* leads nowhere */ }
        if (folder === null) { if (RAW.test(short(path)) || !e.name.includes('.')) shut.push({ name: short(path), reason: 'is a link that leads nowhere' }); continue; }
        if (folder) { shut.push({ name: short(path), reason: 'is a link to a folder' }); continue; }
      }
      add(path);
    }
  }
  const found = layoutOf(paths.filter(f => RAW.test(f.path)).map(f => ({ ...f, head: () => { const b = Buffer.alloc(4096), fd = openSync(f.full, 'r'); try { return b.subarray(0, readSync(fd, b, 0, 4096, 0)); } finally { closeSync(fd); } } })));
  // A log of one minute whose folder has another name. Its hour is not known.
  const own = new Set(found?.files.map(f => f.full));
  if (found?.kind.hour) for (const f of paths) if (/(?:^|\/)L\d{7}\.log$/i.test(f.path) && !own.has(f.full)) shut.push({ name: f.path, reason: 'is not in a folder with the date and the hour' });
  return { found: found && { ...found, shut }, shut };
}

export function importVdr({ output, folder, types = DEFAULT_TYPES, hold = HELD }) {
  const wanted = typePattern(types);
  output = outputFolder(output);
  const alone = !statSync(folder).isDirectory(), known = (alone ? /\.vee$/i.test(folder) : !readdirSync(folder).includes('Track.txt')) ? otherLayout(folder) : null;
  if (known?.found) return importRaw({ output, found: known.found, types, wanted });
  if (alone) throw Error([adviceFor([resolve(folder)]), 'Name the folder of the export and not a file.'].filter(Boolean).join(' '));
  const names = readdirSync(folder, { withFileTypes: true }).filter(e => e.isFile() && NEEDED.test(e.name)).map(e => e.name).sort();
  const single = names.filter(n => n.startsWith('serial.')), blocked = names.filter(n => n.startsWith('block.')), packed = !single.length, serial = packed ? blocked : single, warnings = [];
  if (!names.includes('Track.txt') || !serial.length) {
    const advice = adviceFor(below(resolve(folder)));
    throw Error((advice ? advice + ' ' : 'This is not a supported export of a voyage data recorder. ') + 'These can be read: two FURUNO layouts, with Track.txt and files named serial.1.000000001 or block.1.5000, and some files of JRC and Danelec. See docs/IMPORT.md.' + (known?.shut.length ? ` These were not opened: ${known.shut.slice(0, 3).map(f => f.name).join(', ')}.` : ''));
  }
  if (single.length && blocked.length) throw Error('The folder holds two exports, one with files named serial and one with files named block. Import each from its own folder.');

  // Track.txt gives the start of every block in seconds since 1970.
  const starts = new Map(), numbered = (track, number) => `${Number(track)} ${Number(number)}`, keyOf = name => numbered(...name.split('.').slice(1, 3));
  for (const line of readFileSync(join(folder, 'Track.txt')).toString('latin1').split(/\r?\n/)) {
    if (!line) continue;
    const m = /^(\d+),(\d+),(\d+)$/.exec(line), key = m && numbered(m[2], m[1]);
    if (!m || starts.has(key)) throw Error('Track.txt has a line that cannot be read.');
    starts.set(key, +m[3]);
  }
  const there = new Set(), twice = serial.find(n => there.size === there.add(keyOf(n)).size);
  if (twice) throw Error(`The folder holds two files for one block. One of them is ${twice}.`);
  let blocks = serial.filter(n => starts.has(keyOf(n))).map(name => ({ name, start: starts.get(keyOf(name)) })).sort((a, b) => a.start - b.start || (a.name < b.name ? -1 : 1))
    .map((f, i) => ({ ...f, id: i + 1, bytes: 0, sha256: null, kept: 0, cuts: 0, other: new Map(), aside: new Map() }));
  if (!blocks.length) throw Error('Track.txt names none of the serial files.');
  const unlisted = serial.length - blocks.length, absent = [...starts.keys()].filter(k => !there.has(k)).length;

  // The messages of a block. A packed block is opened again for each pass, unless its messages fit into memory.
  const kept = new Map(), texts = new Set(), closed = [];
  let held = 0;
  const open = (file, note = () => {}) => {
    if (kept.has(file.name)) return note(file, null), kept.get(file.name);
    const bytes = readFileSync(join(folder, file.name));
    note(file, bytes);
    if (!packed) return bytes;
    const x = unpack(bytes, Number(file.name.split('.')[2]));
    if (x.reason) throw Error(file.name + ' changed while it was read. Discard this output.');
    return x.serial.bytes;
  };
  if (packed) {
    blocks = blocks.filter(f => {
      const bytes = readFileSync(join(folder, f.name)), x = unpack(bytes, Number(f.name.split('.')[2]));
      if (x.configure) texts.add(x.configure.bytes.toString());
      Object.assign(f, { bytes: bytes.length, sha256: digest('sha256', bytes), md5: digest('md5', bytes), member: x.serial?.name });
      if (x.reason) { closed.push({ name: f.name, bytes: f.bytes, sha256: f.sha256, md5: f.md5, start: new Date(f.start * 1000).toISOString(), reason: x.reason }); return false; }
      if ((held += x.serial.bytes.length) <= hold) kept.set(f.name, x.serial.bytes);
      return true;
    }).map((f, i) => ({ ...f, id: i + 1 }));
    if (!blocks.length) throw Error(`None of the ${closed.length} blocks could be read. The first one, ${closed[0].name}, ${closed[0].reason}.`);
  }

  // The lines do not say whether the day or the month comes first. The start of the block decides.
  const near = { true: 0, false: 0 };
  let readable = 0;
  for (const f of blocks) for (const [text] of linesOf(open(f))) for (const dayFirst of [true, false]) {
    const x = parse(text, dayFirst);
    if (!x) break;
    if (dayFirst) readable++;
    if (x.t !== null && x.t / 1000 - f.start >= -EARLY && x.t / 1000 - f.start <= LATE) near[dayFirst]++;
  }
  if (!readable) throw Error('The serial files have an unknown layout.');
  if (Math.max(near.true, near.false) * 2 < readable) throw Error('The times in the serial files do not agree with Track.txt, so their clock is not known.');
  const dayFirst = near.true >= near.false;
  const devices = deviceNames(packed ? texts : names.filter(n => n.startsWith('configure.')).map(n => readFileSync(join(folder, n)).toString()));

  // First pass: count. No output is written if the input cannot be read.
  const slots = new Map(), asides = [], digests = new Map(), sources = new Map();
  const count = {
    file(file, bytes) { if (packed) return; file.bytes = bytes.length; file.sha256 = digest('sha256', bytes); digests.set(file.name, textDigest(bytes)); },
    line(file, label, sentence) {
      if (!sources.has(label)) sources.set(label, { label, kept: 0, first: null, last: null });
      if (!wanted.test(sentence)) add(file.other, /[$!]([A-Z0-9]{3,10}),/.exec(sentence)?.[1] ?? '(no sentence)');
    },
    cut(file) { file.cuts++; },
    aside({ file, line, byte, text }, reason) { add(file.aside, reason); asides.push([file.id, line, byte, reason, visible(text)].join('\t')); }
  };
  for (const x of read(open, blocks, wanted, dayFirst, devices, packed, count)) {
    const slot = slots.get(x.minute) ?? { sentences: 0, lines: 0, bytes: 0 }, source = sources.get(x.label), time = x.text.slice(0, 24);
    slot.sentences += compared(x.text);
    slot.lines++;
    slot.bytes += x.text.length;
    slots.set(x.minute, slot);
    x.file.kept++;
    source.kept++;
    source.first ??= time;
    source.last = time;
  }
  if (!slots.size) throw Error('No sentence of the requested types: ' + types.join(', '));
  for (const f of packed ? [...blocks, ...closed] : []) digests.set(f.name, f.md5);
  const length = blockLength(slots), check = checkList(folder, names, digests, packed);

  // Second pass: write. A file that changed in between stops the run.
  mkdirSync(output, { recursive: true });
  const none = () => {}, writer = blockWriter(output, length), again = { line: none, cut: none, aside: none, file(file, bytes) {
    if (bytes && digest('sha256', bytes) !== file.sha256) throw Error(file.name + ' changed while it was read. Discard this output.');
  } };
  for (const x of read(open, blocks, wanted, dayFirst, devices, packed, again)) writer.add(x.minute, x.text, `${x.file.id}\t${x.line}\t${x.byte}`);
  const parts = writer.close();

  warnings.push(`This is an export of a FURUNO voyage data recorder. Its layout is not published and was worked out from ${packed ? 'published notes only' : 'a synthetic sample and published notes'}. Compare important values with the software of the manufacturer.`);
  warnings.push('Such a recorder can also store its own alarms and the values of contacts and analog inputs, which may include the rudder. They are not read here. Look at them in the software of the manufacturer.');
  if (packed) warnings.push(`The messages are packed inside the blocks. A line number counts inside the file ${blocks[0].member} of ${blocks[0].name}, and so on.`);
  if (closed.length) warnings.push(`${closed.length} blocks gave no messages: ${closed.slice(0, 3).map(f => `${f.name} ${f.reason}`).join(', ')}${closed.length > 3 ? ` and ${closed.length - 3} others` : ''}. The first of them begins at ${closed[0].start} (recorder time).`);
  const hollow = blocks.filter(f => !f.bytes);
  if (hollow.length) warnings.push(`${hollow.length} files with messages are empty: ${hollow.slice(0, 3).map(f => f.name).join(', ')}${hollow.length > 3 ? ` and ${hollow.length - 3} others` : ''}.`);
  if (!check) warnings.push('The export has no readable list of digests. Changes after the export cannot be seen.');
  else {
    if (check.different.length) warnings.push(`${check.different.length} of ${check.listed} files with messages differ from the list of digests in the export: ${check.different.slice(0, 3).join(', ')}${check.different.length > 3 ? ' and others' : ''}. They may have been changed after the export.`);
    else if (check.listed) warnings.push(`All ${check.listed} files with messages that are in the list of digests agree with it.`);
    if (check.missing.length) warnings.push(`${check.missing.length} files with messages are not in the list of digests.`);
    if (check.gone.length) warnings.push(`${check.gone.length} files with messages are in the list of digests and not in the folder: ${check.gone.slice(0, 3).join(', ')}${check.gone.length > 3 ? ' and others' : ''}.`);
    if (check.sealed === false) warnings.push('The list of digests or Track.txt differs from the check file of the export.');
    if (check.sealed === null) warnings.push('The list of digests itself could not be checked.');
  }
  if (unlisted) warnings.push(`${unlisted} files with messages have no time in Track.txt and were not read.`);
  if (absent) warnings.push(`${absent} blocks named in Track.txt have no file with messages.`);
  const cuts = blocks.reduce((n, f) => n + f.cuts, 0), reasons = new Map();
  if (cuts) warnings.push(`${cuts} single carriage returns stand inside lines. The text after each was read as a line of its own. A program that counts only line feeds gives lower line numbers from there on.`);
  for (const f of blocks) for (const [reason, n] of f.aside) add(reasons, reason, n);
  for (const [reason, n] of reasons) warnings.push(`${n} lines were set aside: ${reason}. They are in set-aside.tsv and not in the logs.`);
  const report = {
    format: 'SECURITE-IMPORT-VDR/1', types, layout: packed ? 'FURUNO, packed blocks' : 'FURUNO, one file per stream', dates: dayFirst ? 'day first' : 'month first', blockMinutes: length, warnings, check,
    sources: [...sources.values()],
    ...(packed && { closed: closed.map(({ md5, ...f }) => f) }),
    files: blocks.map(f => ({ id: f.id, name: f.name, ...(packed && { member: f.member }), bytes: f.bytes, sha256: f.sha256, kept: f.kept, cuts: f.cuts, otherSentences: Object.fromEntries([...f.other].sort()), setAside: Object.fromEntries(f.aside) })),
    blocks: parts
  };
  writeReport(output, 'source\tline\tbyte\treason\ttext', asides, report);
  return report;
}

command(import.meta.url, { types: true }, ([output, folder, ...more], options) => {
  if (!output || !folder || more.length) throw Error('Usage: node tools/vdr.mjs OUTPUT [--types=GGA,HDT,...] FOLDER');
  const r = importVdr({ output, folder, ...options });
  for (const s of r.sources) console.log(`${s.label}: ${s.kept} sentences${s.first ? `, ${s.first} to ${s.last}` : ''}`);
  console.log(`${r.blocks.length} logs of up to ${r.blockMinutes} minutes`);
  for (const w of r.warnings) console.log('Check: ' + printable(w));
});
