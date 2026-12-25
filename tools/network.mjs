// Read control commands (Modbus TCP and S7), connections and silent devices from a network capture. See docs/NETWORK.md.
// Usage: node tools/network.mjs --out=REPORT.html [--at=2026-03-14T22:16:00Z] [--ship=LIST.txt] CAPTURE...   (--json prints the data)
// Add --log=PREPARED.log to put the changes of rudder, engine and alarms on the same time line. Repeat it for each log and each part. --list prints a list of the ship to fill in.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { packets } from './capture.mjs';
import { readMoment } from './events.mjs';
import { renderNetwork } from './network-page.mjs';
import { inspect } from './report.mjs';
import { S7_PORT, content, frame, memoryOf, nameOf, readS7 } from './s7.mjs';
import { VERSION, command, outside } from './shared.mjs';
import { compareShip, readShip, shipTemplate } from './ship.mjs';
import { combineAll, readClock } from './timeline.mjs';

export const NETWORK = {
  before: 600, after: 300,       // seconds around the event. A short recording is divided in two halves before the event
  known: 300,                    // seconds of recording before these that are needed to call something new
  silence: 10, intervals: 5,     // a device is silent after 10 s, or after five of the interval that 90% of its messages keep
  together: 5,                   // devices that stop within 5 s are listed together
  steady: 60,                    // active seconds after which the silence of a device without commands is judged
  faster: 5, many: 10,           // a command counts as more frequent at five times its earlier rate and at least ten times
  few: 3,                        // a register with up to three earlier values is a switch, any other value is new. A value that always changes is only marked when it leaves its earlier range by the full width. An output is always a switch
  scan: 10, minute: 60,          // ten different ports or devices tried within a minute
  busy: 10,                      // a switch that changes more often than this around the event is a pulse and not listed one by one
  again: 30, cycle: 120,         // an equal command is a repeat within 30 s, or within 120 s from the fourth on, or when the device was read in between and still had the value
  wait: 3,                       // seconds that a connection waits for a missing packet
  kept: 128, idle: 300,          // a packet is a repeat when its bytes are among the last 128 pieces of its direction, which was not quiet for 5 minutes. Anything else begins a new connection
  back: 1,                       // seconds that the clock of the capture may step back without a remark
  flood: 50                      // fifty new addresses within a minute, not counting the first minute of the recording
};
const WRITES = new Set([5, 6, 15, 16, 21, 22, 23]), ASKS = new Set([1, 2, 3, 4, 7, 11, 12, 17, 20, 24, 43]);
const REMOTE = { 20: 'FTP', 21: 'FTP', 22: 'SSH', 23: 'Telnet', 69: 'TFTP', 135: 'Windows RPC', 139: 'Windows shares', 445: 'Windows shares', 3389: 'Remote Desktop', 5800: 'VNC', 5900: 'VNC', 5938: 'TeamViewer', 5985: 'Windows remote management', 5986: 'Windows remote management' };
const CONTROL = { 2222: 'EtherNet/IP', 802: 'Modbus with encryption', 2404: 'IEC 60870-5-104', 4840: 'OPC UA', 9600: 'FINS', 20000: 'DNP3', 34962: 'PROFINET', 34963: 'PROFINET', 34964: 'PROFINET', 44818: 'EtherNet/IP', 47808: 'BACnet' };
// Packets that hold no Internet part or no connection. They are counted and cannot hide a Modbus TCP message.
const PLAIN = { 0x8808: 'flow control', 0x8809: 'link control', 0x8892: 'PROFINET', 0x888e: 'network login', 0x88a4: 'EtherCAT', 0x88ab: 'POWERLINK', 0x88b8: 'GOOSE', 0x88ba: 'sampled values', 0x88cc: 'LLDP', 0x88e3: 'ring control', 0x88f7: 'time protocol', 0x88fb: 'ring control', 0x9000: 'line test' };
const SILENT = new Set([1, 2, 58, 88, 89, 103, 112]), TUNNEL = { 4: 'IP inside IP', 41: 'IPv6 inside IP', 47: 'tunnel (GRE)', 50: 'encrypted (IPsec)', 51: 'IPsec' }, CARRIER = { 4789: 'tunnel (VXLAN)', 6081: 'tunnel (Geneve)', 8472: 'tunnel (VXLAN)', 37008: 'tunnel (TZSP)' };
const VPN = { 1194: 'encrypted (OpenVPN)', 4500: 'encrypted (IPsec)', 51820: 'encrypted (WireGuard)' };
const MODBUS = 502, READ = new Set([MODBUS, S7_PORT]), get = (map, key, make) => { let v = map.get(key); if (v === undefined) map.set(key, v = make()); return v; };

// The Internet part of one packet. `closed` says why a packet could not be opened, `plain` names one that holds no Internet part.
function dissect(b, link) {
  let i, type, vlan = '';
  if (link === 1) { type = b.length >= 14 ? b.readUInt16BE(12) : -1; i = 14; }
  else if (link === 113) { type = b.length >= 16 ? b.readUInt16BE(14) : -1; i = 16; }
  else if (link === 276) { type = b.length >= 20 ? b.readUInt16BE(0) : -1; i = 20; }
  else if (link === 101 || link === 12 || link === 228 || link === 229) { type = b[0] >> 4 === 6 ? 0x86dd : 0x800; i = 0; }
  else return { closed: `link type ${link}` };
  if (type >= 0 && type < 0x600 && b.length >= i + 8 && b.readUInt32BE(i) === 0xaaaa0300 && !b.readUInt16BE(i + 4)) { type = b.readUInt16BE(i + 6); i += 8; }                  // the old form of Ethernet (SNAP), which some controllers use for address messages
  for (let size; (size = type === 0x892f ? 6 : [0x8100, 0x88a8, 0x9100].includes(type) ? 4 : 0) && b.length >= i + size; i += size) { if (size === 4 && b.readUInt16BE(i) & 4095) vlan += `${vlan && ' in '}${b.readUInt16BE(i) & 4095}`; type = b.readUInt16BE(i + size - 2); }   // VLAN tags and the tag of a ring network (HSR)
  if (type === 0x806) return b.length >= i + 28 && b.readUInt16BE(i + 2) === 0x800
    ? { arp: true, mac: Array.from(b.subarray(i + 8, i + 14), x => x.toString(16).padStart(2, '0')).join(':'), src: Array.from(b.subarray(i + 14, i + 18)).join('.') } : { plain: 'address messages' };
  const short = { closed: 'incomplete or damaged header' };
  let protocol, src, dst, end, next;
  if (type === 0x800) {
    if (b.length < i + 20 || b[i] >> 4 !== 4) return short;
    const head = (b[i] & 15) * 4, total = b.readUInt16BE(i + 2);
    if (head < 20 || b.length < i + head) return short;
    protocol = b[i + 9]; src = Array.from(b.subarray(i + 12, i + 16)).join('.'); dst = Array.from(b.subarray(i + 16, i + 20)).join('.');
    if (b.readUInt16BE(i + 6) & 0x3fff) return { src, dst, piece: true };
    next = i + head; end = total ? i + total : b.length;             // 0 when the network card divides the packet later
  } else if (type === 0x86dd) {
    if (b.length < i + 40) return short;
    const name = at => { const p = []; for (let k = 0; k < 16; k += 2) p.push(b.readUInt16BE(at + k).toString(16)); return p.join(':'); };
    protocol = b[i + 6]; src = name(i + 8); dst = name(i + 24); next = i + 40; end = b.readUInt16BE(i + 4) ? next + b.readUInt16BE(i + 4) : b.length;
    while ([0, 43, 44, 60].includes(protocol) && b.length >= next + 8) {                 // headers between the addresses and the data
      if (protocol === 44 && b.readUInt16BE(next + 2) & 0xfff9) return { src, dst, piece: true };
      const size = protocol === 44 ? 8 : (b[next + 1] + 1) * 8;
      protocol = b[next]; next += size;
    }
  } else if (type < 0) return short;
  else if (type < 0x600) return { plain: 'spanning tree and similar' };
  else return PLAIN[type] ? { plain: PLAIN[type] } : { closed: `Ethernet type 0x${type.toString(16).padStart(4, '0')}` };
  const x = { src, dst, vlan };
  if (protocol === 17 && b.length >= next + 8) {
    const dp = b.readUInt16BE(next + 2);
    const shut = VPN[dp] ?? VPN[b.readUInt16BE(next)];
    if (shut && b.length > next + 9) return { ...x, closed: shut };
    return CARRIER[dp] ? { ...x, closed: CARRIER[dp] } : { ...x, udp: true, sp: b.readUInt16BE(next), dp, data: b.subarray(next + 8, Math.min(end, b.length)) };
  }
  if (protocol !== 6 && protocol !== 17) return SILENT.has(protocol) ? x : { ...x, closed: TUNNEL[protocol] ?? `Internet protocol ${protocol}` };
  if (protocol === 17 || b.length < next + 20) return { ...x, ...short };
  const start = next + (b[next + 12] >> 4) * 4;
  return { ...x, tcp: true, sp: b.readUInt16BE(next), dp: b.readUInt16BE(next + 2), seq: b.readUInt32BE(next + 4), flags: b[next + 13],
    size: Math.max(0, end - start), data: b.subarray(Math.min(start, b.length), Math.min(end, b.length)) };
}

