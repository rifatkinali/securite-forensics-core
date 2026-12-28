// Read recorder files of JRC and Danelec. Used by vdr.mjs and by the page. See docs/IMPORT.md#jrc-and-danelec.
import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readSync, statSync } from 'node:fs';
import { add, blockLength, blockWriter, compared, visible, writeReport } from './shared.mjs';

// The files that are read, by their path. Sound, pictures, settings and events stay closed.
export const RAW = /(?:^|\/)\d{12}\/L\d{7}\.log$|(?:^|\/)L_\d{6}\.log$|\.vee$|(?:^|\/)\d{6},\d{6},DD\d{0,2},\d{1,9}\.dat$/i;
const FAR = 3600000, PERIOD = 15000;                              // ms: a time that does not belong to its file, and one period of a .vee file
const PIECE = 8 * 1024 * 1024, LONGEST = 4096;                     // bytes read at once, and of one message
const CLOCK = /^(?:Time : |TIME:)(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)(?:\.(\d{3}))?(?: UTC)?$/;
const latin1 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192)); return s; };
const u16 = (b, o) => b[o] | b[o + 1] << 8, u32 = (b, o) => (u16(b, o) | u16(b, o + 2) << 16) >>> 0, be32 = (b, o) => (b[o] << 24 | b[o + 1] << 16 | b[o + 2] << 8 | b[o + 3]) >>> 0;
const iso = t => new Date(t).toISOString();
function utc(y, mo, d, h, mi, s, ms = 0) {
  const t = Date.UTC(+y, mo - 1, +d, +h, +mi, +s, +ms), back = new Date(t);
  return +y >= 1980 && back.getUTCMonth() === mo - 1 && back.getUTCDate() === +d && h < 24 && mi < 60 && s < 60 ? t : null;
}

// Each layout turns the bytes of a file into items in their order: a message { byte, t, port, text }, or a place that cannot be
// used { byte, text, reason }. The number of an item in its file is its line number, except where the file is text and has lines.

// JCY-1800 and JCY-1850. FF FF, the second, steps of 5 ms, the input in two bytes, the message and CR LF. The file holds one minute.
function* steps(b, { start }) {
  const head = i => b[i] === 255 && b[i + 1] === 255 && b[i + 2] < 60 && b[i + 3] < 200 && i + 6 < b.length;
  for (let i = 0; i < b.length;) {
    let end = i + 6;
    if (head(i)) while (end < b.length && end - i < LONGEST && b[end] !== 13 && b[end] !== 10 && b[end] !== 255) end++;
    if (head(i) && b[end] === 13 && b[end + 1] === 10) {
      yield { byte: i + 6, t: start + b[i + 2] * 1000 + b[i + 3] * 5, port: b[i + 4] << 8 | b[i + 5], text: latin1(b.subarray(i + 6, end)) };
      i = end + 2;
      continue;
    }
    let next = i + 1;
    while (next < b.length && !head(next)) next++;
    yield { byte: i, text: latin1(b.subarray(i, Math.min(next, i + 200))), reason: 'Damaged record' };
    i = next;
  }
}
// JCY-1900. A head of 44 bytes, then FF FF 01 00, the length, 16 digits of time, the input in two bytes, 6 bytes, the message and 00 00 CR LF.
const boxed = b => latin1(b.subarray(0, 12)) === 'VoyageDtRec ' && b[28] === 1 && b[29] === 0;
function* stamps(b) {
  const tail = i => b[i] === 0 && b[i + 1] === 0 && b[i + 2] === 13 && b[i + 3] === 10;
  const size = i => { const n = b[i] === 255 && b[i + 1] === 255 && b[i + 2] === 1 && b[i + 3] === 0 ? be32(b, i + 4) : 0; return n >= 2 && n <= LONGEST && i + 36 + n <= b.length && tail(i + 32 + n) ? n : 0; };
  for (let i = 44; i < b.length;) {
    if (i === b.length - 4 && tail(i)) return;                      // the end of the file
    const n = size(i);
    if (n) {
      const m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)$/.exec(latin1(b.subarray(i + 8, i + 24))), t = m && utc(...m.slice(1, 7), m[7] * 10), text = latin1(b.subarray(i + 32, i + 32 + n));
      if (t === null) yield { byte: i + 32, text, reason: 'Invalid time' };
      else yield { byte: i + 32, t, port: b[i + 24] << 8 | b[i + 25], text: text.replace(/\r\n$/, '') };
      i += 36 + n;
      continue;
    }
    let next = i + 1;
    while (next < b.length && !size(next)) next++;
    yield { byte: i, text: latin1(b.subarray(i, Math.min(next, i + 200))), reason: 'Damaged record' };
    i = next;
  }
}
// Files named 260101,000000,DD,1.dat. A line with the time stands before the messages that came at that time.
// A damaged time ends the one before it, so that no message gets a borrowed time.
function* clocked(b, file) {
  let t = null, raw = false, empty = false;
  for (let i = 0, line = 1, end; i < b.length; i = end + 1, line++) {
    end = b.indexOf(10, i);
    if (end < 0) end = b.length;
    const text = latin1(b.subarray(i, end)).replace(/\r$/, ''), after = empty, x = /^((?:CH|COM)\d{1,3}):(.*)$/s.exec(text);
    // Behind "Recv Data!" stand binary bytes. They can run into the line with the time.
    if (text.startsWith('Recv Data!')) { t = null; raw = true; }
    const m = x ? null : CLOCK.exec(raw ? text.slice(Math.max(0, text.search(/(?:Time : |TIME:)[^:]*:\d\d:[^:]*$/))) : text);
    empty = !text;
    if (m) { t = utc(...m.slice(1, 7), m[7] ?? 0); raw = false; if (m[7]) file.fine = true; if (t === null) yield { line, byte: i, text, reason: 'Invalid time' }; }
    else if (x && t === null) yield { line, byte: i, text, reason: 'No time before the message' };
    else if (x) yield { line, byte: i + x[1].length + 1, t, port: x[1], text: x[2] };
    else if (/^TIME ?:|\d{4}-\d\d-\d\d|\d\d:\d\d:\d\d| UTC$/i.test(text)) { t = null; raw = false; yield { line, byte: i, text, reason: 'Invalid time' }; }
    else if (raw || !text) continue;
    else { if (after) t = null; yield { line, byte: i, text, reason: 'Unknown line' }; }
  }
}

