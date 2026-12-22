// Prepare PCAPNG captures for a session comparison. See docs/IMPORT.md.
// Usage: node tools/pcapng.mjs OUTPUT [--types=GGA,RMC,HDT,THS] [--join] FILE...
import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { DEFAULT_TYPES, add, blockLength, blockName, command, outputFolder, typePattern, writeReport } from './shared.mjs';

const SECTION = 0x0a0d0d0a, INTERFACE = 1, OLD_PACKET = 2, SIMPLE = 3, PACKET = 6;
const MAX_BLOCK = 64 * 1024 * 1024, BILLION = 1000000000n, MINUTE = 60n * BILLION;

// Yield [block bytes, offset, byte order]. The last item holds only the number of unread bytes.
function* chunks(path, hash) {
  const fd = openSync(path, 'r'), size = statSync(path).size;
  try {
    let buffer = Buffer.alloc(0), offset = 0, position = 0, little = true;
    const need = n => {                                           // make n bytes available at the front
      if (buffer.length >= n) return true;
      const more = Buffer.alloc(Math.min(Math.max(n - buffer.length, 1 << 22), Math.max(size - position, 0)));
      let got = 0;
      for (let k; got < more.length && (k = readSync(fd, more, got, more.length - got, position + got)) > 0;) got += k;
      hash?.update(more.subarray(0, got));
      position += got;
      buffer = Buffer.concat([buffer, more.subarray(0, got)]);
      return buffer.length >= n;
    };
    for (;;) {
      if (!need(12)) return yield [null, offset, little, buffer.length];
      const type = buffer.readUInt32BE(0);
      if (type === SECTION) {
        const order = buffer.readUInt32BE(8);
        if (order !== 0x1a2b3c4d && order !== 0x4d3c2b1a) throw Error(`${basename(path)}: unknown byte order at byte ${offset}.`);
        little = order === 0x4d3c2b1a;
      } else if (!offset) {
        const classic = [0xa1b2c3d4, 0xd4c3b2a1, 0xa1b23c4d, 0x4d3cb2a1].includes(type);
        throw Error(basename(path) + (classic ? ' is a classic PCAP. The core reads it directly.' : ' is not a PCAPNG file.'));
      }
      const length = little ? buffer.readUInt32LE(4) : buffer.readUInt32BE(4);
      if (length < 12 || length % 4 || length > MAX_BLOCK) throw Error(`${basename(path)}: invalid block length at byte ${offset}.`);
      if (!need(length)) return yield [null, offset, little, buffer.length];
      const block = buffer.subarray(0, length);
      if ((little ? block.readUInt32LE(length - 4) : block.readUInt32BE(length - 4)) !== length)
        throw Error(`${basename(path)}: the two lengths of the block at byte ${offset} differ.`);
      yield [block, offset, little];
      buffer = buffer.subarray(length);
      offset += length;
    }
  } finally { closeSync(fd); }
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
  let faces = [], number = 0;
  for (const [b, offset, little, unread] of chunks(path, hash)) {
    if (!b) { note?.tail(unread); break; }
    const u32 = i => little ? b.readUInt32LE(i) : b.readUInt32BE(i), u16 = i => little ? b.readUInt16LE(i) : b.readUInt16BE(i);
    const type = b.readUInt32BE(0) === SECTION ? SECTION : u32(0);
    if (type === SECTION) {
      if (b.length < 28 || u16(12) !== 1) throw Error(basename(path) + ': unsupported PCAPNG version.');
      faces = [];
    } else if (type === INTERFACE) {
      if (b.length < 20) throw Error(basename(path) + ': incomplete interface block.');
      faces.push(interfaceOf(b, little, faces.length));
    } else if (type === PACKET || type === OLD_PACKET || type === SIMPLE) {
      const simple = type === SIMPLE, start = simple ? 12 : 28, at = faces[simple ? 0 : type === PACKET ? u32(8) : u16(8)];
      number++;
      if (!at || b.length < start + 4) throw Error(`${basename(path)}: packet ${number} has no valid interface or header.`);
      const wire = u32(simple ? 8 : 24), kept = simple ? Math.min(wire, at.snaplen || wire, b.length - 16) : u32(20);
      if (start + kept > b.length - 4) throw Error(`${basename(path)}: packet ${number} is longer than its block.`);
      const packet = { number, byte: offset + start, at, wire, data: b.subarray(start, start + kept), ns: null, exact: true };
      if (!simple) {
        const units = (BigInt(u32(12)) << 32n) + BigInt(u32(16)), scaled = units * BILLION;
        packet.ns = scaled / at.units + at.shift * BILLION;
        packet.exact = scaled % at.units === 0n;
      }
      yield packet;
    } else note?.other(type);
  }
}