// Length of the next Modbus message, 0 when more bytes are needed, -1 when it is none.
function modbusFrame(b) {
  if (b.length < 8) return 0;
  const length = b.readUInt16BE(4);
  return b.readUInt16BE(2) !== 0 || length < 2 || length > 254 ? -1 : b.length < 6 + length ? 0 : 6 + length;
}
// Put the bytes of one direction in order. `emit(bytes, place)` receives whole messages, which `sizeOf` measures, `miss(kind, t, since)` everything that could not be read. A loss lies somewhere between `since` and `t`.
function stream(emit, miss, sizeOf = modbusFrame) {
  let next = null, held = [], bytes = null, last = null, read = null, kept = [], loose = false;    // `read` is the time of the last segment in order, `kept` holds the last pieces that were read
  const keep = (seq, data, size) => { kept.push({ seq, size, data: Buffer.from(data) }); if (kept.length > NETWORK.kept) kept.shift(); };
  // Whether these bytes were read before: `same`, `other` when the content was different, `new` when they were not recorded so far.
  const seen = (seq, data, size) => {
    let left = size, other = false;
    for (let i = kept.length - 1; i >= 0 && left; i--) {
      const k = kept[i], from = Math.max(0, (k.seq - seq) | 0), to = Math.min(size, (k.seq + k.size - seq) | 0);
      if (to <= from) continue;
      left -= to - from;
      const a = data.subarray(from, to), at = from - ((k.seq - seq) | 0), b = k.data.subarray(at, at + to - from), n = Math.min(a.length, b.length);
      if (!a.subarray(0, n).equals(b.subarray(0, n))) other = true;
    }
    return other ? 'other' : left > 0 ? 'new' : 'same';
  };
  // Read the whole messages of a packet that has no place in the order, such as a second one with the same number and other content.
  const aside = x => { for (let b = x.data, seq = x.seq, n; b.length && (n = sizeOf(b)) > 0; b = b.subarray(n), seq = (seq + n) >>> 0) if (seen(seq, b.subarray(0, n), n) !== 'same') emit(b.subarray(0, n), x.place); };
  const accept = (data, place, size) => {
    keep(next, data, size);
    next = (next + size) >>> 0; read = place.t;
    let rest = Boolean(bytes?.length), b = rest ? Buffer.concat([bytes, data]) : data;
    if (data.length < size) { miss('cut', place.t); b = b.subarray(b.length); }          // the capture kept only the start of the packet
    for (let size2; b.length && (size2 = sizeOf(b));) {
      if (size2 < 0) {
        miss('unread', place.t);
        b = rest ? data : b.subarray(b.length);                                        // what was left over did not fit, so try again at the start of this packet
        rest = false;
        continue;
      }
      emit(b.subarray(0, size2), place, loose);
      b = b.subarray(size2);
      rest = false;
    }
    bytes = Buffer.from(b);
  };
  const offer = x => {                                                                  // true when the segment is used up
    const ahead = (x.seq - next) | 0;
    if (ahead > 0) return false;
    const old = Math.min(-ahead, x.size);
    if (old && x.size > 1 && seen(x.seq, x.data.subarray(0, old), old) === 'other') { miss('twice', x.t); if (old === x.size) { aside(x); return true; } }
    if (-ahead < x.size) accept(x.data.subarray(Math.min(-ahead, x.data.length)), x.place, x.size + ahead);
    return true;
  };
  const release = () => { for (let again = true; again;) { again = false; held = held.filter(x => (offer(x) ? ((again = true), false) : true)); } };
  const skip = () => {                                                                  // a segment is missing in the capture
    held.sort((a, b) => (a.seq - b.seq) | 0);
    miss('lost', held[0].t, Math.min(read ?? held[0].t, held[0].t)); bytes = null; next = held[0].seq; loose = true; release(); loose = false;
  };
  const finish = () => { while (held.length) skip(); if (bytes?.length) miss('half', last); bytes = null; };     // the rest of a message never came
  return {
    waiting: () => held.length > 0,
    open(seq, t) { finish(); next = (seq + 1) >>> 0; last = read = t; kept = []; },
    oldest: () => held[0]?.t ?? Infinity,
    expire(t) { while (held.length && Math.abs(t - held[0].t) > NETWORK.wait) skip(); },
    add(x) {
      if (!x.size || next === null && x.size === 1) return;                             // one byte at the start is the sign of life of an idle connection
      next ??= x.seq;
      const behind = (next - x.seq) | 0;
      const fresh = behind > 1 && seen(x.seq, x.data.subarray(0, behind), Math.min(behind, x.size)) === 'new';
      if (fresh && kept.some(k => k.seq === ((x.seq + x.size) >>> 0))) {                // a packet that was missed fills its gap late
        miss('lost', x.t, last ?? x.t); aside(x); keep(x.seq, x.data, x.size); last = x.t;
        return;
      }
      if (fresh || behind > 1 && last !== null && x.t - last > NETWORK.idle) { while (held.length) skip(); miss('lost', x.t, last ?? x.t); next = x.seq; bytes = null; kept = []; }
      last = x.t;
      if (offer(x)) { if (held.length) release(); return; }
      held.push({ ...x, data: Buffer.from(x.data) });
      while (held.length > 64 || held.length && Math.abs(x.t - held[0].t) > NETWORK.wait) skip();
    },
    close: finish
  };
}