// A .vee file holds one period of 15 s after the other. Each begins with a mark and the time. Newer files also have a directory
// of the sections with checksums. In older ones the section with the messages is found by its mark, and every record in it must fit.
const TABLE = Int32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? n >>> 1 ^ 0xedb88320 : n >>> 1; return n; });
const summed = b => { let c = -1; for (let i = 0; i < b.length; i++) if (i < 8 || i > 11) c = TABLE[(c ^ b[i]) & 255] ^ c >>> 8; return (~c >>> 0) === u32(b, 8); };
const word = n => 0x4afc0000 + n;
const marked = (b, o) => u32(b, o) === word(0x4df0) && u32(b, o + 4) === word(0x3000);
const timeAt = (b, o) => { const s = u32(b, o + 24), us = u32(b, o + 28); return s >= 946684800 && s < 4102444800 && us < 1e6 ? s * 1000 + Math.floor(us / 1000) : null; };
const SECTIONS = [80, 128, 92, 140, 104, 116, 152, 432];            // places of the lengths in the directory, in the order of the sections

function directory(head, room) {
  if (!summed(head) || u32(head, 508) !== word(0x3001)) return null;
  let at = 512;
  const found = SECTIONS.map(o => { const length = u32(head, o), own = { at, length }; at = u32(head, o + 4) * 512 === at && u32(head, o + 8) * 512 === length && length >= 512 ? at + length : NaN; return own; });
  return at === u32(head, 16) && at <= room ? { size: at, messages: found[1], network: found[6] } : null;
}
// Records of a section: the input, the length, and the time in tenths of a second. Null if one does not fit.
function serial(b, at) {
  const length = u32(b, at + 12), end = at + 24 + length, list = [], last = new Map();
  if (end > b.length || u32(b, at + 16)) return null;
  let o = at + 24, high = 0;
  while (o < end) {
    const n = b[o + 1], ds = u16(b, o + 2);
    if (n < 4 || o + n > end || ds > 149 || ds < last.get(b[o]) || ds + 1 < high) return null;
    last.set(b[o], ds); high = Math.max(high, ds);
    list.push({ port: b[o], ds, at: o + 4, end: o + n });
    o += n;
  }
  return list.length === u32(b, at + 20) ? list : null;
}
function network(b, at) {
  const length = u32(b, at + 12), end = at + 24 + length, list = [];
  if (!length) return list;
  if (end > b.length || length < 16 || u32(b, at + 32) !== length - 16) return null;
  let o = at + 40;
  while (o < end) {
    const n = u16(b, o + 2);
    if (n < 5 || o + n > end || b[o + 1] > 149) return null;
    list.push({ port: 'net-' + b[o], ds: b[o + 1], at: o + 4, end: o + n, whole: true });
    o += n;
  }
  return list.length === u32(b, at + 36) ? list : null;
}
function openFile(path) {
  const fd = openSync(path, 'r'), size = statSync(path).size;
  return { size, close: () => closeSync(fd), read(at, length) { const b = Buffer.alloc(Math.max(0, Math.min(length, size - at))); let n = 0; while (n < b.length) { const got = readSync(fd, b, n, b.length - n, at + n); if (!got) break; n += got; } return b.subarray(0, n); } };
}
function nextPeriod(file, from) {
  // Whole pieces, so that the one that was read last serves many periods.
  for (let base = from - from % PIECE; base < file.size; base += PIECE) {
    if (file.last?.base !== base) file.last = { base, b: file.read(base, PIECE + 31) };
    const { b } = file.last;
    for (let i = b.indexOf(0x4d, Math.max(0, from - base + 1)); i >= 0 && i <= PIECE; i = b.indexOf(0x4d, i + 1)) if (i && b[i - 1] === 0xf0 && b[i + 1] === 0xfc && i + 31 <= b.length && marked(b, i - 1)) return base + i - 1;
  }
  return -1;
}
// The sections with messages between two places, found by their mark: { at, records }, without records if one is damaged.
function sectionsOf(file, from, to) {
  const list = [];
  let free = from;
  for (let base = from; base < to; base += PIECE) {
    const b = file.read(base, Math.min(PIECE + 24, to - base));
    for (let i = b.indexOf(0x6f); i >= 0 && i < PIECE; i = b.indexOf(0x6f, i + 1)) {
      const at = base + i;
      if (at < free || b[i + 1] !== 1 || b[i + 2] !== 0xfc || b[i + 3] !== 0x4a || i + 24 > b.length || u32(b, i + 16)) continue;
      const length = u32(b, i + 12);
      if (length > PIECE || (!length && u32(b, i + 20)) || at + 24 + length > to) continue;
      const own = file.read(at, 24 + length), found = serial(own, 0);
      if (found) { list.push({ at, records: found.map(r => ({ ...r, at: at + r.at, end: at + r.end })) }); free = at + 24 + length; }
      else if (own[25] >= 4 && u16(own, 26) < 150 && own[25] <= length) list.push({ at });
    }
  }
  return list;
}
const STRAY = 'holds messages without a readable start of their period', DAMAGED = 'has a section of messages that is damaged';
const strays = (file, from, to) => sectionsOf(file, from, to).filter(s => !s.records || s.records.length).map(s => ({ t: null, at: s.at, records: [], reason: STRAY }));
// Every period with the places of its messages, { t, at, records, reason }. Without a time `t` is null, and the messages are not used.
function periodsOf(file) {
  const list = [];
  let at = nextPeriod(file, 0);
  if (at < 0) return list;
  list.push(...strays(file, 0, at));
  while (at >= 0) {
    const head = file.read(at, 512), t = timeAt(head, 0), own = { t, at, records: [], ...(t === null && { reason: 'has an unusable time' }) };
    if (u32(head, 20) === 0x300 || (head.length === 512 && u32(head, 508) === word(0x3001))) {
      own.directory = true;
      const d = head.length === 512 ? directory(head, file.size - at) : null;
      list.push(own);
      if (!d) { own.reason ??= 'has a damaged directory'; at = nextPeriod(file, at + 8); continue; }
      const part = ({ at: from, length }, inner, reader, id) => {
        const b = file.read(at + from, length), used = u32(b, 12);
        if (used < inner + 32 || used > length || !summed(b.subarray(0, used))) return DAMAGED;
        return (u32(b, inner) === word(id) && reader(b.subarray(0, used - 8), inner)?.map(r => ({ ...r, at: at + from + r.at, end: at + from + r.end }))) || 'has a section of messages with an unknown layout';
      };
      const found = [part(d.messages, 488, serial, 0x016f), part(d.network, 488, network, 0x01bf)], bad = found.filter(x => typeof x === 'string');
      own.sound = !bad.includes(DAMAGED);
      if (t !== null) { own.records = found.flatMap(x => (typeof x === 'string' ? [] : x)); if (bad.length) own.reason = bad.includes(DAMAGED) ? DAMAGED : bad[0]; }
      at += d.size;
      // The next period should begin here. If not, look for it. An index and settings can follow the last one.
      if (at + 32 > file.size || !marked(file.read(at, 32), 0)) {
        const next = nextPeriod(file, at);
        if (next < 0) list.push(...strays(file, at, file.size));
        else for (let i = at; i < next; i += PIECE) if (file.read(i, Math.min(PIECE, next - i)).some(x => x)) { list.push({ t: null, at, records: [], reason: 'has no readable start of a period' }); break; }
        at = next;
      }
      continue;
    }
    // The first section belongs to the period. Another one behind it has lost the start of its own period.
    const next = nextPeriod(file, at + 8), [first, ...others] = sectionsOf(file, at, next < 0 ? file.size : next);
    if (t !== null) { if (first?.records) Object.assign(own, { records: first.records, far: first.records.length ? first.at - at : 0 }); else own.reason = first ? DAMAGED : 'holds no messages'; }
    if (next >= 0) own.length = next - at;
    list.push(own, ...others.filter(s => !s.records || s.records.length).map(s => ({ t: null, at: s.at, records: [], reason: STRAY })));
    at = next;
  }
  doubtful(list);
  return list;
}
// The places of times that jump ahead for a moment. They lie behind the last good time `ref` by more than `ahead` ms, last a minute or
// less, and are all later than the time after them, which goes on from `ref`. A step that lasts longer is a clock that was set.
function misfits(times, ref, ahead) {
  const out = new Set();
  for (let i = 0; i < times.length; i++) {
    if (times[i] - ref > ahead) {
      let j = i + 1;
      while (j < times.length && times[j] >= times[i] && times[j] - times[i] <= 60000) j++;
      if (times[j] >= ref && times[i] - times[j] > (ref === -Infinity ? ahead : 0) && j - i <= times.length - j) { for (; i < j; i++) out.add(i); i--; continue; }
    }
    ref = Math.max(ref, times[i]);
  }
  return out;
}
// The same for periods, also for a time that is far too early, and for the first period alone.
function misplaced(list) {
  const t = list.map(p => p.t), out = new Set(), next = t[0] - t.at(-1) - PERIOD;
  if (t.length > 2 && t[0] - t[1] > PERIOD * 1.5 && t[2] > t[1] && t[2] - t[1] <= PERIOD * 1.5 && Math.abs(next) > PERIOD / 2) out.add(0);
  const first = out.size;
  for (const i of misfits(t.slice(first + 1), t[first], PERIOD * 1.5)) out.add(i + first + 1);
  for (let i = first + 1, ref = t[first]; i < t.length; i++) {
    if (out.has(i)) continue;
    let j = i;
    while (j < t.length && j - i < 4 && ref - t[j] > FAR) j++;
    if (j > i && t[j] >= ref && t[j] - ref <= FAR) { for (; i < j; i++) out.add(i); }
    ref = t[i];
  }
  return out;
}
// Without a directory the only section behind a header can belong to a later period whose own header is lost. Then the next period
// does not follow after 15 s, and the section stands farther away than a whole period is long.
function doubtful(periods) {
  const old = periods.filter(p => !p.directory && p.length), usual = old.map(p => p.length).sort((a, b) => a - b)[old.length >> 1];
  if (old.length > 2) periods.forEach((p, i) => { if (!p.directory && p.far > usual && !(Math.abs((periods[i + 1]?.t ?? Infinity) - p.t - PERIOD) <= PERIOD / 2)) Object.assign(p, { records: [], reason: 'is followed by a damaged stretch, so its messages can be later ones' }); });
}
// Messages of a period. One can go on in the next record of its input, also in the next period, and gets the time of its last byte.
function* pieces(file, period, open) {
  const cache = period.records.length ? { from: period.records.reduce((m, r) => Math.min(m, r.at), Infinity), to: period.records.reduce((m, r) => Math.max(m, r.end), 0) } : null, bytes = cache && file.read(cache.from, cache.to - cache.from);
  for (const r of period.records) {
    const own = bytes.subarray(r.at - cache.from, r.end - cache.from), t = period.t + r.ds * 100;
    let held = r.whole ? null : open.get(r.port), begin = 0;
    for (let i = 0; i < own.length; i++) {
      if (own[i] !== 10 && own[i] !== 13) continue;
      const text = (held?.text ?? '') + latin1(own.subarray(begin, i));
      if (text) yield { byte: held?.byte ?? r.at + begin, t, port: r.port, text };
      held = null; begin = i + 1;
    }
    if (begin < own.length || held) held = { byte: held?.byte ?? r.at + begin, text: (held?.text ?? '') + latin1(own.subarray(begin)) };
    if (held && (r.whole || held.text.length > LONGEST)) { yield { byte: held.byte, text: held.text.slice(0, 200), reason: 'Message without an end' }; held = null; }
    if (!r.whole) { if (held) open.set(r.port, held); else open.delete(r.port); }
  }
}
function* unfinished(open) { for (const x of open.values()) yield { ...x, reason: 'Message without an end' }; open.clear(); }

