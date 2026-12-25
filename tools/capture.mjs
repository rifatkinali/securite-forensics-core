// Prepare PCAPNG and classic PCAP captures for a session comparison. See docs/IMPORT.md.
// Usage: node tools/capture.mjs OUTPUT [--types=GGA,HDT,...] [--join] [--text] FILE...
import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { channelPcap } from '../core/src/capture/pcap.mjs';
import { DEFAULT_TYPES, add, blockLength, blockName, command, compared, outputFolder, printable, typePattern, writeReport } from './shared.mjs';

const SECTION = 0x0a0d0d0a, INTERFACE = 1, OLD_PACKET = 2, SIMPLE = 3, PACKET = 6, STATISTICS = 5;
const CLASSIC = new Map([[0xa1b2c3d4, [false, 1000n]], [0xd4c3b2a1, [true, 1000n]], [0xa1b23c4d, [false, 1n]], [0x4d3cb2a1, [true, 1n]]]);
const MAX_BLOCK = 64 * 1024 * 1024, BILLION = 1000000000n, MINUTE = 60n * BILLION;

// Read a file from front to back. `need` makes n bytes available, `take` returns them.
function reader(path, hash) {
  const fd = openSync(path, 'r'), size = statSync(path).size;
  let position = 0;
  const r = { buffer: Buffer.alloc(0), offset: 0, close: () => closeSync(fd),
    need(n) {
      if (r.buffer.length >= n) return true;
      const more = Buffer.alloc(Math.min(Math.max(n - r.buffer.length, 1 << 22), Math.max(size - position, 0)));
      let got = 0;
      for (let k; got < more.length && (k = readSync(fd, more, got, more.length - got, position + got)) > 0;) got += k;
      hash?.update(more.subarray(0, got));
      position += got;
      r.buffer = Buffer.concat([r.buffer, more.subarray(0, got)]);
      return r.buffer.length >= n;
    },
    take(n) {
      const bytes = r.buffer.subarray(0, n);
      r.buffer = r.buffer.subarray(n);
      r.offset += n;
      return bytes;
    } };
  return r;
}

// Yield [block bytes, offset, byte order]. The last item holds only the number of unread bytes.
function* chunks(r, name) {
  for (let little = true; ;) {
    if (!r.need(12)) return yield [null, r.offset, little, r.buffer.length];
    if (r.buffer.readUInt32BE(0) === SECTION) {
      const order = r.buffer.readUInt32BE(8);
      if (order !== 0x1a2b3c4d && order !== 0x4d3c2b1a) throw Error(`${name}: unknown byte order at byte ${r.offset}.`);
      little = order === 0x4d3c2b1a;
    }
    const length = little ? r.buffer.readUInt32LE(4) : r.buffer.readUInt32BE(4);
    if (length < 12 || length % 4 || length > MAX_BLOCK) throw Error(`${name}: invalid block length at byte ${r.offset}.`);
    if (!r.need(length)) return yield [null, r.offset, little, r.buffer.length];
    const offset = r.offset, block = r.take(length);
    if ((little ? block.readUInt32LE(length - 4) : block.readUInt32BE(length - 4)) !== length)
      throw Error(`${name}: the two lengths of the block at byte ${offset} differ.`);
    yield [block, offset, little];
  }
}

function interfaceOf(block, little, index) {
  const u16 = i => little ? block.readUInt16LE(i) : block.readUInt16BE(i);
  const made = { index, link: u16(8), snaplen: little ? block.readUInt32LE(12) : block.readUInt32BE(12), name: '', base: 10n, power: 6n, shift: 0n };
  for (let i = 16; i + 4 <= block.length - 4;) {
    const code = u16(i), size = u16(i + 2), value = block.subarray(i + 4, i + 4 + size);
    if (!code) break;
    if (i + 4 + size > block.length - 4) throw Error('Invalid interface option.');
    if (code === 2) made.name = value.toString('utf8').replace(/\0+$/, '');
    if (code === 9 && size === 1) { made.base = value[0] & 128 ? 2n : 10n; made.power = BigInt(value[0] & 127); }
    if (code === 14 && size === 8) made.shift = little ? value.readBigInt64LE() : value.readBigInt64BE();
    i += 4 + size + (4 - size % 4) % 4;
  }
  made.units = made.base ** made.power;                           // units per second
  return made;
}