// Capture time minus the time that a time server sent (NTP, RFC 5905), in seconds. Null when the message does not tell the time.
export function ntpDifference(data, ns) {
  if (data.length < 48 || ![4, 5].includes(data[0] & 7) || data[0] >> 6 === 3 || !data[1] || data[1] > 15) return null;
  const seconds = data.readUInt32BE(40), part = data.readUInt32BE(44);
  if (!seconds) return null;
  const unix = seconds - 2208988800 + (seconds < 2 ** 31 ? 2 ** 32 : 0);                 // the count starts again in 2036
  return Number(ns - BigInt(unix) * 1000000000n) / 1e9 - part / 2 ** 32;
}

// What a request asks for. `value` is null when the message does not hold what its header promises.
export function readRequest(p) {
  const code = p[0], u16 = i => (p.length >= i + 2 ? p.readUInt16BE(i) : null), words = (i, n) => (p.length === i + 2 * n ? Array.from({ length: n }, (_, k) => p.readUInt16BE(i + 2 * k)) : null);
  const bits = (i, n) => (p.length === i + Math.ceil(n / 8) ? Array.from({ length: n }, (_, k) => p[i + (k >> 3)] >> (k & 7) & 1) : null);
  if (code === 5) return { table: 'coil', address: u16(1), count: 1, value: p.length === 5 && !p[4] && (p[3] === 255 || !p[3]) ? [p[3] ? 1 : 0] : null };
  if (code === 6) return { table: 'register', address: u16(1), count: 1, value: words(3, 1) };
  if (code === 15) return { table: 'coil', address: u16(1), count: u16(3), value: bits(6, u16(3) ?? 0) };
  if (code === 16) return { table: 'register', address: u16(1), count: u16(3), value: words(6, u16(3) ?? 0) };
  if (code === 22) return { table: 'register', address: u16(1), count: 1, value: words(3, 2), mask: true };
  if (code === 23) return { table: 'register', address: u16(5), count: u16(7), value: words(10, u16(7) ?? 0) };
  if (code === 21) return { table: 'file', file: u16(3), address: u16(5), count: u16(7), value: p[1] === p.length - 2 ? words(9, u16(7) ?? 0) : null };      // one record. Several in one message are compared as a whole
  if (code === 8) return { table: 'device', address: u16(1), count: null, value: null };    // sub-function 1 restarts, 4 silences the device
  if (code <= 4) return { table: code < 3 ? 'coil' : 'register', address: u16(1), count: u16(3), value: null };
  // The kind of a message that the standard does not define. In code 90 a byte for the session comes first, then the function. In a CANopen message (43/13) the byte after the kind tells reading from writing.
  if (code === 43 && p[1] !== 13) return { table: 'device', address: null, count: null, value: null };
  return { table: 'device', address: null, count: null, value: null, part: p[code === 90 || code === 43 ? 2 : 1] ?? null };
}
const ORDER = ['sender', 'target', 'kind', 'place', 'accepted', 'value', 'rate', 'range'];     // the signs of something new. `range` alone is not unusual
const isCommand = (code, r) => WRITES.has(code) || code === 8 && [1, 4].includes(r.address) || code === 43 && r.part !== undefined || code > 0 && code < 128 && code !== 8 && !ASKS.has(code);
const hex = b => Array.from(b, x => x.toString(16).padStart(2, '0')).join(' ');
// A whole Modbus TCP message, for connections on other ports.
const looksLikeModbus = b => b.length >= 8 && b.readUInt16BE(2) === 0 && b.readUInt16BE(4) === b.length - 6 && b.length <= 260 && (WRITES.has(b[7] & 127) || ASKS.has(b[7] & 127) || b[7] === 8 || b[7] === 90);
const looksLikeS7 = b => b.length >= 17 && frame(b) > 0 && b[5] === 0xf0 && b[4] === 2 && b[7] === 0x32 && [1, 2, 3, 7].includes(b[8]);

// What a capture showed about one register or output, in the order of time. `read` is the last time a computer read this value.
function remember(table, address, t, v, read) {
  const list = get(table, address, () => []), last = list.at(-1);
  if (last && last.v === v && t >= last.t) { if (read) last.read = t; return; }
  list.push({ t, v, read: read ? t : null });
  if (last && t < last.t) list.sort((a, b) => a.t - b.t);
  if (list.length > 8) list.shift();
}
const recall = (table, address, t) => { const list = table.get(address); if (list) for (let i = list.length - 1; i >= 0; i--) if (list[i].t <= t) return list[i].v === null ? null : list[i]; return null; };

// Put packets right that stand up to a second too late in the file, as in captures of two network cards.
function* settled(rows) {
  const held = [];
  for (const p of rows) {
    if (p.ns === null) { yield p; continue; }
    if (held.length && held.at(-1).ns - p.ns > 1000000000n) { yield* held; held.length = 0; }          // the clock was set back
    let i = held.length;
    while (i && held[i - 1].ns > p.ns) i--;
    held.splice(i, 0, p);
    if (held.length > 64) yield held.shift();
  }
  yield* held;
}

// All packets of one session in the order of time.
function* inOrder(files, note) {
  const queue = files.map((f, file) => ({ f, rows: settled(packets(f.path, f.hash, { tail: n => { f.unread += n; }, dropped: (face, n) => { f.drops.set(face, n); }, other: () => {} })), file }));
  for (const q of queue) q.now = q.rows.next();
  for (;;) {
    let best = null;
    for (const q of queue) {
      while (!q.now.done && q.now.value.ns === null) { note.untimed++; q.now = q.rows.next(); }
      if (!q.now.done && (!best || q.now.value.ns < best.now.value.ns)) best = q;
    }
    if (!best) return;
    best.f.packets++;
    yield { ...best.now.value, file: best.file + 1 };
    best.now = best.rows.next();
  }
}

// Seconds without a sign of life. `times` holds the seconds in which there was one.
function silencesOf(times, end) {
  if (times.length < 2) return [];
  const steps = []; for (let i = 1; i < times.length; i++) steps.push(times[i] - times[i - 1]);
  const usual = [...steps].sort((a, b) => a - b)[Math.floor(steps.length * 0.9)], limit = Math.max(NETWORK.silence, NETWORK.intervals * usual), found = [];
  steps.forEach((s, i) => { if (s > limit) found.push({ from: times[i], to: times[i + 1] }); });
  if (end - times.at(-1) > limit) found.push({ from: times.at(-1), to: null });
  return found;
}

