// Read control commands (Modbus TCP), connections and silent devices from a network capture. See docs/NETWORK.md.
// Usage: node tools/network.mjs --out=REPORT.html [--at=2026-03-14T22:16:00Z] [--ship=LIST.txt] CAPTURE...   (--json prints the data)
// Add --log=PREPARED.log to put the changes of rudder, engine and alarms on the same time line. --list prints a list of the ship to fill in.
import { createHash } from 'node:crypto';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { packets } from './capture.mjs';
import { readMoment } from './events.mjs';
import { renderNetwork } from './network-page.mjs';
import { inspect } from './report.mjs';
import { command, outside } from './shared.mjs';
import { compareShip, readShip, shipTemplate } from './ship.mjs';
import { combine, readClock } from './timeline.mjs';

export const NETWORK = {
  before: 600, after: 300,       // seconds around the event. A short recording is divided in two halves before the event
  known: 300,                    // seconds of recording before these that are needed to call something new
  silence: 10, intervals: 5,     // a device is silent after 10 s, or after five of the interval that 90% of its messages keep
  together: 5,                   // devices that stop within 5 s are listed together
  steady: 60,                    // active seconds after which the silence of a device without commands is judged
  faster: 5, many: 10,           // a command counts as more frequent at five times its earlier rate and at least ten times
  few: 3,                        // a place with up to three earlier values is a switch, any other value is new. A value that always changes is only marked when it leaves its earlier range by the full width
  scan: 10, minute: 60,          // ten different ports or devices tried within a minute
  busy: 10,                      // a switch that changes more often than this around the event is a pulse and not listed one by one
  flood: 50                      // fifty new addresses within a minute, not counting the first minute of the recording
};
const WRITES = new Set([5, 6, 15, 16, 21, 22, 23]), ASKS = new Set([1, 2, 3, 4, 7, 11, 12, 17, 20, 24, 43]);
const REMOTE = { 20: 'FTP', 21: 'FTP', 22: 'SSH', 23: 'Telnet', 69: 'TFTP', 135: 'Windows RPC', 139: 'Windows shares', 445: 'Windows shares', 3389: 'Remote Desktop', 5800: 'VNC', 5900: 'VNC', 5938: 'TeamViewer', 5985: 'Windows remote management', 5986: 'Windows remote management' };
const CONTROL = { 102: 'S7', 2222: 'EtherNet/IP', 2404: 'IEC 60870-5-104', 4840: 'OPC UA', 9600: 'FINS', 20000: 'DNP3', 34962: 'PROFINET', 34963: 'PROFINET', 34964: 'PROFINET', 44818: 'EtherNet/IP', 47808: 'BACnet' };
const MODBUS = 502, get = (map, key, make) => { let v = map.get(key); if (v === undefined) map.set(key, v = make()); return v; };

// The Internet part of one packet, or null.
function dissect(b, link) {
  let i, type;
  if (link === 1) { type = b.length >= 14 ? b.readUInt16BE(12) : 0; i = 14; }
  else if (link === 113) { type = b.length >= 16 ? b.readUInt16BE(14) : 0; i = 16; }
  else if (link === 276) { type = b.length >= 20 ? b.readUInt16BE(0) : 0; i = 20; }
  else if (link === 101 || link === 12 || link === 228 || link === 229) { type = b[0] >> 4 === 6 ? 0x86dd : 0x800; i = 0; }
  else return null;
  while ((type === 0x8100 || type === 0x88a8) && b.length >= i + 4) { type = b.readUInt16BE(i + 2); i += 4; }
  if (type === 0x806 && b.length >= i + 28 && b.readUInt16BE(i + 2) === 0x800)
    return { arp: true, mac: Array.from(b.subarray(i + 8, i + 14), x => x.toString(16).padStart(2, '0')).join(':'), src: Array.from(b.subarray(i + 14, i + 18)).join('.') };
  let protocol, src, dst, end, next;
  if (type === 0x800) {
    if (b.length < i + 20 || b[i] >> 4 !== 4) return null;
    const head = (b[i] & 15) * 4, total = b.readUInt16BE(i + 2);
    if (head < 20 || b.length < i + head) return null;
    protocol = b[i + 9]; src = Array.from(b.subarray(i + 12, i + 16)).join('.'); dst = Array.from(b.subarray(i + 16, i + 20)).join('.');
    if (b.readUInt16BE(i + 6) & 0x3fff) return { src, dst, piece: true };
    next = i + head; end = total ? i + total : b.length;             // 0 when the network card divides the packet later
  } else if (type === 0x86dd) {
    if (b.length < i + 40) return null;
    const name = at => { const p = []; for (let k = 0; k < 16; k += 2) p.push(b.readUInt16BE(at + k).toString(16)); return p.join(':'); };
    protocol = b[i + 6]; src = name(i + 8); dst = name(i + 24); next = i + 40; end = next + b.readUInt16BE(i + 4);
  } else return null;
  const x = { src, dst };
  if (protocol === 17 && b.length >= next + 8) return { ...x, udp: true, sp: b.readUInt16BE(next), dp: b.readUInt16BE(next + 2), data: b.subarray(next + 8, Math.min(end, b.length)) };
  if (protocol !== 6 || b.length < next + 20) return x;
  const start = next + (b[next + 12] >> 4) * 4;
  return { ...x, tcp: true, sp: b.readUInt16BE(next), dp: b.readUInt16BE(next + 2), seq: b.readUInt32BE(next + 4), flags: b[next + 13],
    size: Math.max(0, end - start), data: b.subarray(Math.min(start, b.length), Math.min(end, b.length)) };
}

