// Check the capture import on synthetic captures. Writes to a temporary folder only.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { analyzeSession } from '../core/src/index.mjs';
import { importCaptures } from './capture.mjs';

const root = mkdtempSync(join(tmpdir(), 'securite-pcapng-'));
let count = 0;
const fresh = () => join(root, 'out' + ++count);
const put = (...blocks) => {
  const path = join(root, `in${++count}.pcapng`);
  writeFileSync(path, Buffer.concat(blocks));
  return path;
};
const attempt = (files, options = {}) => importCaptures({ output: fresh(), files, ...options });

// A small PCAPNG writer for either byte order.
function writer(little) {
  const n = (size, value) => {
    const b = Buffer.alloc(size);
    if (size === 8) little ? b.writeBigInt64LE(value) : b.writeBigInt64BE(value);
    else if (size === 4) little ? b.writeUInt32LE(value) : b.writeUInt32BE(value);
    else little ? b.writeUInt16LE(value) : b.writeUInt16BE(value);
    return b;
  };
  const pad = b => Buffer.concat([b, Buffer.alloc((4 - b.length % 4) % 4)]);
  const block = (type, ...parts) => {
    const body = pad(Buffer.concat(parts)), length = n(4, body.length + 12);
    return Buffer.concat([n(4, type), length, body, length]);
  };
  const option = (code, value) => Buffer.concat([n(2, code), n(2, value.length), pad(value)]);
  return {
    section: () => block(0x0a0d0d0a, n(4, 0x1a2b3c4d), n(2, 1), n(2, 0), Buffer.alloc(8, 255)),
    face: ({ name, resolution, offset, link = 1 } = {}) => block(1, n(2, link), n(2, 0), n(4, 0),
      ...(name ? [option(2, Buffer.from(name))] : []), ...(resolution === undefined ? [] : [option(9, Buffer.from([resolution]))]),
      ...(offset === undefined ? [] : [option(14, n(8, offset))]), option(0, Buffer.alloc(0))),
    packet: (at, units, data, wire = data.length) => block(6, n(4, at), n(4, Number(units >> 32n)), n(4, Number(units & 0xffffffffn)), n(4, data.length), n(4, wire), pad(data)),
    simple: data => block(3, n(4, data.length), pad(data)),
    other: type => block(type, Buffer.from('note'))
  };
}