export function inspectNetwork(paths, { at = null, ship = null } = {}) {
  const files = paths.map(path => ({ path, name: basename(path), bytes: statSync(path).size, hash: createHash('sha256'), packets: 0, unread: 0, drops: new Map() }));
  const note = { untimed: 0, pieces: 0, cut: 0, lost: 0, unread: 0, half: 0, alone: 0, odd: 0, sent: 0, twice: 0, begun: 0, back: null }, dark = new Set(), hidden = new Set(), spans = [];     // `dark` holds the seconds with something that could not be read, `spans` the times in which a packet was missed, `hidden` the seconds with messages of other control protocols
  const miss = (kind, t, since = t) => { note[kind]++; if (t - since > 1) spans.push([since, t]); else dark.add(Math.floor(since)).add(Math.floor(t)); };
  const hosts = new Map(), links = new Map(), streams = new Map(), groups = new Map(), values = new Map(), devices = new Map(), macs = new Map(), alive = [], cuts = [], timers = new Map(), closed = new Map(), plain = new Map(), elsewhere = new Map(), waiting = new Set();
  let start = null, end = null, count = 0, messages = 0;
  const tick = (list, t) => { if (!list.length || Math.abs(t - list.at(-1)) >= 1) list.push(t); };

  // Keep one command. `known` holds what the place held before, `raw` the content that cannot be read as values and `shown` how the page prints it.
  function record(client, server, unit, code, r, place, known, raw, shown) {
    const g = get(groups, [client, server, unit, code, r.file, r.name ?? r.address, r.count, r.part].join(' '), () => ({ client, server, unit, code, table: r.table, address: r.address, count: r.count, mask: Boolean(r.mask),
      ...(r.file != null && { file: r.file }), ...(r.s7 && { name: r.name, s7: r.s7 }), ...(r.part != null && { part: r.part }), times: [], which: [], nth: [], held: [], state: [], places: [], runs: [] }));
    const text = r.value ? r.value.join(' ') : raw, now = known?.some(Boolean) ? known.map(x => x?.v ?? null) : null;
    let run = g.runs.at(-1);
    // Equal commands are one run as long as the place keeps the value.
    if (!run || run.text !== text || run.done && now?.some((v, k) => v !== null && v !== r.value[k]))
      g.runs.push(run = { text, value: r.value, ...(raw !== null && { bytes: shown }), was: now, first: place, last: place, accepted: null, sent: 0, done: 0, refused: 0, unclear: 0 });
    g.held.push(known?.every((x, k) => x && x.v === r.value[k] && x.read !== null && (!run.sent || x.read > run.last.t)) ? 1 : 0);
    g.times.push(place.t); g.places.push(place); g.which.push(g.runs.length - 1); g.nth.push(run.sent); g.state.push(0);
    run.sent++; run.last = place;
    return { run, g, i: g.times.length - 1 };
  }
  // The answer to a command: 1 accepted, 2 refused, 3 an answer that leaves the result open.
  const settleCommand = (x, state) => { x.run[['done', 'refused', 'unclear'][state - 1]]++; x.g.state[x.i] = state; if (state === 1) x.run.accepted ??= x.place; };

  function modbus(link, request, b, place) {
    const code = b[7], unit = b[6], id = b.readUInt16BE(0), pdu = b.subarray(7), device = get(devices, link.server, () => ({ answers: [], asked: [], units: new Set(), clients: new Map() }));
    messages++; link.messages++;
    if (request) get(device.clients, link.client, () => ({ first: place, messages: 0 })).messages++;
    const memory = get(values, `${link.server} ${unit}`, () => ({ coil: new Map(), register: new Map() }));
    if (request) {
      const r = readRequest(pdu), asked = { ...r, code, place };
      device.units.add(unit); tick(device.asked, place.t);
      if (isCommand(code, r)) {
        const known = r.value && !r.mask && memory[r.table] ? r.value.map((_, k) => recall(memory[r.table], r.address + k, place.t)) : null, raw = r.value ? null : hex(code === 90 ? pdu.subarray(2) : pdu.subarray(1));
        Object.assign(asked, record(link.client, link.server, unit, code, r, place, known, raw, hex(pdu.subarray(0, 24)) + (pdu.length > 24 ? ' …' : '')));
      }
      if (link.open.size > 256) link.open.delete(link.open.keys().next().value);
      link.open.set(`${id} ${unit}`, asked);
      return;
    }
    const asked = link.open.get(`${id} ${unit}`);
    tick(device.answers, place.t);
    if (!asked) { const c = code & 127; if (WRITES.has(c) || c && c !== 8 && !ASKS.has(c) || c === code && isCommand(c, readRequest(pdu))) miss('alone', place.t); return; }
    link.open.delete(`${id} ${unit}`);
    const judge = state => { if (asked.run) settleCommand(asked, state); };
    if (code & 128) { judge([5, 11].includes(pdu[1]) ? 3 : 2); return; }               // 5: the device is still working on it, 11: the device behind a gateway did not answer
    if (asked.code !== code) { if (isCommand(code, readRequest(pdu))) miss('alone', place.t); else note.odd++; return; }
    judge(1);
    const table = memory[asked.table], keep = (k, v, read) => remember(table, asked.address + k, place.t, v, read);
    if (!table) return;
    if (asked.mask) { const old = recall(table, asked.address, place.t); keep(0, old && asked.value ? (old.v & asked.value[0] | asked.value[1] & ~asked.value[0]) & 65535 : null, false); }
    else if (asked.run) asked.value?.forEach((v, k) => keep(k, v, false));
    else if (code === 3 && pdu.length === 2 + 2 * asked.count) for (let k = 0; k < asked.count; k++) keep(k, pdu.readUInt16BE(2 + 2 * k), true);
    else if (code === 1 && pdu.length === 2 + Math.ceil(asked.count / 8)) for (let k = 0; k < asked.count; k++) keep(k, pdu[2 + (k >> 3)] >> (k & 7) & 1, true);
  }
  // S7 on a connection to port 102. Either side may ask, because controllers also write to each other over a connection that the other one opened.
  function s7(link, request, b, place) {
    const part = content(b), side = request ? 'out' : 'in';
    if (!part) return;
    link.halfAt = place.t;
    const whole = link.half[side] ? Buffer.concat([link.half[side], part.data]) : part.data;
    link.half[side] = part.last || whole.length > 65536 ? null : Buffer.from(whole);
    if (!part.last || !whole.length) return;
    if (whole[0] !== 0x32) { link.foreign = whole[0] === 0x72 ? 'the newer S7 of Siemens (S7comm-plus)' : whole[0] >= 0x14 && whole[0] <= 0x17 && whole[1] === 3 ? 'encrypted S7' : 'other messages on port 102, such as IEC 61850'; hidden.add(Math.floor(place.t)); return; }
    const m = readS7(whole), [from, to] = request ? [link.client, link.server] : [link.server, link.client];
    messages++; link.messages++;
    if (!m) return;
    if (m.damaged) { miss('unread', place.t); return; }
    if (m.transfer) { if (!link.loading) { link.loading = true; miss('begun', place.t); } return; }      // the controller fetches the parts of a block that was announced before
    if (m.commands?.some(c => c.code === 'S7 download')) link.loading = true;
    const device = a => get(devices, a, () => ({ answers: [], asked: [], units: new Set(), clients: new Map() })), memory = a => (device(a).s7 ??= memoryOf(remember, recall));
    if (m.ask) {
      if (m.sent) miss('sent', place.t);
      get(device(to).clients, from, () => ({ first: place, messages: 0 })).messages++;
      tick(device(to).asked, place.t);
      const list = m.commands.map(r => ({ r, place, ...record(from, to, 0, r.code, r, place, r.value ? memory(to).known(r.s7, place.t) : null, r.text, r.text) }));
      if (link.open.size > 256) link.open.delete(link.open.keys().next().value);
      link.open.set(`${side} ${m.key}`, { ...m, list });
      return;
    }
    const key = `${request ? 'in' : 'out'} ${m.key}`, asked = link.open.get(key);
    if (asked || !request) tick(device(from).answers, place.t);                           // a computer that hands over the parts of a block is no control device
    if (!asked) { if (m.command) miss('alone', place.t); return; }
    link.open.delete(key);
    if (m.fn !== undefined && m.fn !== asked.fn && !m.refused) { if (m.command) miss('alone', place.t); else note.odd++; return; }
    const got = m.refused || !m.parts ? null : m.parts(), mixed = asked.fn === 5 && !asked.places && got?.some(x => x.code === 0xff) && got.some(x => x.code !== 0xff);
    asked.list.forEach((x, i) => {
      const ok = !m.refused && (asked.fn !== 5 || got?.[asked.places ? i : 0]?.code === 0xff);
      settleCommand(x, mixed ? 3 : ok ? 1 : 2);
      if (ok && x.r.value && asked.places) memory(from).keep(x.r.s7, x.r.bytes, place.t, false);
    });
    if (asked.fn === 4 && asked.places && got) asked.places.forEach((x, i) => { if (got[i].code === 0xff && got[i].data.length === Math.max(1, x.width * x.count)) memory(from).keep(x, got[i].data, place.t, true); });
  }
  // While one direction waits for a missing packet, the other one waits too. Otherwise an answer would come before its question.
  function settle(link, force) {
    if (!link.pending.length || !force && link.ways.some(w => w.waiting())) return;
    const list = link.pending;
    link.pending = []; waiting.delete(link);
    // A message that came before the end of an earlier one of its direction counts from there, because the device could not read it sooner.
    const latest = {};
    for (const m of list) { const l = latest[m.request]; m.at = !m.loose && l && l.t > m.place.t ? l : m.place; latest[m.request] = m.at; if (m.at !== m.place) m.place = { ...m.place, t: m.at.t, ns: m.at.ns }; }
    if (list.length > 1) list.sort((a, b) => a.at.t - b.at.t || a.at.file - b.at.file || a.at.packet - b.at.packet);
    for (const m of list) (link.port === S7_PORT ? s7 : modbus)(link, m.request, m.b, m.place);
  }

  let checked = -Infinity, clockAt = null;
  let oldest = Infinity;                                                                  // nothing that waits is older, so nothing can expire before
  const held = link => { for (const w of link.ways) oldest = Math.min(oldest, w.oldest()); };
  for (const p of inOrder(files, note)) {
    const t = Number(p.ns) / 1e9, x = dissect(p.data, p.at.link & 0xffff), place = { t, ns: String(p.ns), file: p.file, packet: p.number };
    if (clockAt !== null && clockAt - t > NETWORK.back) { note.back ??= { times: 0, most: 0, first: place }; note.back.times++; note.back.most = Math.max(note.back.most, clockAt - t); }
    clockAt = t;
    if (!start || t < start.t) start = place;
    if (!end || t >= end.t) end = place;
    count++; tick(alive, t);
    if (t - oldest > NETWORK.wait && Math.abs(t - checked) > 0.1) { checked = t; oldest = Infinity; for (const l of waiting) { for (const w of l.ways) w.expire(t); settle(l); } for (const l of waiting) held(l); }
    if (x.closed) { closed.set(x.closed, (closed.get(x.closed) ?? 0) + 1); dark.add(Math.floor(t)); }
    if (x.plain) plain.set(x.plain, (plain.get(x.plain) ?? 0) + 1);
    if (!x.arp && !x.src) continue;
    if (x.arp) { if (x.src !== '0.0.0.0') { const m = get(macs, x.src, () => new Map()); if (!m.has(x.mac)) m.set(x.mac, place); } continue; }
    if (x.piece) { miss('pieces', t); continue; }
    const host = get(hosts, x.src, () => ({ first: place, seconds: [] }));
    host.last = place; tick(host.seconds, t);
    if (!x.tcp && !x.udp) continue;
    if (x.udp && x.sp === 123) { const off = ntpDifference(x.data, p.ns); if (off !== null) get(timers, x.src, () => ({ first: place, all: [] })).all.push(off); }
    const syn = x.tcp && (x.flags & 0x12) === 2, reply = x.tcp && (x.flags & 0x12) === 0x12;
    const known = port => port === MODBUS || port === S7_PORT || port in REMOTE || port in CONTROL;
    const forward = `${x.src} ${x.sp} ${x.dst} ${x.dp}`, back = `${x.dst} ${x.dp} ${x.src} ${x.sp}`;
    let link = links.get(forward), toServer = true;
    if (!link && (link = links.get(back))) toServer = false;
    if (!link) {
      toServer = syn || !reply && (READ.has(x.dp) !== READ.has(x.sp) ? READ.has(x.dp) : known(x.dp) || !known(x.sp) && x.dp <= x.sp);
      const [client, server, port] = toServer ? [x.src, x.dst, x.dp] : [x.dst, x.src, x.sp];
      links.set(toServer ? forward : back, link = { client, server, port, udp: Boolean(x.udp), first: place, tried: false, used: false, messages: 0, open: new Map(), pending: [], ways: [], half: {}, vlans: new Set() });
    }
    link.last = place;
    if (link.port in CONTROL && (x.udp || x.size)) hidden.add(Math.floor(t));
    if (syn) link.tried = true;
    if (x.udp || x.size) link.used = true;
    if (!READ.has(link.port) || !x.tcp) {
      const like = looksLikeModbus(x.data) ? 'Modbus' : !x.udp && looksLikeS7(x.data) ? 'S7' : null;
      if (like) { const e = get(elsewhere, `${link.client} ${link.server} ${link.port} ${link.udp} ${like}`, () => ({ like, client: link.client, server: link.server, port: link.port, udp: link.udp, messages: 0, first: place })); e.messages++; e.last = place; dark.add(Math.floor(t)); }
      continue;
    }
    if (x.flags & 4 && (link.messages || link.pending.length) && !link.cut) { link.cut = true; cuts.push({ client: link.client, server: link.server, by: x.src, ...place }); }
    if (x.flags & 2) link.cut = false;
    const way = get(streams, forward, () => { const w = stream((b, at, loose = false) => link.pending.push({ request: toServer, b, place: at, loose }), (...x) => { link.half = {}; miss(...x); }, link.port === S7_PORT ? frame : modbusFrame); link.ways.push(w); return w; });
    if (x.vlan) link.vlans.add(x.vlan);
    if (x.flags & 2) way.open(x.seq, t);
    if (!(x.flags & 2) || x.size) way.add({ seq: (x.seq + (x.flags & 2 ? 1 : 0)) >>> 0, size: x.size, data: x.data, place, t });
    settle(link);
    if (link.pending.length) { waiting.add(link); held(link); }
  }
  for (const s of streams.values()) s.close();
  for (const l of links.values()) { settle(l, true); if (l.half.in || l.half.out) miss('half', l.halfAt); }
  if (note.back) for (const list of [alive, ...[...hosts.values()].map(h => h.seconds), ...[...devices.values()].flatMap(d => [d.answers, d.asked])]) list.sort((a, b) => a - b);
  // Two connections of one computer can come up to a few seconds out of order when one of them waited.
  for (const g of groups.values()) if (g.times.some((t, i) => i && t < g.times[i - 1])) { const order = g.times.map((_, i) => i).sort((a, b) => g.times[a] - g.times[b] || a - b); for (const k of ['times', 'which', 'nth', 'held', 'state', 'places']) g[k] = order.map(i => g[k][i]); }
  if (!count) throw Error('No packet with a time was found in these files.');

  const clock = at === null ? null : Number(at) / 1e9;
  if (clock !== null && (clock < start.t || clock > end.t)) throw Error('The chosen time is outside the recording.');
  const from = clock === null ? start.t : clock - Math.min(NETWORK.before, (clock - start.t) / 2), to = clock === null ? end.t : Math.min(end.t, clock + NETWORK.after), history = from - start.t;
  const judged = clock !== null && history >= NETWORK.known, inside = t => t >= from && t <= to, all = [...groups.values()];

  // Who gave commands, and since when.
  const given = new Map();
  for (const g of all) get(given, g.client, () => []).push(g);
  const senders = [...given].map(([client, own]) => {
    const first = own.map(g => g.places.reduce((a, b) => (b.t < a.t ? b : a))).sort((a, b) => a.t - b.t)[0];
    const times = own.flatMap(g => g.times);
    return { address: client, seen: hosts.get(client).first, first, devices: [...new Set(own.map(g => g.server))], commands: times.length, before: clock === null ? null : times.filter(t => t >= from && t <= clock).length,
      fresh: judged ? first.t >= from : null, arrived: judged ? hosts.get(client).first.t >= from : null };
  }).sort((a, b) => Number(b.fresh) - Number(a.fresh) || b.commands - a.commands);

  const firsts = new Map(senders.map(s => [s.address, s.first.t]));

  // What was given up to a moment, for every single register and output, and for whole messages where no value can be read. `ok` holds the values that were not refused.
  const whole = g => `${g.server} ${g.unit} ${g.code} ${g.part ?? ''} ${g.address}`, family = g => `${g.server} ${g.unit} ${g.code}`;
  const maker = g => g.table === 'device' && g.code !== 8, cellOf = (g, k) => (g.s7 ? `${g.server} s7 ${nameOf(g.s7, k)}` : `${g.server} ${g.unit} ${g.mask ? 'bits' : g.table} ${g.file ?? ''} ${g.address + k}`), valued = (g, r) => r.value !== null && !g.mask;
  const past = when => {
    const cells = new Map(), kinds = new Map(), sets = new Map();
    for (const g of all) {
      const seen = new Uint8Array(g.runs.length), own = [];
      g.times.forEach((t, i) => { if (when(t)) seen[g.which[i]] |= g.state[i] === 2 ? 2 : 1; });
      if (!seen.some(Boolean)) continue;
      get(kinds, family(g), () => new Set()).add(g.part);
      const put = (e, v, how) => { e.by.add(g.client); if (how & 1) { e.ok.add(v); if (v < e.low) e.low = v; if (v > e.high) e.high = v; } else e.no.add(v); }, make = () => ({ ok: new Set(), no: new Set(), low: Infinity, high: -Infinity, by: new Set() });
      g.runs.forEach((r, n) => {
        if (!seen[n]) return;
        if (valued(g, r) && g.count > 1 && seen[n] & 1) get(sets, cellOf(g, 0), () => new Set()).add(r.text);
        if (valued(g, r)) r.value.forEach((v, k) => put(own[k] ??= get(cells, cellOf(g, k), make), v, seen[n])); else put(get(cells, whole(g), make), r.text, seen[n]);
      });
    }
    return { cells, kinds, sets };
  };
  // Compare one command with that. Returns [sign, element] for what is new, whether a part was only compared roughly, and whether known values came in a new combination.
  const compare = (g, r, accepted, { cells, kinds, sets }) => {
    const signs = [], mixed = g.count > 1 && valued(g, r) && !sets.get(cellOf(g, 0))?.has(r.text);
    let rough = false;
    const look = (e, v, k, strict, loose) => {
      if (!e.by.has(g.client)) signs.push(['place', k]);
      if (e.ok.has(v)) { if (mixed && e.ok.size > NETWORK.few) rough = true; return; }     // known alone, but not in this combination
      if (e.no.has(v)) { if (accepted) signs.push(['accepted', k]); return; }
      if (strict || !loose && e.ok.size <= NETWORK.few) { signs.push(['value', k]); return; }
      rough = true;
      const wide = Math.max(1, e.high - e.low);
      if (!loose && !(v >= e.low - wide && v <= e.high + wide)) signs.push(['range', k]);
    };
    if (valued(g, r)) r.value.forEach((v, k) => { const e = cells.get(cellOf(g, k)); if (e) look(e, v, k, g.table === 'coil' || g.table === 'bit', false); else signs.push(['target', k]); });
    else {
      const e = cells.get(whole(g)), before = kinds.get(family(g));
      if (e) look(e, r.text, 0, false, maker(g) || e.ok.size > NETWORK.few);
      else if (maker(g) && typeof g.code === 'number' && g.code !== 90 && before?.size > NETWORK.few) rough = true;      // the first byte always changes, so it does not name a kind
      else signs.push(['kind', 0]);
    }
    return { signs, rough, mixed };
  };
  const sure = judged ? past(t => t < from) : null, later = judged ? past(t => t <= clock) : null, commands = [], COUNTS = s => s !== 'range';
  for (const g of all) {
    const around = g.times.map((t, i) => i).filter(i => inside(g.times[i]));
    if (!around.length) continue;
    // Before and after the event are two rows. The second one is compared with everything before the event.
    for (const [rows, base, since] of clock === null ? [[around, null, from]] : [[around.filter(i => g.times[i] <= clock), sure, from], [around.filter(i => g.times[i] > clock), later, clock]]) {
      if (!rows.length) continue;
      const runs = [...new Set(rows.map(i => g.which[i]))].map(i => g.runs[i]), old = g.times.filter(t => t < since).length, signs = new Set(), marks = [];
      let rough = false, mixed = false;
      if (judged) {
        const by = new Map();
        for (const i of rows) get(by, g.runs[g.which[i]], () => []).push(i);
        const first = firsts.get(g.client);
        if (base === sure ? first >= from : first > clock) signs.add('sender');
        for (const r of runs) {
          const own = by.get(r), done = own.find(i => g.state[i] === 1), found = compare(g, r, done !== undefined, base);
          rough ||= found.rough; mixed ||= found.mixed;
          const real = found.signs.filter(([s]) => !(s === 'place' && signs.has('sender')));
          r.marks = new Set([...r.marks ?? [], ...found.signs.map(x => x[1])]);
          for (const [sign, k] of real) { signs.add(sign); if (sign !== 'place' || !real.some(x => x[1] === k && x[0] !== 'place')) marks.push({ sign, address: g.s7 ? nameOf(g.s7, k) : g.address === null ? null : g.address + k, value: r.value?.[k] ?? null, was: r.was?.[k] ?? null, ...g.places[sign === 'accepted' ? done : own[0]], ...(sign !== 'accepted' && g.state[own[0]] === 2 && done !== undefined && { accepted: g.places[done] }) }); }
        }
        if (old && rows.length >= NETWORK.many && rows.length / (base === sure ? clock - from : to - clock) > NETWORK.faster * old / (since - start.t)) signs.add('rate');
      }
      const kinds = runs.filter((r, i) => r.text !== runs[i - 1]?.text), kept = new Set([kinds.length - 1, ...kinds.flatMap((r, i) => (r.marks?.size ? [i] : [])).slice(0, 24), ...kinds.keys()].slice(0, 50)), states = [0, 0, 0, 0];
      for (const i of rows) states[g.state[i]]++;
      const numbers = g.count === 1 && !g.mask ? runs.filter(r => r.value).map(r => r.value[0]) : [], edge = f => (numbers.length ? numbers.reduce((a, b) => f(a, b)) : null);
      commands.push({ client: g.client, server: g.server, unit: g.unit, code: g.code, table: g.table, ...(g.file !== undefined && { file: g.file }), ...(g.s7 && { name: g.name, s7: g.s7 }), address: g.address, count: g.count, mask: g.mask, ...(g.part !== undefined && { part: g.part }), signs: ORDER.filter(s => signs.has(s)), rough, mixed,
        marks: [...marks.filter(m => COUNTS(m.sign)), ...marks.filter(m => !COUNTS(m.sign))].slice(0, 20), marked: marks.length, times: rows.length, start: g.times[rows[0]], stop: g.times[rows.at(-1)], first: g.places[rows[0]], low: edge(Math.min), high: edge(Math.max),
        runs: kinds.filter((r, i) => kept.has(i)).map(({ text, marks, ...r }) => (r.first.t < g.times[rows[0]] ? { ...r, was: null } : r)), kinds: kinds.length, done: states[1], refused: states[2], unclear: states[3], sent: rows.length });
    }
  }
  commands.sort((a, b) => a.start - b.start);

  // How often every register, output or kind of message changed. One with more than a few values, or many changes around the event, always changes.
  const changing = new Map(), slot = () => ({ values: new Set(), changes: 0 }), moved = (g, n, k) => (g.runs[n].was?.[k] ?? g.runs[n - 1]?.value?.[k] ?? null) !== g.runs[n].value[k];
  const slots = g => (g.slots ??= Array.from({ length: g.table === 'device' || g.mask ? 1 : Math.min(g.count ?? 1, 2000) }, (_, k) => get(changing, g.table === 'device' || g.mask ? whole(g) : cellOf(g, k), slot)));
  for (const g of all) for (const [n, r] of g.runs.entries()) {
    const near = inside(r.first.t), own = valued(g, r) ? r.value : [r.text];
    own.forEach((v, k) => { const x = slots(g)[k] ?? slots(g)[0]; if (x.values.size <= NETWORK.few) x.values.add(v); if (near && (!valued(g, r) || moved(g, n, k))) x.changes++; });
  }
  // The equal command before each one, without those that were refused.
  for (const g of all) { let last = -1; g.prev = g.times.map((_, i) => { const p = last >= 0 && g.which[last] === g.which[i] ? last : -1; if (g.state[i] !== 2) last = i; return p; }); }
  const steady = x => x.values.size > NETWORK.few || x.changes > NETWORK.busy;
  // One command as `switch`, `setting` for a place that always changes, or `repeat`. `keys` are the elements to show.
  const describe = (g, i) => {
    const n = g.which[i], r = g.runs[n], old = g.prev[i], gap = old < 0 ? Infinity : g.times[i] - g.times[old], elements = valued(g, r) ? r.value.map((_, k) => k) : [0];
    const marks = [...r.marks ?? []].filter(k => !steady(slots(g)[k]) || !g.runs[n - 1]?.marks?.has(k)), fresh = old >= 0 ? elements : elements.filter(k => !valued(g, r) || moved(g, n, k)), calm = fresh.filter(k => !steady(slots(g)[k] ?? slots(g)[0]));
    const kind = marks.length && old < 0 ? 'switch' : g.held[i] || gap <= (g.nth[i] >= 3 ? NETWORK.cycle : NETWORK.again) ? 'repeat' : calm.length ? 'switch' : 'setting', keys = marks.length ? marks : calm.length ? calm : fresh.length ? fresh : elements;
    return { client: g.client, server: g.server, unit: g.unit, code: g.code, table: g.table, ...(g.file !== undefined && { file: g.file }), ...(g.s7 && { name: g.name, s7: g.s7 }), address: g.address, count: g.count, mask: g.mask, ...(g.part !== undefined && { part: g.part }), ...g.places[i], kind, keys, was: old < 0 ? r.was : null, value: r.value, ...(r.bytes !== undefined && { bytes: r.bytes }), again: old >= 0, state: ['none', 'done', 'refused', 'unclear'][g.state[i]] };
  };
  const between = (a, b, wanted) => {
    const found = [];
    for (const g of all) for (let i = 0; i < g.times.length; i++) if (g.times[i] >= a && g.times[i] <= b) { const x = describe(g, i); if (!wanted || x.kind === wanted) found.push(x); }
    return found.sort((x, y) => x.t - y.t);
  };
  // Every switch that was changed around the event. Repeats, values that always change and pulses are left out, unless they are new here.
  const switches = between(from, to, 'switch');
  const places = [...new Map(all.filter(g => g.address !== null && g.table !== 'device' && g.table !== 'file').flatMap(g => Array.from({ length: Math.min(g.count ?? 1, 64) }, (_, k) => g.s7 ? [`${g.server} s7 ${nameOf(g.s7, k)}`, { server: g.server, unit: 0, table: g.table, address: nameOf(g.s7, k) }] : [`${g.server} ${g.unit} ${g.table} ${g.address + k}`, { server: g.server, unit: g.unit, table: g.table, address: g.address + k }]))).values()]
    .sort((a, b) => (a.server < b.server ? -1 : a.server > b.server ? 1 : a.unit !== b.unit ? a.unit - b.unit : a.table < b.table ? -1 : a.table > b.table ? 1 : typeof a.address === 'number' ? a.address - b.address : a.address.localeCompare(b.address, 'en', { numeric: true })));
  const clocks = [...timers].map(([address, x]) => { const s = [...x.all].sort((a, b) => a - b); return { address, count: s.length, offset: s[s.length >> 1], low: s[0], high: s.at(-1), first: x.first }; }).sort((a, b) => b.count - a.count);
  const sent = new Map(senders.map(s => [s.address, given.get(s.address).flatMap(g => g.times).sort((a, b) => a - b)]));
  const present = new Set([...hosts.keys(), ...macs.keys(), ...[...links.values()].flatMap(l => [l.client, l.server])]);
  const listed = ship && { sha256: ship.sha256, computers: [...ship.computers].map(([address, x]) => ({ address, ...x })), devices: [...ship.devices].map(([address, x]) => ({ address, ...x })), places: [...ship.places].map(([key, name]) => ({ key, name })), works: ship.works,
    senders: compareShip(ship, sent, from, to), unseen: [...new Set([...ship.computers.keys(), ...ship.devices.keys()])].filter(a => !present.has(a)) };

  // Devices that stopped, together or alone. A pause of the whole capture is listed once.
  const pauses = silencesOf(alive, end.t), paused = s => pauses.some(p => Math.abs(p.from - s.from) <= NETWORK.together), single = [];
  for (const [address, d] of devices) for (const s of silencesOf(d.answers, end.t)) if (!paused(s)) single.push({ address, ...s, asked: d.asked.filter(t => t > s.from && t < (s.to ?? Infinity)).length });
  for (const [address, h] of hosts) if (!devices.has(address) && h.seconds.length >= NETWORK.steady) {
    const steps = h.seconds.slice(1).map((t, i) => t - h.seconds[i]).sort((a, b) => a - b);
    if (steps[Math.floor(steps.length * 0.9)] <= 2) for (const s of silencesOf(h.seconds, end.t)) if (!paused(s)) single.push({ address, ...s, asked: null });
  }
  single.sort((a, b) => a.from - b.from);
  const silences = [];
  for (const s of single) { const g = silences.at(-1); if (g && s.from - g.from <= NETWORK.together) g.devices.push(s); else silences.push({ from: s.from, devices: [s] }); }

  // Remote access and searches for devices or ports.
  const list = [...links.values()], brief = l => ({ client: l.client, server: l.server, port: l.port, name: REMOTE[l.port], first: l.first, last: l.last });
  const remote = [...list.filter(l => l.port in REMOTE && l.used).reduce((m, l) => { const k = `${l.client} ${l.server} ${l.port}`, x = m.get(k); if (!x) m.set(k, { ...brief(l), times: 1 }); else { x.times++; if (l.last.t > x.last.t) x.last = l.last; } return m; }, new Map()).values()].sort((a, b) => a.first.t - b.first.t);
  const scans = [];
  const tried = new Map();                                        // by client, the first try of every port of every device
  for (const l of list) if (l.tried) { const own = get(tried, l.client, () => new Map()), k = `${l.server} ${l.port}`; if (!own.has(k)) own.set(k, l); }
  for (const [client, own] of tried) {
    const tries = [...own.values()].sort((a, b) => a.first.t - b.first.t);
    let run = null;
    for (let i = 0; i + NETWORK.scan <= tries.length; i++) if (tries[i + NETWORK.scan - 1].first.t - tries[i].first.t <= NETWORK.minute) { run ??= [i]; run[1] = i + NETWORK.scan; }
    if (run) scans.push({ client, first: tries[run[0]].first, last: tries[run[1] - 1].first, targets: run[1] - run[0], devices: new Set(tries.slice(...run).map(l => l.server)).size });
  }
  const counted = map => [...map].map(([what, count]) => ({ what, count })).sort((a, b) => b.count - a.count);
  const doubles = [...macs].filter(([, m]) => m.size > 1).map(([address, m]) => ({ address, macs: [...m].map(([mac, first]) => ({ mac, first })) }));
  const others = {}; for (const l of list) if (l.used && l.port in CONTROL) others[CONTROL[l.port]] = (others[CONTROL[l.port]] ?? 0) + 1;
  for (const l of list) if (l.used && l.port === S7_PORT && !l.udp && (l.foreign || !l.messages)) { const name = l.foreign ?? 'S7'; others[name] = (others[name] ?? 0) + 1; }

  // Computers that spoke to a control device for the first time, floods of new addresses, and connections that were cut.
  const contacts = [...devices].flatMap(([server, d]) => [...d.clients].map(([client, c]) => ({ client, server, ...c, fresh: judged ? c.first.t >= from && c.first.t <= to : null }))).sort((a, b) => a.first.t - b.first.t);
  const born = [...hosts.values()].map(h => h.first).filter(p => p.t > start.t + NETWORK.minute).sort((a, b) => a.t - b.t), floods = [];
  for (let i = 0; i + NETWORK.flood <= born.length; i++) if (born[i + NETWORK.flood - 1].t - born[i].t <= NETWORK.minute) {
    const g = floods.at(-1), stop = i + NETWORK.flood;
    if (g && i < g.stop) g.stop = stop; else floods.push({ i, stop });
  }
  floods.splice(0, Infinity, ...floods.map(({ i, stop }) => ({ first: born[i], last: born[stop - 1], count: stop - i })));
  const near = (first, last = first) => last.t >= from && first.t <= to;
  const odd = clock !== null && (contacts.some(c => c.fresh) || floods.some(f => near(f.first, f.last)) || scans.some(s => near(s.first, s.last)) || doubles.some(x => near(x.macs[1].first)));

  // What passed between two times, for the time line. `gap` says why something may be missing there.
  const looked = (a, b) => {
    let blind = false;
    for (let s = Math.floor(a); s <= b && !blind; s++) blind = dark.has(s) || hidden.has(s);
    return { commands: between(a, b), gap: a < start.t || b > end.t || pauses.some(p => p.from < b && (p.to ?? Infinity) > a) ? 'capture' : blind ? 'unread' : spans.some(s => s[0] < b && s[1] > a) ? 'lost' : null };
  };
  const last = clock === null ? null : commands.filter(c => c.start <= clock);
  const reading = !messages ? 'no-control' : clock === null ? 'no-moment' : last.some(c => c.signs.some(s => s !== 'range')) ? 'new' : odd ? 'odd' : !last.length ? 'none' : !judged ? 'too-short' : 'usual';
  return { format: 'SECURITE-NETWORK/1', software: VERSION, rules: NETWORK, files: files.map(f => ({ name: f.name, bytes: f.bytes, sha256: f.hash.digest('hex'), packets: f.packets, unread: f.unread, dropped: [...f.drops.values()].reduce((a, b) => a + b, 0) })),
    start, end, packets: count, messages, moment: clock === null ? null : { at: String(at), t: clock, from, to, history, unread: [...dark].filter(s => s >= Math.floor(from) && s <= to).length, hidden: [...hidden].filter(s => s >= Math.floor(from) && s <= to).length, missed: spans.filter(s => s[0] < to && s[1] > from).length }, reading,
    ship: listed, clocks, senders, commands, switches, places, devices: [...devices].map(([address, d]) => ({ address, units: [...d.units].sort((a, b) => a - b) })), pauses, silences, remote, scans, contacts, floods, cuts, doubles, others, notes: note,
    unopened: counted(closed), plain: counted(plain), elsewhere: [...elsewhere.values()], shared: list.filter(l => l.vlans.size > 1 && l.messages).map(l => ({ client: l.client, server: l.server, networks: [...l.vlans] })), looked };
}