// Put the bytes of one direction in order. `emit(bytes, place)` receives whole Modbus messages.
function stream(emit, note) {
  let next = null, held = [], bytes = null;
  const accept = (data, place, size) => {
    next = (next + size) >>> 0;
    let b = bytes?.length ? Buffer.concat([bytes, data]) : data;
    if (data.length < size) { note.cut++; b = b.subarray(b.length); }                  // the capture kept only the start of the packet
    while (b.length >= 8) {
      const length = b.readUInt16BE(4);
      if (b.readUInt16BE(2) !== 0 || length < 2 || length > 254) { note.unread++; b = b.subarray(b.length); break; }
      if (b.length < 6 + length) break;
      emit(b.subarray(0, 6 + length), place);
      b = b.subarray(6 + length);
    }
    bytes = Buffer.from(b);
  };
  const offer = x => {                                                                  // true when the segment is used up
    const ahead = (x.seq - next) | 0;
    if (ahead > 0) return false;
    if (-ahead < x.size) accept(x.data.subarray(Math.min(-ahead, x.data.length)), x.place, x.size + ahead);
    return true;
  };
  const release = () => { for (let again = true; again;) { again = false; held = held.filter(x => (offer(x) ? ((again = true), false) : true)); } };
  const skip = () => {                                                                  // a segment is missing in the capture
    held.sort((a, b) => (a.seq - b.seq) | 0);
    note.lost++; bytes = null; next = held[0].seq; release();
  };
  return {
    open(seq) { while (held.length) skip(); next = (seq + 1) >>> 0; bytes = null; },
    add(x) {
      if (!x.size) return;
      next ??= x.seq;
      if (offer(x)) { if (held.length) release(); return; }
      held.push({ ...x, data: Buffer.from(x.data) });
      while (held.length > 64 || held.length && x.t - held[0].t > 3) skip();
    },
    close() { while (held.length) skip(); }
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
  if (code === 21) return { table: 'file', address: u16(5), count: null, value: null };
  if (code === 8) return { table: 'device', address: u16(1), count: null, value: null };    // sub-function 1 restarts, 4 silences the device
  if (code <= 4) return { table: code < 3 ? 'coil' : 'register', address: u16(1), count: u16(3), value: null };
  return { table: 'device', address: null, count: null, value: null };
}
const isCommand = (code, r) => WRITES.has(code) || code === 8 && [1, 4].includes(r.address) || code > 0 && code < 128 && code !== 8 && !ASKS.has(code);

// All packets of one session in the order of time.
function* inOrder(files, note) {
  const queue = files.map((f, file) => ({ f, rows: packets(f.path, f.hash, { tail: n => { f.unread += n; }, other: () => {} }), file }));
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
  const files = paths.map(path => ({ path, name: basename(path), bytes: statSync(path).size, hash: createHash('sha256'), packets: 0, unread: 0 }));
  const note = { untimed: 0, pieces: 0, cut: 0, lost: 0, unread: 0, odd: 0 };
  const hosts = new Map(), links = new Map(), streams = new Map(), groups = new Map(), values = new Map(), devices = new Map(), macs = new Map(), alive = [], cuts = [], timers = new Map();
  let start = null, end = null, count = 0, messages = 0;
  const tick = (list, t) => { if (!list.length || t - list.at(-1) >= 1) list.push(t); };

  function modbus(link, request, b, place) {
    const code = b[7], unit = b[6], id = b.readUInt16BE(0), pdu = b.subarray(7), device = get(devices, link.server, () => ({ answers: [], asked: [], units: new Set(), clients: new Map() }));
    messages++; link.messages++;
    if (request) get(device.clients, link.client, () => ({ first: place, messages: 0 })).messages++;
    const memory = get(values, `${link.server} ${unit}`, () => ({ coil: new Map(), register: new Map() }));
    if (request) {
      const r = readRequest(pdu), asked = { ...r, code };
      device.units.add(unit); tick(device.asked, place.t);
      if (isCommand(code, r)) {
        const g = get(groups, [link.client, link.server, unit, code, r.address, r.count].join(' '), () => ({ client: link.client, server: link.server, unit, code, table: r.table, address: r.address, count: r.count, mask: Boolean(r.mask), times: [], runs: [], which: [] }));
        const text = r.value ? r.value.join(' ') : '', last = g.runs.at(-1);
        if (!last || last.text !== text) {
          const old = r.value && !r.mask && memory[r.table] ? r.value.map((_, k) => memory[r.table].get(r.address + k) ?? null) : null;
          g.runs.push({ text, value: r.value, was: old?.some(v => v !== null) ? old : null, first: place, last: place, sent: 0, done: 0, refused: 0 });
        }
        const run = g.runs.at(-1);
        run.sent++; run.last = place; g.times.push(place.t); g.which.push(g.runs.length - 1);
        asked.run = run;
      }
      if (link.open.size > 256) link.open.delete(link.open.keys().next().value);
      link.open.set(`${id} ${unit}`, asked);
      return;
    }
    const asked = link.open.get(`${id} ${unit}`);
    tick(device.answers, place.t);
    if (!asked) return;
    link.open.delete(`${id} ${unit}`);
    if (code & 128) { if (asked.run) asked.run.refused++; return; }
    if (asked.code !== code) { note.odd++; return; }
    if (asked.run) asked.run.done++;
    const table = memory[asked.table];
    if (!table) return;
    if (asked.run && asked.value && !asked.mask) asked.value.forEach((v, k) => table.set(asked.address + k, v));
    else if (code === 3 && pdu.length === 2 + 2 * asked.count) for (let k = 0; k < asked.count; k++) table.set(asked.address + k, pdu.readUInt16BE(2 + 2 * k));
    else if (code === 1 && pdu.length === 2 + Math.ceil(asked.count / 8)) for (let k = 0; k < asked.count; k++) table.set(asked.address + k, pdu[2 + (k >> 3)] >> (k & 7) & 1);
  }

  for (const p of inOrder(files, note)) {
    const t = Number(p.ns) / 1e9, x = dissect(p.data, p.at.link), place = { t, ns: String(p.ns), file: p.file, packet: p.number };
    start ??= place; end = place; count++; tick(alive, t);
    if (!x) continue;
    if (x.arp) { if (x.src !== '0.0.0.0') { const m = get(macs, x.src, () => new Map()); if (!m.has(x.mac)) m.set(x.mac, place); } continue; }
    if (x.piece) { note.pieces++; continue; }
    const host = get(hosts, x.src, () => ({ first: place, seconds: [] }));
    host.last = place; tick(host.seconds, t);
    if (!x.tcp && !x.udp) continue;
    if (x.udp && x.sp === 123) { const off = ntpDifference(x.data, p.ns); if (off !== null) get(timers, x.src, () => ({ first: place, all: [] })).all.push(off); }
    const syn = x.tcp && (x.flags & 0x12) === 2, reply = x.tcp && (x.flags & 0x12) === 0x12;
    const known = port => port === MODBUS || port in REMOTE || port in CONTROL;
    const forward = `${x.src} ${x.sp} ${x.dst} ${x.dp}`, back = `${x.dst} ${x.dp} ${x.src} ${x.sp}`;
    let link = links.get(forward), toServer = true;
    if (!link && (link = links.get(back))) toServer = false;
    if (!link) {
      toServer = syn || !reply && (known(x.dp) || !known(x.sp) && x.dp <= x.sp);
      const [client, server, port] = toServer ? [x.src, x.dst, x.dp] : [x.dst, x.src, x.sp];
      links.set(toServer ? forward : back, link = { client, server, port, udp: Boolean(x.udp), first: place, tried: false, used: false, messages: 0, open: new Map() });
    }
    link.last = place;
    if (syn) link.tried = true;
    if (x.udp || x.size) link.used = true;
    if (link.port !== MODBUS || !x.tcp) continue;
    if (x.flags & 4 && link.messages && !link.cut) { link.cut = true; cuts.push({ client: link.client, server: link.server, by: x.src, ...place }); }
    if (x.flags & 2) link.cut = false;
    const way = get(streams, forward, () => stream((b, at) => modbus(link, toServer, b, at), note));
    if (x.flags & 2) way.open(x.seq);
    else way.add({ seq: x.seq, size: x.size, data: x.data, place, t });
  }
  for (const s of streams.values()) s.close();
  if (!count) throw Error('No packet with a time was found in these files.');

  const clock = at === null ? null : Number(at) / 1e9;
  if (clock !== null && (clock < start.t || clock > end.t)) throw Error('The chosen time is outside the recording.');
  const from = clock === null ? start.t : clock - Math.min(NETWORK.before, (clock - start.t) / 2), to = clock === null ? end.t : Math.min(end.t, clock + NETWORK.after), history = from - start.t;
  const judged = clock !== null && history >= NETWORK.known, inside = t => t >= from && t <= to, all = [...groups.values()];

  // Who gave commands, and since when.
  const senders = [...new Set(all.map(g => g.client))].map(client => {
    const own = all.filter(g => g.client === client), first = own.map(g => g.runs[0].first).sort((a, b) => a.t - b.t)[0];
    const times = own.flatMap(g => g.times);
    return { address: client, seen: hosts.get(client).first, first, devices: [...new Set(own.map(g => g.server))], commands: times.length, before: clock === null ? null : times.filter(t => t >= from && t <= clock).length,
      fresh: judged ? first.t >= from : null, arrived: judged ? hosts.get(client).first.t >= from : null };
  }).sort((a, b) => Number(b.fresh) - Number(a.fresh) || b.commands - a.commands);

  // The commands around the event, compared with the recording before.
  const target = g => [g.server, g.unit, g.table, g.address].join(' ');
  const earlier = new Map();
  if (judged) for (const g of all) g.which.forEach((r, i) => { if (g.times[i] < from) {
    const e = get(earlier, target(g), () => ({ texts: new Set(), low: [], high: [] })), { text, value } = g.runs[r];
    if (e.texts.has(text)) return;
    e.texts.add(text); value?.forEach((v, k) => { e.low[k] = Math.min(v, e.low[k] ?? v); e.high[k] = Math.max(v, e.high[k] ?? v); });
  } });
  const fresh = (e, { text, value }) => !e.texts.has(text) && (e.texts.size <= NETWORK.few || !value || value.some((v, k) => { const wide = Math.max(1, e.high[k] - e.low[k]); return !(v >= e.low[k] - wide && v <= e.high[k] + wide); }));
  const commands = [];
  for (const g of all) {
    const around = g.times.map((t, i) => [t, g.which[i]]).filter(([t]) => inside(t));
    if (!around.length) continue;
    const early = around.filter(([t]) => clock !== null && t <= clock), rows = early.length ? early : around;     // later ones do not change what came before
    const runs = [...new Set(rows.map(r => r[1]))].map(i => g.runs[i]), old = g.times.filter(t => t < from).length, seen = earlier.get(target(g));
    const signs = [];
    if (judged) {
      if (senders.find(s => s.address === g.client).fresh) signs.push('sender');
      if (!seen) signs.push('target'); else if (runs.some(r => fresh(seen, r))) signs.push(seen.texts.size <= NETWORK.few ? 'value' : 'range');
      if (old && rows.length >= NETWORK.many && rows.length / (rows === early ? clock - from : to - from) > NETWORK.faster * old / history) signs.push('rate');
    }
    const first = runs[0].first.t >= from ? runs[0].first : null;
    commands.push({ client: g.client, server: g.server, unit: g.unit, code: g.code, table: g.table, address: g.address, count: g.count, mask: g.mask, signs, times: rows.length, start: rows[0][0], stop: rows.at(-1)[0], first, low: g.count === 1 && !g.mask ? Math.min(...runs.filter(r => r.value).map(r => r.value[0])) : null, high: g.count === 1 && !g.mask ? Math.max(...runs.filter(r => r.value).map(r => r.value[0])) : null, runs: runs.slice(0, 50).map(({ text, ...r }) => r), kinds: runs.length,
      done: runs.reduce((n, r) => n + r.done, 0), refused: runs.reduce((n, r) => n + r.refused, 0), sent: runs.reduce((n, r) => n + r.sent, 0) });
  }
  commands.sort((a, b) => a.start - b.start);

  // Every switch that was changed around the event. Values that always change, pulses and values that were already set are left out, unless the command is new here.
  const switches = [];
  for (const g of all) {
    const marked = commands.some(c => c.signs.some(s => s !== 'range') && c.client === g.client && c.server === g.server && c.unit === g.unit && c.code === g.code && c.address === g.address && c.count === g.count);
    const near = g.runs.filter(r => inside(r.first.t) && (marked || !(r.was && r.value && r.was.join(' ') === r.text))), steady = new Set(g.runs.map(r => r.text)).size > NETWORK.few || near.length > NETWORK.busy;
    if (steady && !marked) continue;
    for (const r of steady ? near.slice(0, 1) : near) switches.push({ client: g.client, server: g.server, unit: g.unit, code: g.code, table: g.table, address: g.address, count: g.count, mask: g.mask, ...r.first, was: r.was, value: r.value, done: r.done, refused: r.refused, sent: r.sent });
  }
  switches.sort((a, b) => a.t - b.t);
  const places = [...new Map(all.filter(g => g.address !== null && g.table !== 'device' && g.table !== 'file').flatMap(g => Array.from({ length: Math.min(g.count ?? 1, 64) }, (_, k) => [`${g.server} ${g.table} ${g.address + k}`, { server: g.server, table: g.table, address: g.address + k }]))).values()]
    .sort((a, b) => (a.server < b.server ? -1 : a.server > b.server ? 1 : a.table < b.table ? -1 : a.table > b.table ? 1 : a.address - b.address));
  const clocks = [...timers].map(([address, x]) => { const s = [...x.all].sort((a, b) => a - b); return { address, count: s.length, offset: s[s.length >> 1], low: s[0], high: s.at(-1), first: x.first }; }).sort((a, b) => b.count - a.count);
  const sent = new Map(senders.map(s => [s.address, all.filter(g => g.client === s.address).flatMap(g => g.times).sort((a, b) => a - b)]));
  const listed = ship && { sha256: ship.sha256, computers: [...ship.computers].map(([address, x]) => ({ address, ...x })), devices: [...ship.devices].map(([address, x]) => ({ address, ...x })), places: [...ship.places].map(([key, name]) => ({ key, name })), works: ship.works,
    senders: compareShip(ship, sent, from, to) };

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
  const doubles = [...macs].filter(([, m]) => m.size > 1).map(([address, m]) => ({ address, macs: [...m].map(([mac, first]) => ({ mac, first })) }));
  const others = {}; for (const l of list) if (l.used && l.port in CONTROL) others[CONTROL[l.port]] = (others[CONTROL[l.port]] ?? 0) + 1;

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

  const last = clock === null ? null : commands.filter(c => c.start <= clock);
  const reading = !messages ? 'no-control' : clock === null ? 'no-moment' : last.some(c => c.signs.some(s => s !== 'range')) ? 'new' : odd ? 'odd' : !last.length ? 'none' : !judged ? 'too-short' : 'usual';
  return { format: 'SECURITE-NETWORK/1', rules: NETWORK, files: files.map(f => ({ name: f.name, bytes: f.bytes, sha256: f.hash.digest('hex'), packets: f.packets, unread: f.unread })),
    start, end, packets: count, messages, moment: clock === null ? null : { at: String(at), t: clock, from, to, history }, reading,
    ship: listed, clocks, senders, commands, switches, places, devices: [...devices].map(([address, d]) => ({ address, units: [...d.units].sort((a, b) => a - b) })), pauses, silences, remote, scans, contacts, floods, cuts, doubles, others, notes: note };
}

await command(import.meta.url, { out: true, json: false, list: false, at: true, ship: true, log: true, clock: true }, (paths, { out, json, list, at, ship, log, clock }) => {
  if (!paths.length || [out, json, list].filter(Boolean).length !== 1) throw Error('Usage: node tools/network.mjs --out=REPORT.html [--at=2026-03-14T22:16:00Z] [--ship=LIST.txt] [--log=PREPARED.log] CAPTURE...');
  if (clock && !log) throw Error('--clock belongs to --log.');
  const target = json || list ? null : outside(out), shift = clock ? readClock(clock) : null, data = inspectNetwork(paths, { at: at ? readMoment(at) : null, ship: ship ? readShip(readFileSync(ship, 'utf8')) : null });
  const done = () => {
    if (json || list) return process.stdout.write(list ? shipTemplate(data) : JSON.stringify(data, null, 1) + '\n');
    writeFileSync(target, renderNetwork(data), { flag: 'wx' });
    console.log('Written: ' + target);
  };
  if (!log) return done();
  inspect([{ name: basename(log), bytes: readFileSync(log) }]).then(other => { if (!other.series.length) throw Error(`${basename(log)} holds no message that can be read. Prepare the log first, see docs/IMPORT.md.`); data.timeline = combine(data, other, shift); done(); }).catch(error => { console.error(error.message); process.exitCode = 1; });
});