const KINDS = [
  { pattern: /(?:^|\/)\d{12}\/L\d{7}\.log$/i, depth: 2, layout: 'JRC, one file per minute (JCY-1800, JCY-1850)', read: steps, hour: true, proof: b => b[0] === 255 && b[1] === 255 },
  { pattern: /(?:^|\/)L_\d{6}\.log$/i, depth: 2, layout: 'JRC, records with a full time (JCY-1900)', read: stamps, proof: boxed },
  { pattern: /(?:^|\/)\d{6},\d{6},DD\d{0,2},\d{1,9}\.dat$/i, depth: 1, layout: 'Times before the messages (Danelec DM100 and others)', read: clocked, lines: true, proof: b => /(?:Time : |TIME:)\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(?:\.\d{3})?(?: UTC)?\r?(?:\n|$)/.test(latin1(b)) },
  { pattern: /\.vee$/i, depth: 1, layout: 'Danelec, periods of 15 s (.vee)', vee: true, proof: () => true }
];
// Which layout do these files have? `files` are { path, head } with the first 4 KB. Files of the kind without a readable start belong to it too.
export function layoutOf(files) {
  const found = KINDS.map(kind => ({ kind, files: files.filter(f => kind.pattern.test(f.path)) })).filter(x => x.files.some(f => x.kind.proof(f.head())));
  if (!found.length) return null;
  if (found.length > 1) throw Error(`The folder holds two kinds of recordings, such as ${found.map(x => x.files[0].path).join(' and ')}. Import each from its own folder.`);
  const [{ kind, files: own }] = found;
  if (kind.vee && own.length > 1) throw Error(`The folder holds ${own.length} files of the type .vee, such as ${own[0].path} and ${own[1].path}. Import each on its own.`);
  // The folder above the dates. Two of them are two recordings.
  const roots = new Set(own.map(f => f.path.replace(kind.depth === 2 ? /(?:^|\/)(?:\d{12}\/)?[^/]*$/ : /(?:^|\/)(?:\d{8}\/\d\d\/(?:[^/]*\/)?)?[^/]*$/, '')));
  if (roots.size > 1) throw Error(`The folder holds more than one recording: ${[...roots].slice(0, 2).map(r => r || 'the folder itself').join(' and ')}. Import each from its own folder.`);
  const named = own.map(f => ({ ...f, name: f.path.split('/').slice(kind.depth === 2 && /(?:^|\/)\d{12}\/[^/]+$/.test(f.path) ? -2 : -1).join('/') }));
  const twice = named.map(f => f.name).find((n, i, all) => all.indexOf(n) !== i);
  if (twice) throw Error(`The folder holds two files called ${twice}. Choose the folder of one recording only.`);
  const order = f => f.name.split(',').map((p, i) => (i === 3 ? p.padStart(20, '0') : p)).join(',');
  return { kind, files: named.sort((a, b) => (order(a) < order(b) ? -1 : 1)) };
}

