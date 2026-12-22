// Check the reading of control commands on synthetic captures. Usage: node tools/test-network.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BEGIN, STOP, network, syntheticNetwork } from '../examples/control.mjs';
import { inspectNetwork, readRequest } from './network.mjs';
import { renderNetwork } from './network-page.mjs';

const folder = mkdtempSync(join(tmpdir(), 'securite-network-')), A = '10.0.0.1', B = '10.0.0.2', C = '10.0.0.9';
let number = 0;
const read = (bytes, at = null) => { const path = join(folder, `${++number}.pcap`); writeFileSync(path, bytes); const d = inspectNetwork([path], { at: at === null ? null : BigInt(at) * 1000000000n }); return { ...d, page: renderNetwork(d) }; };
const before = d => d.commands.filter(c => c.start <= d.moment.t), hex = s => Buffer.from(s.replace(/ /g, ''), 'hex');
const frame = (id, pdu) => Buffer.concat([Buffer.from([id >> 8, id & 255, 0, 0, 0, pdu.length + 1, 1]), pdu]);
try {
  // Requests of every kind.
  const r = s => { const x = readRequest(hex(s)); return [x.table, x.address, x.count, x.value]; };
  assert.deepEqual(r('05 0003 ff00'), ['coil', 3, 1, [1]]);
  assert.deepEqual(r('05 0003 0000'), ['coil', 3, 1, [0]]);
  assert.deepEqual(r('05 0003 1234'), ['coil', 3, 1, null]);
  assert.deepEqual(r('06 0102 00ff'), ['register', 258, 1, [255]]);
  assert.deepEqual(r('0f 0010 000a 02 0502'), ['coil', 16, 10, [1, 0, 1, 0, 0, 0, 0, 0, 0, 1]]);
  assert.deepEqual(r('10 0001 0002 04 000a 0102'), ['register', 1, 2, [10, 258]]);
  assert.deepEqual(r('10 0001 0003 04 000a 0102'), ['register', 1, 3, null]);
  assert.deepEqual(r('16 0004 00f2 0025'), ['register', 4, 1, [242, 37]]);
  assert.deepEqual(r('17 0003 0006 000e 0002 04 00ff 0001'), ['register', 14, 2, [255, 1]]);
  assert.deepEqual(r('06 01'), ['register', null, 1, null]);

  // The three stops of the example.
  const [stranger, console_, fault] = ['stranger', 'console', 'fault'].map(k => read(syntheticNetwork(k), STOP + 5));
  let c = before(stranger).find(x => x.address === 1);
  assert.deepEqual([c.client, c.server, c.runs[0].was, c.runs[0].value, c.done, c.refused, c.signs], ['10.10.0.77', '10.10.0.11', [1], [0], 1, 0, ['sender', 'target']]);
  assert.deepEqual([stranger.senders[0].address, stranger.senders[0].fresh, stranger.senders[0].arrived, stranger.scans[0].client, stranger.scans[0].targets], ['10.10.0.77', true, true, '10.10.0.77', 12]);
  assert.match(stranger.page, /commands were seen that had not been given earlier in the recording:<\/b> one kind, to 10\.10\.0\.11\. The last began 5 s before the event/);
  assert.match(stranger.page, /10\.10\.0\.77 had not appeared in the recording before/);
  assert.match(console_.page, /They came from a computer that had also given commands before\./);
  assert.deepEqual([console_.senders.length, console_.scans.length, before(console_).find(x => x.address === 1).signs], [1, 0, ['target']]);
  assert.deepEqual([fault.reading, fault.silences.length, fault.silences[0].devices.length, fault.silences[0].devices[0].to], ['usual', 1, 3, null]);
  assert.ok(Math.abs(fault.silences[0].from - STOP) < 2 && fault.silences[0].devices[0].asked > 500);
  assert.match(fault.page, /only commands were seen that had also been given earlier/);
  assert.match(fault.page, /3 devices stopped answering within 5 s of each other/);
  for (const d of [stranger, console_, fault]) { assert.match(d.page, /does not say whether the cause was an attack or a fault/); assert.doesNotMatch(d.page, /was attacked|hacked|cyber/i); }
  assert.equal(before(stranger).filter(x => x.address === 5).length, 3);
  assert.deepEqual(before(stranger).filter(x => x.address === 5).map(x => [x.low, x.high, x.times, x.signs.length]), Array(3).fill([60, 62, 20, 0]));

  // Too little recording before the event, no moment, no command, no control traffic, a moment outside.
  let d = read(syntheticNetwork('stranger'), BEGIN + 500);
  assert.deepEqual([d.reading, d.commands.some(x => x.signs.length), d.senders[0].fresh], ['too-short', false, null]);
  assert.doesNotMatch(read(syntheticNetwork('fault'), BEGIN + 10).page, /first command after/);
  assert.equal(read(syntheticNetwork('stranger')).reading, 'no-moment');
  assert.throws(() => read(syntheticNetwork('fault'), STOP + 5000), /outside the recording/);
  let n = network(), k = n.connect(BEGIN, A, B);
  for (let s = 1; s < 1500; s++) n.read(BEGIN + s, k, 0, [1]);
  d = read(n.bytes(), BEGIN + 1400);
  assert.deepEqual([d.reading, d.senders.length], ['none', 0]);
  assert.match(d.page, /No command was seen in the 10 min before .*?<\/b> That does not rule one out/);
  n = network(); k = n.connect(BEGIN, A, B, 102); n.send(BEGIN + 1, k, Buffer.from('x')); k = n.connect(BEGIN + 2, C, B, 3389); n.send(BEGIN + 3, k, Buffer.from('x'));
  d = read(n.bytes(), BEGIN + 2);
  assert.deepEqual([d.reading, d.others, d.remote.map(x => [x.client, x.name])], ['no-control', { S7: 1 }, [[C, 'Remote Desktop']]]);
  assert.match(d.page, /holds no control messages that this tool can read.*?S7/);

  // One message in two packets, two messages in one packet, a repeat, a wrong order, a gap and foreign bytes.
  const w = (id, address, value) => frame(id, Buffer.from([6, address >> 8, address & 255, value >> 8, value & 255]));
  const list = x => x.commands.flatMap(g => g.runs.flatMap(run => Array(run.sent).fill(`${g.address}=${run.value}`))).sort();
  const sent = build => { n = network(); k = n.connect(BEGIN, A, B); build(); return read(n.bytes()); };
  const raw = (t, seq, data) => n.add(BEGIN + t, A, B, k.sp, 502, 0x18, 1001 + seq, data);
  const one = w(1, 1, 11), two = w(2, 2, 22), three = w(3, 3, 33);
  assert.deepEqual(list(sent(() => { raw(1, 0, one.subarray(0, 5)); raw(2, 5, one.subarray(5)); })), ['1=11']);
  assert.deepEqual(list(sent(() => raw(1, 0, Buffer.concat([one, two, three.subarray(0, 4)])))), ['1=11', '2=22']);
  assert.deepEqual(list(sent(() => { raw(1, 0, one); raw(1.5, 0, one); raw(2, 0, Buffer.concat([one, two])); })), ['1=11', '2=22']);
  assert.deepEqual(list(sent(() => { raw(1, 0, one); raw(1.1, 12, two); raw(1.2, 0, one); raw(1.3, 24, three); })), ['1=11', '2=22', '3=33']);
  assert.equal(sent(() => { raw(1, 0, one); raw(1.1, 12, two); raw(1.2, 0, one); raw(1.3, 24, three); }).notes.lost, 0);
  n = network(); k = n.connect(BEGIN, A, B); k.out += 12; for (let s = 1; s < 20; s++) n.write(BEGIN + s, k, 1, 5);         // the first request is missing. The later ones still meet their answers
  assert.ok(read(n.bytes()).commands[0].done > 10);
  d = sent(() => { raw(1, 0, one); raw(1.1, 24, three); raw(1.2, 12, two); });
  assert.deepEqual([list(d), d.notes.lost], [['1=11', '2=22', '3=33'], 0]);
  d = sent(() => { raw(1, 0, one); raw(2, 24, three); raw(20, 36, w(4, 4, 44)); });
  assert.deepEqual([list(d), d.notes.lost], [['1=11', '3=33', '4=44'], 1]);
  assert.match(d.page, /one gap in connections.*Commands may be missing there/);
  d = sent(() => { raw(1, 0, Buffer.from('GET / HTTP/1.1\r\n')); raw(2, 16, one); });
  assert.deepEqual([list(d), d.notes.unread], [['1=11'], 1]);
  d = sent(() => raw(1, 0, one));                                                         // sequence numbers that start again at zero
  n = network(); n.add(BEGIN, A, B, 9, 502, 0x18, 0xfffffffa, one); n.add(BEGIN + 1, A, B, 9, 502, 0x18, 6, two);
  assert.deepEqual(list(read(n.bytes())), ['1=11', '2=22']);

  // A refused command, one without an answer, and a changed answer.
  n = network(); k = n.connect(BEGIN, A, B);
  n.modbus(BEGIN + 1, k, 1, hex('06 0001 0005'), hex('86 02')); n.modbus(BEGIN + 2, k, 1, hex('06 0002 0005'), null); n.modbus(BEGIN + 3, k, 1, hex('06 0003 0005'), hex('03 02 0000')); n.modbus(BEGIN + 4, k, 1, hex('5a 00 41'), hex('5a 00 fe'));
  n.modbus(BEGIN + 5, k, 1, hex('08 0001 0000'), hex('08 0001 0000')); n.modbus(BEGIN + 6, k, 1, hex('08 0000 1234'), hex('08 0000 1234')); n.modbus(BEGIN + 7, k, 1, hex('2b 0e 01 00'), hex('2b 0e 01'));
  d = read(n.bytes());
  assert.deepEqual(d.commands.map(x => [x.code, x.address, x.done, x.refused]), [[6, 1, 0, 1], [6, 2, 0, 0], [6, 3, 0, 0], [90, null, 1, 0], [8, 1, 1, 0]]);
  assert.equal(d.notes.odd, 1);

  // The usual computer sends a new value, or sends far more often. The number of earlier commands decides.
  const usual = extra => { n = network(); k = n.connect(BEGIN, A, B); for (let s = 1; s < 1800; s++) { n.read(BEGIN + s, k, 0, [1]); if (s % 60 === 0) n.write(BEGIN + s + 0.1, k, 7, 100); extra(s); } return before(read(n.bytes(), BEGIN + 1700))[0].signs; };
  assert.deepEqual(usual(() => {}), []);
  assert.deepEqual(usual(s => s === 1600 && n.write(BEGIN + s + 0.2, k, 7, 0)), ['value']);
  assert.deepEqual(usual(s => s === 1600 && n.write(BEGIN + s + 0.2, k, 7, 101)), ['value']);   // close to the only earlier value
  assert.deepEqual(usual(s => s > 1500 && n.write(BEGIN + s + 0.2, k, 7, 100)), ['rate']);
  assert.deepEqual(usual(s => s === 1750 && n.write(BEGIN + s + 0.2, k, 7, 0)), []);        // after the event

  // A value that always changes is new only when it leaves its range. A reading computer, a flood of addresses and a cut connection are shown without a new command.
  const wave = last => { n = network(); k = n.connect(BEGIN, A, B); for (let s = 1; s < 1800; s++) n.write(BEGIN + s, k, 7, s === 1600 ? last : 200 + Math.round(20 * Math.sin(s / 50)) + s % 3); return read(n.bytes(), BEGIN + 1700); };
  assert.deepEqual([wave(230).reading, wave(239).reading, wave(400).reading, wave(400).commands[0].signs, wave(0).commands[0].signs], ['usual', 'usual', 'usual', ['range'], ['range']]);
  assert.deepEqual(wave(230).commands[0].signs, []);
  assert.match(wave(400).page, /<li>One changing value left its earlier range\. The process itself can do that/);
  const quiet = extra => { n = network(); k = n.connect(BEGIN, A, B); for (let s = 1; s < 1800; s++) { n.read(BEGIN + s, k, 0, [1]); if (s % 60 === 0) n.write(BEGIN + s + 0.1, k, 7, 100); } extra(); return read(n.bytes(), BEGIN + 1700); };
  assert.equal(quiet(() => {}).reading, 'usual');
  d = quiet(() => { const z = n.connect(BEGIN + 1650, C, B); n.read(BEGIN + 1651, z, 0, [1]); });
  assert.deepEqual([d.reading, d.contacts.filter(x => x.fresh).map(x => [x.client, x.messages])], ['odd', [[C, 1]]]);
  assert.match(d.page, /No unusual command was seen in .*?other unusual things happened.*?10\.0\.0\.9 spoke to 10\.0\.0\.2 for the first time in the recording, from 04:27:31\. No command was seen between them/s);
  d = quiet(() => { const z = n.connect(BEGIN + 1750, C, B); n.write(BEGIN + 1751, z, 0, 1); });
  assert.equal(d.reading, 'odd');
  assert.match(d.page, /10\.0\.0\.9 gave its first command after 04:28:20, at 04:29:11/);
  assert.doesNotMatch(d.page, /No command was seen between them/);
  const [early, late] = d.page.split('First seen after 04:28:20</h2>').map(x => x.slice(0, x.indexOf('Who gave commands') + 1 || undefined));
  assert.ok(late.includes('10.0.0.9 →') && !early.slice(early.indexOf('Commands before')).includes('10.0.0.9 →'));
  d = quiet(() => { for (let i = 0; i < 12; i++) n.connect(BEGIN + 1650 + i, C, A, 100 + i, false); });
  assert.deepEqual([d.reading, d.scans.length], ['odd', 1]);
  assert.equal(quiet(() => { for (let i = 0; i < 12; i++) n.connect(BEGIN + 1550 + 8 * i, C, A, 100 + i, false); }).scans.length, 0);
  d = quiet(() => { const z = n.connect(BEGIN + 1650, A, C); n.read(BEGIN + 1651, z, 0, [1]); n.write(BEGIN + 1652, k, 7, 100); });     // the usual computer asks another device
  assert.match(d.page, /10\.0\.0\.1 spoke to 10\.0\.0\.9 for the first time/);
  d = quiet(() => { for (let i = 0; i < 60; i++) n.add(BEGIN + 1650 + i / 10, `11.0.0.${i + 1}`, `12.0.0.${i + 1}`, 9, 9, 0, 1); });
  assert.deepEqual([d.reading, d.floods.map(x => x.count)], ['odd', [60]]);
  assert.match(d.page, /60 new addresses appeared from 04:27:30 to 04:27:35/);
  assert.equal(quiet(() => { for (let i = 0; i < 49; i++) n.add(BEGIN + 1650 + i / 10, `11.0.0.${i + 1}`, `12.0.0.${i + 1}`, 9, 9, 0, 1); }).reading, 'usual');
  d = quiet(() => { for (let i = 0; i < 60; i++) n.add(BEGIN + i / 2, `11.0.0.${i + 1}`, `12.0.0.${i + 1}`, 9, 9, 0, 1); });       // the start of the recording
  assert.deepEqual([d.reading, d.floods.length], ['usual', 0]);
  d = quiet(() => { n.add(BEGIN + 1690, A, B, k.sp, 502, 4, k.out); n.add(BEGIN + 1690.1, A, B, k.sp, 502, 4, k.out); });
  assert.deepEqual([d.reading, d.cuts.map(x => [x.client, x.by])], ['usual', [[A, A]]]);
  assert.match(d.page, /<li>One connection to control devices was cut by a reset around the event, none before/);

  // The whole recording pauses. This is not the silence of a device.
  n = network(); k = n.connect(BEGIN, A, B);
  for (let s = 1; s < 900; s++) if (s < 300 || s > 400) n.read(BEGIN + s, k, 0, [1]);
  d = read(n.bytes());
  assert.deepEqual([d.pauses.length, d.silences.length], [1, 0]);
  // VLAN, two network cards with one address, bytes that the card had not kept, and several files in any order.
  const vlan = b => { const parts = [b.subarray(0, 24)]; for (let i = 24; i < b.length;) { const size = b.readUInt32LE(i + 8), h = Buffer.from(b.subarray(i, i + 16)); h.writeUInt32LE(size + 4, 8); h.writeUInt32LE(size + 4, 12); parts.push(h, b.subarray(i + 16, i + 28), hex('8100 0005'), b.subarray(i + 28, i + 16 + size)); i += 16 + size; } return Buffer.concat(parts); };
  assert.deepEqual(read(vlan(syntheticNetwork('stranger')), STOP + 5).commands.length, stranger.commands.length);
  const cut = b => { const parts = [b.subarray(0, 24)]; for (let i = 24; i < b.length;) { const size = b.readUInt32LE(i + 8), h = Buffer.from(b.subarray(i, i + 16)), kept = Math.min(size, 60); h.writeUInt32LE(kept, 8); parts.push(h, b.subarray(i + 16, i + 16 + kept)); i += 16 + size; } return Buffer.concat(parts); };
  d = read(cut(sent(() => raw(1, 0, one)) && n.bytes()));
  assert.deepEqual([list(d), d.notes.cut], [[], 1]);
  // Other link layers, IPv6 and address messages. `change` gets one Ethernet packet and returns the new one, or several.
  const relay = (b, link, change) => {
    const head = Buffer.from(b.subarray(0, 24)), parts = [head]; head.writeUInt32LE(link, 20);
    for (let i = 24; i < b.length;) { const size = b.readUInt32LE(i + 8), x = change(b.subarray(i + 16, i + 16 + size)), h = Buffer.from(b.subarray(i, i + 16)); h.writeUInt32LE(x.length, 8); h.writeUInt32LE(x.length, 12); parts.push(h, x); i += 16 + size; }
    return Buffer.concat(parts);
  };
  const two3 = () => { n = network(); k = n.connect(BEGIN, A, B); n.write(BEGIN + 1, k, 1, 11); return n.bytes(); }, seen = (link, change) => read(relay(two3(), link, change)).commands.map(x => [x.client, x.server, x.runs[0].value]);
  const v6 = x => { const a = i => Buffer.concat([hex('fd00 0000 0000 0000 0000 0000'), x.subarray(i, i + 4)]); return Buffer.concat([hex('6000 0000'), Buffer.from([(x.length - 34) >> 8, x.length - 34 & 255, 6, 64]), a(26), a(30), x.subarray(34)]); };
  assert.deepEqual(seen(113, x => Buffer.concat([Buffer.alloc(14), x.subarray(12)])), [[A, B, [11]]]);
  assert.deepEqual(seen(276, x => Buffer.concat([x.subarray(12, 14), Buffer.alloc(18), x.subarray(14)])), [[A, B, [11]]]);
  for (const link of [12, 101, 228]) assert.deepEqual(seen(link, x => x.subarray(14)), [[A, B, [11]]]);
  const six = [['fd00:0:0:0:0:0:a00:1', 'fd00:0:0:0:0:0:a00:2', [11]]];
  assert.deepEqual(seen(101, v6), six);
  assert.deepEqual(seen(1, x => Buffer.concat([x.subarray(0, 12), hex('86dd'), v6(x)])), six);
  assert.deepEqual(seen(147, x => x), []);
  assert.deepEqual(seen(1, x => { const y = Buffer.from(x); y[20] = 0x20; return y; }), []);                       // divided by the network
  // Two network cards claim one address. The second one counts when it appears near the event.
  const claim = (t, mac) => { n.add(t, A, B, 9, 9, 0, 1); return Buffer.concat([hex('ffffffffffff'), mac, hex('0806 0001 0800 0604 0001'), mac, hex('0a000002 000000000000 0a000001')]); };
  const cards = late => { const one = hex('020000000001'), other = hex('020000000002'); let i = 0; d = quiet(() => { claim(BEGIN + 5, one); claim(late, other); }); const b = n.bytes(); return read(relay(b, 1, x => (x.readUInt16BE(34) === 9 ? claim(0, i++ ? other : one) : x)), BEGIN + 1700); };
  d = cards(BEGIN + 1650);
  assert.deepEqual([d.reading, d.doubles.map(x => [x.address, x.macs.map(m => m.mac)])], ['odd', [['10.0.0.2', ['02:00:00:00:00:01', '02:00:00:00:00:02']]]]);
  assert.match(d.page, /Two network cards claimed the address 10\.0\.0\.2\./);
  assert.equal(cards(BEGIN + 60).reading, 'usual');
  const whole = syntheticNetwork('stranger');
  let half = 24; while (half < whole.length / 2) half += 16 + whole.readUInt32LE(half + 8);
  const paths = [Buffer.concat([whole.subarray(0, 24), whole.subarray(half)]), whole.subarray(0, half)].map((b, i) => { const path = join(folder, `part${i}.pcap`); writeFileSync(path, b); return path; });
  d = inspectNetwork(paths, { at: BigInt(STOP + 5) * 1000000000n });
  assert.deepEqual([d.packets, d.messages, before(d).map(x => x.signs)], [stranger.packets, stranger.messages, before(stranger).map(x => x.signs)]);
  assert.equal(d.files[before(d).find(x => x.address === 1).first.file - 1].name, 'part0.pcap');

  // The command line writes the same page and refuses the repository.
  const file = join(folder, 'a.pcap'), out = join(folder, 'a.html'); writeFileSync(file, whole);
  execFileSync(process.execPath, ['tools/network.mjs', '--out=' + out, '--at=2026-01-01T07:30:05+03:00', file]);
  assert.equal(readFileSync(out, 'utf8'), renderNetwork(inspectNetwork([file], { at: BigInt(STOP + 5) * 1000000000n })));
  assert.equal(spawnSync(process.execPath, ['tools/network.mjs', '--out=docs/a.html', file]).status, 1);
} finally { rmSync(folder, { recursive: true }); }
console.log('Network: requests, divided and missing packets, answers, new senders and values, silent devices, pauses and refusals pass.');