// Yield every packet of one file: { number, byte, at (interface), ns, exact, wire, data }.
export function* packets(path, hash, note) {
  const r = reader(path, hash), name = basename(path);
  try {
    const magic = r.need(4) ? r.buffer.readUInt32BE(0) : 0;
    if (magic === SECTION) yield* blockPackets(r, name, note);
    else if (CLASSIC.has(magic)) yield* classicPackets(r, name, note, ...CLASSIC.get(magic));
    else throw Error(name + ' is not a PCAP or PCAPNG file.');
  } finally { r.close(); }
}

function* classicPackets(r, name, note, little, scale) {
  if (!r.need(24)) throw Error(name + ': incomplete PCAP header.');
  const head = r.take(24), u32 = (b, i) => little ? b.readUInt32LE(i) : b.readUInt32BE(i);
  if ((little ? head.readUInt16LE(4) : head.readUInt16BE(4)) !== 2 || (little ? head.readUInt16LE(6) : head.readUInt16BE(6)) !== 4)
    throw Error(name + ': requires classic PCAP 2.4.');
  const at = { index: 0, link: u32(head, 20), name: '' };
  for (let number = 1; r.need(16); number++) {
    const kept = u32(r.buffer, 8), part = BigInt(u32(r.buffer, 4)) * scale;
    if (kept > MAX_BLOCK || part >= BILLION) throw Error(`${name}: packet ${number} has an invalid header.`);
    if (!r.need(16 + kept)) break;
    const h = r.take(16), byte = r.offset;
    yield { number, byte, at, wire: u32(h, 12), data: r.take(kept), ns: BigInt(u32(h, 0)) * BILLION + part, exact: true };
  }
  if (r.buffer.length) note?.tail(r.buffer.length);
}

function* blockPackets(r, name, note) {
  let faces = [], number = 0;
  for (const [b, offset, little, unread] of chunks(r, name)) {
    if (!b) { note?.tail(unread); break; }
    const u32 = i => little ? b.readUInt32LE(i) : b.readUInt32BE(i), u16 = i => little ? b.readUInt16LE(i) : b.readUInt16BE(i);
    const type = b.readUInt32BE(0) === SECTION ? SECTION : u32(0);
    if (type === SECTION) {
      if (b.length < 28 || u16(12) !== 1) throw Error(name + ': unsupported PCAPNG version.');
      faces = [];
    } else if (type === INTERFACE) {
      if (b.length < 20) throw Error(name + ': incomplete interface block.');
      faces.push(interfaceOf(b, little, faces.length));
    } else if (type === PACKET || type === OLD_PACKET || type === SIMPLE) {
      const simple = type === SIMPLE, start = simple ? 12 : 28, at = faces[simple ? 0 : type === PACKET ? u32(8) : u16(8)];
      number++;
      if (!at || b.length < start + 4) throw Error(`${name}: packet ${number} has no valid interface or header.`);
      const wire = u32(simple ? 8 : 24), kept = simple ? Math.min(wire, at.snaplen || wire, b.length - 16) : u32(20);
      if (start + kept > b.length - 4) throw Error(`${name}: packet ${number} is longer than its block.`);
      const packet = { number, byte: offset + start, at, wire, data: b.subarray(start, start + kept), ns: null, exact: true };
      if (!simple) {
        const units = (BigInt(u32(12)) << 32n) + BigInt(u32(16)), scaled = units * BILLION;
        packet.ns = scaled / at.units + at.shift * BILLION;
        packet.exact = scaled % at.units === 0n;
      }
      yield packet;
    } else if (type === STATISTICS && note?.dropped) {
      let lost = 0;                                                // what the network card and the operating system counted as not recorded
      for (let i = 20; i + 4 <= b.length - 4;) {
        const code = u16(i), size = u16(i + 2);
        if (!code) break;
        if ((code === 5 || code === 7) && size === 8 && i + 12 <= b.length - 4) lost += Number(little ? b.readBigUInt64LE(i + 4) : b.readBigUInt64BE(i + 4));
        i += 4 + size + (4 - size % 4) % 4;
      }
      note.dropped(u32(8), lost);
    } else note?.other(type);
  }
}