// The folder of a JCY-1800 gives the date and the hour, the name of the file the minute. Null if the two leave the time open.
function minuteOf(name) {
  const m = /(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)\/L\d(\d\d)(\d{4})\.log$/i.exec(name);
  return m && m[7] === '0000' && ['00', m[6]].includes(m[5]) ? utc(m[1], m[2], m[3], m[4], m[6], 0) : null;
}
// One period with a time of its own between two that fit together has a damaged time.
function lonely(list) {
  const apart = (a, b) => Math.abs(a.t - b.t) > FAR;
  return list.filter((x, i) => {
    const [a, b] = i ? [list[i - 1], list[i + 1]] : [list[1], list[2]];
    return a && b && apart(x, a) && apart(x, b) && !apart(a, b);
  });
}

// `found` is the answer of layoutOf, with a function `open` on every file that gives the place where it can be read.
export function importRaw({ output, found, types, wanted }) {
  const { kind } = found, closed = [], warnings = [], files = [], front = new RegExp('^(?:\\\\[^\\\\]*\\\\)?' + wanted.source);
  const hash = path => { const f = openFile(path), h = createHash('sha256'); try { for (let at = 0; at < f.size; at += PIECE) h.update(f.read(at, PIECE)); return { bytes: f.size, sha256: h.digest('hex') }; } finally { f.close(); } };
  const whole = path => { const f = openFile(path); try { return f.read(0, f.size); } finally { f.close(); } };
  const minuteFrom = name => { const m = /(\d{8})(\d\d)\d\d\/L.(\d\d)\d{4}\.log$|(?:^|\/)(\d{6}),(\d\d)(\d\d)\d\d,/i.exec(name); if (!m) return null; const d = m[1] ?? '20' + m[4]; return utc(d.slice(0, 4), d.slice(4, 6), d.slice(6), m[2] ?? m[5], m[3] ?? m[6], 0); };
  let periods = [], turned = null, cutShort = 0;
  for (const f of found.files) {
    const own = { ...f, ...hash(f.full), kept: 0, other: new Map(), aside: new Map() }, close = reason => closed.push({ name: f.name, bytes: own.bytes, sha256: own.sha256, start: null, reason });
    if (!own.bytes) { close('is empty'); continue; }
    if (kind.read === steps && (own.start = minuteOf(f.name)) === null) { close('has a name that leaves its minute open'); continue; }
    if (kind.read === stamps) {
      const head = whole(f.full);
      if (!boxed(head)) { close('does not begin like a log of this recorder'); continue; }
      if (be32(head, 32) !== head.length - 48) cutShort++;
    }
    files.push({ ...own, id: files.length + 1 });
  }
  if (!files.length) throw Error(`No message could be read. The first file, ${closed[0].name}, ${closed[0].reason}.`);
  if (kind.vee) {
    const file = openFile(files[0].full);
    try { periods = periodsOf(file); } finally { file.close(); }
    if (!periods.length) throw Error(`${files[0].name} holds no period of a known layout. In the Danelec program VDR Explorer, “Tools” and “Export Data” write the serial data as text. Do not choose “Export raw data”, because it leaves out the times.`);
    // Periods with a time of their own between others that fit together. Then a time that falls back: a medium that is written in a
    // circle can begin with its newest part, or the clock was set back. One period alone is more likely a wrong time.
    const timed = periods.filter(p => p.t !== null), wrong = misplaced(timed);
    timed.forEach((p, i) => { if (wrong.has(i)) Object.assign(p, { records: [], reason: 'has a time that does not fit its neighbours', out: true }); });
    // What is missing or not used must not join two halves of a message.
    periods.forEach((p, i) => { p.alone = i > 0 && (periods[i - 1].t === null || periods[i - 1].out === true); });
    let used = timed.filter(p => !p.out);
    const falls = used.flatMap((p, i) => (i && p.t < used[i - 1].t ? [i] : [])), fall = i => used[i - 1].t - used[i].t, f = falls.reduce((m, i) => (m && fall(m) >= fall(i) ? m : i), 0);
    if (f && used.length - f > 1 && used.at(-1).t < used[0].t) {
      const last = used[f - 1];
      turned = { from: last.t, to: used[f].t, byte: used[f].at, close: Math.abs(used[0].t - used.at(-1).t - PERIOD) <= PERIOD / 2 };
      // Older messages can stand behind the start of the newest period, and without a directory nothing shows it.
      if (!last.directory) Object.assign(last, { records: [], reason: 'stands where older periods follow, so its messages can be older' });
      used = [...used.slice(f), ...used.slice(0, f)];
    }
    for (const p of periods) if (p.reason) closed.push({ name: files[0].name, start: p.t === null ? null : iso(p.t), byte: p.at, reason: p.reason });
    periods = used;
  }

  // All items of a file, or of a period of a .vee file, one group after the other.
  function* groups() {
    if (!kind.vee) {
      for (const f of files) { let n = 0; const items = []; for (const x of kind.read(whole(f.full), f)) items.push({ line: ++n, ...x }); yield { file: f, items }; }
      return;
    }
    const file = openFile(files[0].full), open = new Map();
    let n = 0, before = null;
    try {
      for (const p of periods) {
        const items = [];
        if (before === null || p.alone || p.t <= before || p.t - before > PERIOD * 1.5) for (const x of unfinished(open)) items.push({ line: ++n, ...x });
        for (const x of pieces(file, p, open)) items.push({ line: ++n, ...x });
        if (p === periods.at(-1)) for (const x of unfinished(open)) items.push({ line: ++n, ...x });
        before = p.reason ? null : p.t;                             // what is missing in a damaged period must not join two halves
        yield { file: files[0], items };
      }
    } finally { file.close(); }
  }
  // The kept lines in the order of time. `note` receives everything else.
  function* read(note) {
    const last = new Map();
    let waiting = [], done = -Infinity;
    let floor = -Infinity;                                           // the last time of the files before
    const useful = ({ file, items }, next) => {
      const times = items.filter(x => x.t !== undefined).map(x => x.t).sort((a, b) => a - b), middle = times[times.length >> 1], out = [], odd = new Set(), far = new Set(), inputs = new Map();
      // A time that jumps ahead for a moment, by the messages of the same input, also those in the next file. Without this the good
      // messages after it would run backwards. A time far from the file is judged by all inputs, because one can have a single message.
      if (!kind.vee) {
        const all = [...items, ...next?.items ?? []].filter(x => x.t !== undefined), mine = new Set(items);
        for (const x of all) { if (!inputs.has(x.port)) inputs.set(x.port, []); inputs.get(x.port).push(x); }
        for (const [port, list] of inputs) for (const i of misfits(list.map(x => x.t), last.get('Port.' + port) ?? -Infinity, 5000)) if (mine.has(list[i])) odd.add(list[i]);
        let least = Infinity, near = false;
        for (const x of all.toReversed()) { if (mine.has(x) && x.t - middle > FAR && x.t - least > FAR) far.add(x); if (x.t >= floor) least = Math.min(least, x.t); }
        for (const x of items) if (x.t !== undefined) { if (Math.abs(x.t - middle) <= FAR) near = true; else if (near && x.t < middle) far.add(x); }
        const named = middle === undefined ? null : minuteFrom(file.name);
        if (named !== null && Math.abs(middle - named) > FAR) note.named(file, middle - named);
      }
      for (const x of items) {
        const at = { file, ...x }, text = x.text, label = 'Port.' + x.port;
        if (x.reason) { note.aside(at, x.reason); continue; }
        note.line(file, label, text);
        if (!wanted.test(text)) continue;
        if (!front.test(text)) note.aside(at, 'Text before the message');
        else if (/[\x00-\x08\x0a-\x1f\x7f]/.test(text)) note.aside(at, 'Control character in the message');
        else if (far.has(x)) note.aside(at, 'Time far from its file');
        else if (odd.has(x)) note.aside(at, 'Time jumps ahead and comes back');
        else if (x.t < Math.max(done, last.get(label) ?? -Infinity)) note.aside(at, 'Time runs backwards', Math.max(done, last.get(label) ?? -Infinity) - x.t);
        else { last.set(label, x.t); out.push({ t: x.t, minute: Math.floor(x.t / 60000), file, line: x.line, byte: x.byte, label, text: `${iso(x.t)} ${label}: ${text}\n` }); }
      }
      for (const x of out) floor = Math.max(floor, x.t);
      return out;
    };
    // Each group with the one after it.
    function* pairs() { let held = null; for (const g of groups()) { if (held) yield [held, g]; held = g; } if (held) yield [held]; }
    for (const [group, next] of pairs()) {
      const own = useful(group, next), begins = own.reduce((m, x) => Math.min(m, x.t), Infinity);
      // Inputs can be a little out of order, also from one file to the next. Sorting keeps the order of equal times.
      waiting.sort((a, b) => a.t - b.t);
      const n = waiting.findIndex(x => x.t >= begins), ready = n < 0 ? waiting : waiting.slice(0, n);
      waiting = n < 0 ? own : [...waiting.slice(n), ...own];
      if (ready.length) done = ready.at(-1).t;
      yield* ready;
    }
    yield* waiting.sort((a, b) => a.t - b.t);
  }

  // First pass: count. No output is written if the input cannot be read.
  const slots = new Map(), asides = [], sources = new Map();
  const leaps = [], misnamed = [];
  let back = 0, seen = 0, previous = null, turnedBack = null;
  const count = {
    line(file, label, text) {
      seen++;
      if (!sources.has(label)) sources.set(label, { label, kept: 0, first: null, last: null });
      if (!wanted.test(text)) add(file.other, /[$!]([A-Z0-9]{3,10})(?=[,+-])/.exec(text)?.[1] ?? '(no sentence)');
    },
    named(file, by) { misnamed.push({ file, by }); },
    aside({ file, line, byte, text }, reason, by = 0) { if (by && !turnedBack) turnedBack = `${file.name}, byte ${byte}`; back = Math.max(back, by); add(file.aside, reason); asides.push([file.id, line, byte, reason, visible(text)].join('\t')); }
  };
  for (const x of read(count)) {
    const slot = slots.get(x.minute) ?? { sentences: 0, lines: 0, bytes: 0 }, source = sources.get(x.label), time = x.text.slice(0, 24);
    if (previous !== null && x.t - previous > FAR) leaps.push({ from: previous, to: x.t, file: x.file, byte: x.byte });
    previous = x.t;
    slot.sentences += compared(x.text);
    slot.lines++;
    slot.bytes += x.text.length;
    slots.set(x.minute, slot);
    x.file.kept++;
    source.kept++;
    source.first ??= time;
    source.last = time;
  }
  if (!slots.size) {
    if (!seen) throw Error(`No message could be read. ${closed.length ? `The first file or period, ${closed[0].name}, ${closed[0].reason}.` : 'The files have an unknown layout.'}`);
    throw Error('No sentence of the requested types: ' + types.join(', '));
  }
  const coarse = Boolean(kind.lines) && !files.some(f => f.fine);
  const length = blockLength(slots);

  // Second pass: write. A file that changed in between stops the run.
  mkdirSync(output, { recursive: true });
  const none = () => {}, writer = blockWriter(output, length);
  for (const x of read({ line: none, aside: none, named: none })) writer.add(x.minute, x.text, `${x.file.id}\t${x.line}\t${x.byte}`);
  for (const f of files) if (hash(f.full).sha256 !== f.sha256) throw Error(f.name + ' changed while it was read. Discard this output.');
  const blocks = writer.close();

  const some = list => `${list.slice(0, 3).map(f => `${f.name} ${f.reason}${f.start ? ` at ${f.start}` : ''}`).join(', ')}${list.length > 3 ? ` and ${list.length - 3} others` : ''}`;
  warnings.push(`This is an export of a voyage data recorder. Its layout is not published and was worked out from published notes only: ${kind.layout}. No real export was available for a check. Compare important values with the software of the manufacturer.`);
  warnings.push('Such a recorder can also store its own alarms, and rudder, engine and contacts in messages of the maker. They are not read here. Look at them in the software of the manufacturer.');
  if (!kind.lines) warnings.push(`The files are not text. A line number counts the messages and damaged places ${turned ? 'in the order of time and not in the order of the file' : 'from the start of the file'}. The byte in the index leads to the first letter of the message.`);
  if (coarse) warnings.push('The recorder notes whole seconds only.');
  const checked = periods.filter(p => p.sound).length, directories = periods.some(p => p.directory);
  warnings.push(checked ? `The checksums of ${checked} periods agree. They show accidental damage and no change on purpose.` : directories ? 'In no period did all checksums of the messages agree.' : 'No digests or checksums were checked for this export. Changes after the export cannot be seen.');
  if (kind.vee && periods.length && !directories) warnings.push('This .vee file has no directory of its sections. The messages were found by the marks in front of them.');
  if (turned) warnings.push(`The times fall back from ${iso(turned.from)} to ${iso(turned.to)} at byte ${turned.byte}. ${turned.close ? 'The end of the file goes on where its beginning starts, so it was probably written in a circle.' : 'The file was written in a circle, or the clock was set back. The recording does not show which.'} The parts were put in the order of their time, which is an assumption.`);
  if (leaps.length) warnings.push(`${leaps.length} steps of more than one hour in the times: ${leaps.slice(0, 3).map(s => `from ${iso(s.from)} to ${iso(s.to)} (${s.file.name}, byte ${s.byte})`).join(', ')}${leaps.length > 3 ? ` and ${leaps.length - 3} others` : ''}. A pause of the recording, a clock that was set, or a damaged time can cause them.`);
  if (misnamed.length) warnings.push(`The times in ${misnamed.length} files differ by more than one hour from the time in their names, such as ${misnamed[0].file.name} by ${(misnamed[0].by / FAR).toFixed(1)} h. The times in the files were used.`);
  if (found.shut?.length) {
    warnings.push(`${found.shut.length} files or folders below the folder were not read: ${some(found.shut)}.`);
    closed.push(...found.shut.map(f => ({ ...f, start: null })));
  }
  if (closed.length > (found.shut?.length ?? 0)) warnings.push(`${closed.length - (found.shut?.length ?? 0)} ${kind.vee ? 'periods' : 'files'} could not be read, or only in part: ${some(closed)}.`);
  if (cutShort) warnings.push(`${cutShort} files are shorter or longer than they say. The end may be missing.`);
  const reasons = new Map();
  for (const f of files) for (const [reason, n] of f.aside) add(reasons, reason, n);
  for (const [reason, n] of reasons) warnings.push(`${n} lines were set aside: ${reason}${reason === 'Time runs backwards' ? `, by up to ${(back / 1000).toFixed(3)} s, first in ${turnedBack}` : ''}. They are in set-aside.tsv and not in the logs.`);
  const report = {
    format: 'SECURITE-IMPORT-VDR/1', types, layout: kind.layout, blockMinutes: length, warnings, check: null, sources: [...sources.values()], closed,
    files: files.map(f => ({ id: f.id, name: f.name, bytes: f.bytes, sha256: f.sha256, kept: f.kept, otherSentences: Object.fromEntries([...f.other].sort()), setAside: Object.fromEntries(f.aside) })), blocks
  };
  writeReport(output, 'source\tline\tbyte\treason\ttext', asides, report);
  return report;
}