try {
  // The synthetic packet capture of the core, read as a list of times and frames.
  const source = readFileSync(new URL('../core/tests/fixtures/case-003.pcap', import.meta.url));
  const little = source.readUInt8(0) !== 0xa1, u32 = i => little ? source.readUInt32LE(i) : source.readUInt32BE(i);
  const scale = [0x4d, 0xa1].includes(source[0]) && (u32(0) === 0xa1b23c4d) ? 1n : 1000n, frames = [];
  for (let at = 24; at < source.length; at += 16 + u32(at + 8))
    frames.push([BigInt(u32(at)) * 1000000000n + BigInt(u32(at + 4)) * scale, source.subarray(at + 16, at + 16 + u32(at + 8))]);
  const compare = async (files, left = 1, right = 4) => {
    const { report } = await analyzeSession({ files, selection: { left, right, windowMs: 500 } });
    return [report.comparison.matched, report.comparison.distance, report.comparison.deltaMs];
  };
  const open = (r, n) => r.parts.map(p => ({ name: p.name, bytes: readFileSync(join(root, 'out' + n, p.name)) }));
  const expected = await compare([{ name: 'case-003.pcap', bytes: source }]);
  assert.equal(expected[0], 51);

  // Both byte orders and several clock units give the comparison of the original capture.
  for (const order of [true, false]) for (const [resolution, units] of [
    [undefined, t => t / 1000n], [9, t => t], [8, t => t / 10n], [7, t => t / 100n]]) {
    const w = writer(order);
    const file = put(w.section(), w.face({ name: 'eth0', resolution }), w.other(5), ...frames.map(([t, d]) => w.packet(0, units(t), d)), w.other(0xbad));
    const r = attempt([file]);
    assert.deepEqual([r.warnings, r.sources[0].packets, r.sources[0].otherBlocks], [[], frames.length, { 5: 1, 2989: 1 }]);
    assert.deepEqual(await compare(open(r, count)), expected);
  }

  // Binary fractions, a time offset and a second section with its own byte order.
  const w = writer(true), v = writer(false), day = 1000n, half = frames.length >> 1;
  const mixed = put(w.section(), w.face({ resolution: 9, offset: day }), ...frames.slice(0, half).map(([t, d]) => w.packet(0, t - day * 1000000000n, d)),
    v.section(), v.face({ resolution: 9 }), ...frames.slice(half).map(([t, d]) => v.packet(0, t, d)));
  let r = attempt([mixed]);
  assert.deepEqual(await compare(open(r, count)), expected);
  r = attempt([put(w.section(), w.face({ resolution: 0x80 | 30 }), w.packet(0, (1700000000n << 30n) + 1n, frames.find(([, d]) => d.includes('$GP') || d.includes('$HE'))[1]))]);
  assert.match(r.warnings[0], /rounded down/);
  assert.equal(r.interfaces[0].first, '2023-11-14T22:13:20.000000000Z');

  // The index leads from each packet to the bytes of the original file.
  r = attempt([mixed]);
  const bytes = readFileSync(join(root, 'out' + count, r.parts[0].name)), raw = readFileSync(mixed);
  let at = 24;
  for (const row of readFileSync(join(root, 'out' + count, r.parts[0].name.replace('.pcap', '.index.tsv')), 'utf8').trim().split('\n').slice(1)) {
    const byte = +row.split('\t')[2], size = bytes.readUInt32LE(at + 8);
    assert.ok(bytes.subarray(at + 16, at + 16 + size).equals(raw.subarray(byte, byte + size)));
    at += 16 + size;
  }
  assert.equal(at, bytes.length);

  // Interfaces stay apart unless the analyst joins them.
  const two = put(w.section(), w.face({ name: 'port 1', resolution: 9 }), w.face({ name: 'port 2', resolution: 9 }),
    ...frames.map(([t, d], i) => w.packet(i % 2, t, d)));
  r = attempt([two]);
  assert.equal(r.parts.length, 2);
  assert.match(r.warnings[0], /written separately/);
  r = attempt([two], { join: true });
  assert.deepEqual(await compare(open(r, count)), expected);

  // Classic PCAP in both byte orders and both clock units.
  const classic = (little, nano, list, link = 1) => {
    const n = (size, value) => { const b = Buffer.alloc(size); little ? b.writeUIntLE(value, 0, size) : b.writeUIntBE(value, 0, size); return b; };
    return Buffer.concat([n(4, nano ? 0xa1b23c4d : 0xa1b2c3d4), n(2, 2), n(2, 4), n(4, 0), n(4, 0), n(4, 65535), n(4, link),
      ...list.flatMap(([t, d]) => [n(4, Number(t / 1000000000n)), n(4, Number(t % 1000000000n / (nano ? 1n : 1000n))), n(4, d.length), n(4, d.length), d])]);
  };
  for (const order of [true, false]) for (const nano of [true, false]) {
    r = attempt([put(classic(order, nano, frames))]);
    assert.deepEqual([r.warnings, r.sources[0].packets], [[], frames.length]);
    assert.deepEqual(await compare(open(r, count)), expected);
  }
  r = attempt([put(classic(true, true, frames).subarray(0, -10))]);
  assert.match(r.warnings.join(' '), /ends inside a block or packet/);
  assert.equal(r.sources[0].packets, frames.length - 1);
  const wrong = classic(true, true, frames);
  wrong.writeUInt32LE(1000000000, 28);
  assert.throws(() => attempt([put(wrong)]), /invalid header/);

  // The text form gives the comparison of the packets, and its index leads to the sentence.
  const lines = (r, n) => r.parts.flatMap(p => {
    const path = join(root, 'out' + n, p.name), index = readFileSync(path.replace('.log', '.index.tsv'), 'utf8').trim().split('\n').slice(1);
    return readFileSync(path, 'latin1').trim().split('\n').map((text, i) => [text, +index[i].split('\t')[2]]);
  });
  r = attempt([mixed], { text: true });
  const series = async files => (await analyzeSession({ files })).view.summary.series.map(x => [x.kind, x.header, x.count]).sort();
  assert.deepEqual(await series(open(r, count)), await series([{ name: 'case-003.pcap', bytes: source }]));
  for (const [text, byte] of lines(r, count)) {
    const sentence = text.slice(text.indexOf(': ') + 2);
    assert.equal(raw.toString('latin1', byte, byte + sentence.length), sentence);
  }

  // A device header hides a sentence from the core. The text form leaves the header out and keeps everything else.
  const udp = (payload, port = 10036) => {
    const b = Buffer.alloc(42);
    b.writeUInt16BE(0x0800, 12); b[14] = 0x45; b.writeUInt16BE(28 + payload.length, 16); b[23] = 17;
    b.set([10, 0, 0, 1, 10, 0, 0, 255], 26);
    b.writeUInt16BE(5000, 34); b.writeUInt16BE(port, 36); b.writeUInt16BE(8 + payload.length, 38);
    return Buffer.concat([b, Buffer.from(payload, 'latin1')]);
  };
  const T = 1700000000000000000n, heading = '$IIHDT,310.4,T*24', position = '$IIGGA,193518.0,1747.0630,S,17707.4750,E,2,,0.5,64.7712,M,54.0,M,,*57';
  const boat = put(classic(true, true, [
    [T, udp('\x01\x83\0\x01\0\0\0\0\0\x13' + '\xff'.repeat(10) + heading + '\r\n')],
    [T + 1n, udp('\x01~\0\x01\0\0\0\0' + position + '\r\n$IIVTG,205.6,T,193.1,M,0.02,N,0.04,K,A*39\r\n', 10021)],
    [T + 2n, udp('UdPbC\0\\s:II0001*48\\' + heading + '\r\n')],
    [T + 3n, udp(heading.replace('310', '\xff') + '\r\n')],
    [T + 4n, udp(heading + '\r\n' + heading.replace('310', '\xff') + '\r\n')],
    [T + 5n, Buffer.concat([udp(heading).subarray(0, 23), Buffer.from([6]), udp(heading).subarray(24)])]
  ]));
  r = attempt([boat]);
  assert.deepEqual([r.sources[0].kept, r.sources[0].behindHeader], [6, 2]);
  assert.match(r.warnings.join(' '), /2 sentences behind a device header.*Use --text/);
  r = attempt([boat], { text: true });
  assert.deepEqual([r.sources[0].kept, r.sources[0].behindHeader, r.sources[0].setAside], [4, 2,
    { 'No readable sentence in the UDP data': 1, 'Sentence with binary bytes left out': 1, 'Non-UDP': 1 }]);
  const label = 'udp_10.0.0.1_5000_10.0.0.255_10036: ', stamp = '2023-11-14T22:13:20.00000000';
  assert.deepEqual(lines(r, count).map(([text]) => text), [`${stamp}0Z ${label}${heading}`, `${stamp}1Z ${label.replace('10036', '10021')}${position}`,
    `${stamp}2Z ${label}\\s:II0001*48\\${heading}`, `${stamp}4Z ${label}${heading}`]);
  const { view } = await analyzeSession({ files: open(r, count) });
  assert.equal(view.summary.counts.eligible, 4);

  // Nothing is dropped without a record.
  const [t, d] = frames[0], base = [w.section(), w.face({ resolution: 9 })];
  r = attempt([put(...base, w.packet(0, t, d), w.packet(0, t - 2000000000n, d), w.simple(d), w.packet(0, t + 1n, Buffer.from('other')), w.packet(0, t + 2n, d).subarray(0, 40))]);
  assert.deepEqual([r.sources[0].kept, r.sources[0].withoutSentence, r.sources[0].setAside, r.sources[0].unreadBytes],
    [1, 1, { 'Time runs backwards': 1, 'No time recorded': 1 }, 40]);
  assert.match(r.warnings.join(' '), /by up to 2\.000000 s.*No time recorded.*ends inside a block/);
  assert.equal(readFileSync(join(root, 'out' + count, 'set-aside.tsv'), 'utf8').trim().split('\n').length, 3);

  const broken = w.packet(0, t, d);
  broken[broken.length - 4] ^= 4;
  assert.throws(() => attempt([put(...base, broken)]), /two lengths/);
  assert.throws(() => attempt([put(w.section(), w.packet(0, t, d))]), /no valid interface/);
  assert.throws(() => attempt([put(Buffer.from('not a capture'))]), /not a PCAP or PCAPNG/);
  assert.throws(() => attempt([mixed], { types: ['ZDA'] }), /No packet/);
  assert.throws(() => attempt([put(w.section(), w.face({ resolution: 9 }), w.face({ resolution: 9, link: 101 }), w.packet(0, t, d), w.packet(1, t, d))], { join: true }), /link types/);
  console.log('Capture import: both formats, byte orders, clock units, sections, interfaces, device headers, set-aside packets and refusals pass.');
} finally {
  rmSync(root, { recursive: true });
}