// The sentences of one packet, found with the packet rules of the core. A device header before a sentence is left out.
function sentencesOf(p, wanted) {
  const found = { reason: '', label: '', lines: [], hidden: 0, binary: 0 }, bytes = Buffer.concat([classicHeader(p.at.link), ...record(p)]);
  channelPcap(bytes, row => {
    found.reason = row.reason;
    if (row.reason) return;
    found.label = 'udp_' + row.source.replace('VLAN ', 'v').replace(' / ', '_').replace(' → ', '_').replace(/[:/]/g, '_');
    let start = row.payloadStart;
    if (bytes.toString('latin1', start, start + 6) === 'UdPbC\0') start += 6;
    for (const line of bytes.toString('latin1', start, row.payloadEnd).split(/(\r\n|\r|\n)/)) {
      if (line.match(wanted)) {
        let from = line.length;
        while (from && (line[from - 1] === '\t' || line[from - 1] >= ' ' && line[from - 1] <= '~')) from--;
        const plain = line.slice(from), at = plain.search(/[$!\\]/), text = at < 0 ? '' : plain.slice(at);
        if (text.match(wanted)) {
          found.lines.push({ text, byte: p.byte + start - 40 + line.length - text.length });
          if (text !== line) found.hidden++;
        } else found.binary++;
      }
      start += line.length;
    }
  });
  return found;
}

// Yield the packets with a requested sentence in recorded order. `note` receives everything else.
function* read(files, wanted, text, note) {
  const last = new Map();
  for (const file of files) {
    const hash = createHash('sha256');
    for (const p of packets(file.path, hash, note.blocks(file))) {
      note.packet(file, p);
      const content = p.data.toString('latin1'), sentences = compared(content);
      if (content.search(wanted) < 0) { note.plain(file); continue; }
      const track = `${p.at.link} ${p.at.name || p.at.index}`;
      if (p.ns === null) { note.aside(file, p, 'No time recorded'); continue; }
      if (p.ns < 0n || p.ns >= BILLION << 32n) { note.aside(file, p, 'Time outside 1970 to 2106'); continue; }
      if (p.data.length > p.wire) { note.aside(file, p, 'Longer than on the wire'); continue; }
      if (p.ns < last.get(track)) { note.aside(file, p, 'Time runs backwards', Number(last.get(track) - p.ns) / 1e9); continue; }
      const found = sentencesOf(p, wanted), base = { ...p, file, track, hidden: found.hidden, minute: Number(p.ns / MINUTE) };
      if (text && (found.reason || !found.lines.length)) { note.aside(file, p, found.reason || 'No readable sentence in the UDP data'); continue; }
      if (!text && (found.reason || !found.lines.length && !found.binary)) note.unreadable(file, found.reason || 'No readable sentence in the UDP data');
      if (text && found.binary) note.aside(file, p, 'Sentence with binary bytes left out');
      last.set(track, p.ns);
      const rows = text ? found.lines.map(l => [l.byte, Buffer.from(`${time(p.ns)} ${found.label}: ${l.text}\n`)]) : [[p.byte, Buffer.concat(record(p))]];
      yield { ...base, rows, data: null, sentences: text ? found.lines.reduce((n, l) => n + compared(l.text), 0) : sentences, lines: text ? rows.length : content.split(/[\r\n]/).length };
    }
    note.done(file, hash.digest('hex'));
  }
}

const time = ns => new Date(Number(ns / 1000000n)).toISOString().slice(0, 19) + '.' + String(ns % BILLION).padStart(9, '0') + 'Z';

