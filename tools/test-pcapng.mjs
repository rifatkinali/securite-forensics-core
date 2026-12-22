// Check the PCAPNG import on synthetic captures. Writes to a temporary folder only.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { analyzeSession } from '../core/src/index.mjs';
import { importCaptures } from './pcapng.mjs';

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
  assert.throws(() => attempt([put(source)]), /classic PCAP/);
  assert.throws(() => attempt([put(Buffer.from('not a capture'))]), /not a PCAPNG/);
  assert.throws(() => attempt([mixed], { types: ['ZDA'] }), /No packet/);
  assert.throws(() => attempt([put(w.section(), w.face({ resolution: 9 }), w.face({ resolution: 9, link: 101 }), w.packet(0, t, d), w.packet(1, t, d))], { join: true }), /link types/);
  console.log('PCAPNG import: byte orders, clock units, sections, interfaces, set-aside packets and refusals pass.');
} finally {
  rmSync(root, { recursive: true });
}