// Yield the packets with a requested sentence in recorded order. `note` receives everything else.
function* read(files, wanted, note) {
  const last = new Map();
  for (const file of files) {
    const hash = createHash('sha256');
    for (const p of packets(file.path, hash, note.blocks(file))) {
      note.packet(file, p);
      const text = p.data.toString('latin1'), sentences = text.match(wanted)?.length ?? 0;
      if (!sentences) { note.plain(file); continue; }
      const track = `${p.at.link} ${p.at.name || p.at.index}`;
      if (p.ns === null) { note.aside(file, p, 'No time recorded'); continue; }
      if (p.ns < 0n || p.ns >= BILLION << 32n) { note.aside(file, p, 'Time outside 1970 to 2106'); continue; }
      if (p.data.length > p.wire) { note.aside(file, p, 'Longer than on the wire'); continue; }
      if (p.ns < last.get(track)) { note.aside(file, p, 'Time runs backwards', Number(last.get(track) - p.ns) / 1e9); continue; }
      last.set(track, p.ns);
      yield { ...p, file, track, sentences, lines: text.split('\n').length, minute: Number(p.ns / MINUTE), data: Buffer.from(p.data) };
    }
    note.done(file, hash.digest('hex'));
  }
}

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

export function importCaptures({ output, files, types = DEFAULT_TYPES, join: joined = false }) {
  const wanted = typePattern(types, 'g'), warnings = [];
  output = outputFolder(output);
  if (!files.length) throw Error('Name at least one PCAPNG file.');
  const firstTime = path => {
    for (const p of packets(path)) if (p.ns !== null) return p.ns;
    return -1n;
  };
  files = files.map(path => ({ path, name: basename(path), start: firstTime(path) }))
    .sort((a, b) => a.start < b.start ? -1 : a.start > b.start ? 1 : 0)
    .map((f, i) => ({ ...f, id: i + 1, packets: 0, kept: 0, plain: 0, rounded: 0, unread: 0, blocks: new Map(), aside: new Map(), step: 0 }));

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
    aside(file, p, reason, step = 0) {
      add(file.aside, reason);
      file.step = Math.max(file.step, step);
      asides.push([file.id, p.number, p.byte, p.data.length, reason].join('\t'));
    },
    done(file, digest) { file.sha256 = digest; }
  };
  for (const p of read(files, wanted, count)) {
    const track = tracks.get(p.track), place = joined ? 0 : track.id;
    p.file.kept++;
    if (!p.exact) p.file.rounded++;
    track.kept++;
    track.first ??= p.ns;
    track.last = p.ns;
    if (!slots.has(place)) slots.set(place, new Map());
    const minutes = slots.get(place), slot = minutes.get(p.minute) ?? { sentences: 0, lines: 0, bytes: 24 };
    slot.sentences += p.sentences;
    slot.lines += p.lines;
    slot.bytes += 16 + p.data.length;
    minutes.set(p.minute, slot);
  }
  if (!slots.size) throw Error('No packet with a sentence of the requested types: ' + types.join(', '));
  const used = [...tracks.values()].filter(t => t.kept), links = new Set(used.map(t => t.link));
  if (joined && links.size > 1) throw Error('The interfaces use different link types. Import them without --join.');
  const lengths = new Map([...slots].map(([place, minutes]) => [place, blockLength(minutes)]));

  // Second pass: write. A file that changed in between stops the run.
  const none = () => {}, check = { blocks: () => null, packet: none, plain: none, aside: none, done(file, digest) {
    if (digest !== file.sha256) throw Error(file.name + ' changed while it was read. Discard this output.');
  } };
  mkdirSync(output, { recursive: true });
  const parts = [], open = new Map();
  const flush = part => {
    const { place, key, link, rows } = part, length = lengths.get(place);
    // Interfaces are joined by time. Packets of one interface keep their order.
    const list = joined ? rows.map((p, i) => [p, i]).sort(([a, i], [b, j]) => a.ns < b.ns ? -1 : a.ns > b.ns ? 1 : i - j).map(([p]) => p) : rows;
    const name = (place ? `if${place}-` : '') + blockName(key, length);
    const bytes = Buffer.concat([classicHeader(link), ...list.flatMap(record)]);
    writeFileSync(join(output, name + '.pcap'), bytes, { flag: 'wx' });
    writeFileSync(join(output, name + '.index.tsv'), 'source\tpacket\tbyte\tinterface\n'
      + list.map(p => `${p.file.id}\t${p.number}\t${p.byte}\t${tracks.get(p.track).id}\n`).join(''), { flag: 'wx' });
    parts.push({ name: name + '.pcap', packets: list.length, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
  };
  for (const p of read(files, wanted, check)) {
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
    if (f.unread) warnings.push(`${f.name} ends inside a block. The last ${f.unread} bytes were not read.`);
    if (f.rounded) warnings.push(`${f.name} has ${f.rounded} times finer than one nanosecond. They were rounded down.`);
  }
  for (const t of used) if (t.link !== 1) warnings.push(`Interface ${t.id} has link type ${t.link}. The core reads Ethernet only.`);
  if (joined && used.length > 1) warnings.push('Interfaces were joined. A packet recorded on two of them appears twice in one series.');
  if (!joined && used.length > 1) warnings.push(`${used.length} interfaces hold sentences and were written separately. Use --join to compare them in one session.`);
  const time = ns => ns === null ? null : new Date(Number(ns / 1000000n)).toISOString().slice(0, 19) + '.' + String(ns % BILLION).padStart(9, '0') + 'Z';
  const report = {
    format: 'SECURITE-IMPORT-PCAPNG/1', types, joined, warnings,
    sources: files.map(f => ({
      id: f.id, name: f.name, bytes: statSync(f.path).size, sha256: f.sha256, packets: f.packets, kept: f.kept, withoutSentence: f.plain,
      setAside: Object.fromEntries(f.aside), unreadBytes: f.unread, otherBlocks: Object.fromEntries(f.blocks)
    })),
    interfaces: [...tracks.values()].map(t => ({ ...t, first: time(t.first), last: time(t.last) })),
    parts
  };
  writeReport(output, 'source\tpacket\tbyte\tlength\treason', asides, report);
  return report;
}

command(import.meta.url, { types: true, join: false }, ([output, ...files], options) => {
  if (!output || !files.length) throw Error('Usage: node tools/pcapng.mjs OUTPUT [--types=GGA,RMC,HDT,THS] [--join] FILE...');
  const r = importCaptures({ output, files, ...options });
  for (const t of r.interfaces) console.log(`Interface ${t.id}${t.name ? ' ' + JSON.stringify(t.name) : ''}: ${t.packets} packets, ${t.kept} kept${t.first ? `, ${t.first} to ${t.last}` : ''}`);
  console.log(r.parts.length + ' captures written');
  for (const w of r.warnings) console.log('Check: ' + w);
});