function classicHeader(link) {
  const h = Buffer.alloc(24);
  h.writeUInt32LE(0xa1b23c4d, 0);                                 // classic PCAP 2.4 with nanoseconds
  h.writeUInt16LE(2, 4);
  h.writeUInt16LE(4, 6);
  h.writeUInt32LE(MAX_BLOCK, 16);
  h.writeUInt32LE(link, 20);
  return h;
}
function record(p) {
  const h = Buffer.alloc(16);
  h.writeUInt32LE(Number(p.ns / BILLION), 0);
  h.writeUInt32LE(Number(p.ns % BILLION), 4);
  h.writeUInt32LE(p.data.length, 8);
  h.writeUInt32LE(p.wire, 12);
  return [h, p.data];
}

export function importCaptures({ output, files, types = DEFAULT_TYPES, join: joined = false, text = false }) {
  const wanted = typePattern(types, 'g'), warnings = [];
  output = outputFolder(output);
  if (!files.length) throw Error('Name at least one capture.');
  const firstTime = path => {
    for (const p of packets(path)) if (p.ns !== null) return p.ns;
    return -1n;
  };
  files = files.map(path => ({ path, name: basename(path), start: firstTime(path) }))
    .sort((a, b) => a.start < b.start ? -1 : a.start > b.start ? 1 : 0)
    .map((f, i) => ({ ...f, id: i + 1, packets: 0, kept: 0, plain: 0, hidden: 0, rounded: 0, unread: 0, blocks: new Map(), aside: new Map(), unreadable: new Map(), step: 0 }));

  // First pass: count. No output is written if a file cannot be read.
  const asides = [], tracks = new Map(), slots = new Map();
  const count = {
    blocks: file => ({ other: type => add(file.blocks, type), tail(n) { file.unread = n; } }),
    packet(file, p) {
      file.packets++;
      const key = `${p.at.link} ${p.at.name || p.at.index}`;
      if (!tracks.has(key)) tracks.set(key, { id: tracks.size + 1, name: p.at.name, index: p.at.index, link: p.at.link, packets: 0, kept: 0, first: null, last: null });
      tracks.get(key).packets++;
    },
    plain(file) { file.plain++; },
    unreadable(file, reason) { add(file.unreadable, reason); },
    aside(file, p, reason, step = 0) {
      add(file.aside, reason);
      file.step = Math.max(file.step, step);
      asides.push([file.id, p.number, p.byte, p.data.length, reason].join('\t'));
    },
    done(file, digest) { file.sha256 = digest; }
  };
  for (const p of read(files, wanted, text, count)) {
    const track = tracks.get(p.track), place = joined ? 0 : track.id;
    p.file.kept++;
    p.file.hidden += p.hidden;
    if (!p.exact) p.file.rounded++;
    track.kept++;
    track.first ??= p.ns;
    track.last = p.ns;
    if (!slots.has(place)) slots.set(place, new Map());
    const minutes = slots.get(place), slot = minutes.get(p.minute) ?? { sentences: 0, lines: 0, bytes: 24 };
    slot.sentences += p.sentences;
    slot.lines += p.lines;
    for (const [, bytes] of p.rows) slot.bytes += bytes.length;
    minutes.set(p.minute, slot);
  }
  if (!slots.size) throw Error('No packet with a sentence of the requested types: ' + types.join(', '));
  const used = [...tracks.values()].filter(t => t.kept), links = new Set(used.map(t => t.link));
  if (joined && links.size > 1) throw Error('The interfaces use different link types. Import them without --join.');
  const lengths = new Map([...slots].map(([place, minutes]) => [place, blockLength(minutes)]));

  // Second pass: write. A file that changed in between stops the run.
  const none = () => {}, check = { blocks: () => null, packet: none, plain: none, unreadable: none, aside: none, done(file, digest) {
    if (digest !== file.sha256) throw Error(file.name + ' changed while it was read. Discard this output.');
  } };
  mkdirSync(output, { recursive: true });
  const parts = [], open = new Map();
  const flush = part => {
    const { place, key, link, rows } = part, length = lengths.get(place);
    // Interfaces are joined by time. Packets of one interface keep their order.
    const list = joined ? rows.map((p, i) => [p, i]).sort(([a, i], [b, j]) => a.ns < b.ns ? -1 : a.ns > b.ns ? 1 : i - j).map(([p]) => p) : rows;
    const name = (place ? `if${place}-` : '') + blockName(key, length);
    const bytes = Buffer.concat([...(text ? [] : [classicHeader(link)]), ...list.flatMap(p => p.rows.map(([, b]) => b))]);
    const file = name + (text ? '.log' : '.pcap');
    writeFileSync(join(output, file), bytes, { flag: 'wx' });
    writeFileSync(join(output, name + '.index.tsv'), 'source\tpacket\tbyte\tinterface\n'
      + list.flatMap(p => p.rows.map(([byte]) => `${p.file.id}\t${p.number}\t${byte}\t${tracks.get(p.track).id}\n`)).join(''), { flag: 'wx' });
    parts.push({ name: file, packets: list.length, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
  };
  for (const p of read(files, wanted, text, check)) {
    const place = joined ? 0 : tracks.get(p.track).id, key = Math.floor(p.minute / lengths.get(place)), id = place + ' ' + key;
    if (!open.has(id)) {
      // Interfaces of one capture run side by side, so a part closes once its own interface moves on.
      if (!joined) for (const [other, part] of open) if (part.place === place) { flush(part); open.delete(other); }
      open.set(id, { place, key, link: p.at.link, rows: [] });
    }
    open.get(id).rows.push(p);
  }
  for (const part of open.values()) flush(part);

  for (const f of files) {
    for (const [reason, n] of f.aside) warnings.push(`${f.name} has ${n} packets set aside: ${reason}${f.step && reason === 'Time runs backwards' ? `, by up to ${f.step.toFixed(6)} s` : ''}.`);
    for (const [reason, n] of f.unreadable) warnings.push(`${f.name} has ${n} packets with such messages that the report cannot read: ${reason}. The messages in them are missing there.`);
    if (f.hidden) warnings.push(text ? `${f.name} has ${f.hidden} sentences behind a device header. The header was left out.`
      : `${f.name} has ${f.hidden} sentences behind a device header. The core does not read them from a capture. Use --text.`);
    if (f.unread) warnings.push(`${f.name} ends inside a block or packet. The last ${f.unread} bytes were not read.`);
    if (f.rounded) warnings.push(`${f.name} has ${f.rounded} times finer than one nanosecond. They were rounded down.`);
  }
  for (const t of used) if ((t.link & 0xffff) !== 1) warnings.push(`Interface ${t.id} has link type ${t.link}. The core reads Ethernet only.`);
  if (joined && used.length > 1) warnings.push('Interfaces were joined. A packet recorded on two of them appears twice in one series.');
  if (!joined && used.length > 1) warnings.push(`${used.length} interfaces hold sentences and were written separately. Use --join to compare them in one session.`);
  const report = {
    format: 'SECURITE-IMPORT-CAPTURE/1', types, joined, text, warnings,
    sources: files.map(f => ({
      id: f.id, name: f.name, bytes: statSync(f.path).size, sha256: f.sha256, packets: f.packets, kept: f.kept, withoutSentence: f.plain, behindHeader: f.hidden,
      setAside: Object.fromEntries(f.aside), unreadBytes: f.unread, otherBlocks: Object.fromEntries(f.blocks)
    })),
    interfaces: [...tracks.values()].map(t => ({ ...t, first: t.kept ? time(t.first) : null, last: t.kept ? time(t.last) : null })),
    parts
  };
  writeReport(output, 'source\tpacket\tbyte\tlength\treason', asides, report);
  return report;
}

command(import.meta.url, { types: true, join: false, text: false }, ([output, ...files], options) => {
  if (!output || !files.length) throw Error('Usage: node tools/capture.mjs OUTPUT [--types=GGA,HDT,...] [--join] [--text] FILE...');
  const r = importCaptures({ output, files, ...options });
  for (const t of r.interfaces) console.log(`Interface ${t.id}${t.name ? ' ' + JSON.stringify(t.name) : ''}: ${t.packets} packets, ${t.kept} kept${t.first ? `, ${t.first} to ${t.last}` : ''}`);
  console.log(`${r.parts.length} ${r.text ? 'logs' : 'captures'} written`);
  for (const w of r.warnings) console.log('Check: ' + printable(w));
});