await command(import.meta.url, { out: true, json: false, list: false, at: true, ship: true, log: true, clock: true }, (paths, { out, json, list, at, ship, log, clock }) => {
  if (!paths.length || [out, json, list].filter(Boolean).length !== 1) throw Error('Usage: node tools/network.mjs --out=REPORT.html [--at=2026-03-14T22:16:00Z] [--ship=LIST.txt] [--log=PREPARED.log]... CAPTURE...');
  if (clock && !log) throw Error('--clock belongs to --log.');
  const target = json || list ? null : outside(out), shift = clock ? readClock(clock) : null, data = inspectNetwork(paths, { at: at ? readMoment(at) : null, ship: ship ? readShip(readFileSync(ship, 'utf8')) : null });
  const done = () => {
    if (json || list) return process.stdout.write(list ? shipTemplate(data) : JSON.stringify(data, null, 1) + '\n');
    writeFileSync(target, renderNetwork(data), { flag: 'wx' });
    console.log('Written: ' + target);
  };
  if (!log) return done();
  // `--log` may be given for each part of a divided log. Parts in one folder of the import tools come from one recording.
  const logs = [...new Set(process.argv.slice(2).filter(a => a.startsWith('--log=')).map(a => a.slice(6)))], source = path => (existsSync(join(dirname(path), 'import.json')) ? resolve(dirname(path)) : resolve(path));
  Promise.all(logs.map(async path => {
    const name = basename(path), nav = await inspect([{ name, bytes: readFileSync(path) }]);
    if (!nav.series.length && !nav.changes.quantities.length) throw Error(`${name} holds no message that can be read. Prepare the log first, see docs/IMPORT.md.`);
    return { nav, name, given: shift, source: source(path) };
  })).then(all => { data.timeline = combineAll(data, all); done(); }).catch(error => { console.error(error.message); process.exitCode = 1; });
});
