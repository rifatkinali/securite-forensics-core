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

  // A block of registers or outputs is compared one by one. A switch inside it is seen although other values of the block always change, and these alone are never new.
  const words = (...v) => Buffer.from(v.flatMap(x => [x >> 8, x & 255])), block = (t, list) => { const p = Buffer.concat([hex('10 0000'), words(list.length), Buffer.from([2 * list.length]), words(...list)]); n.modbus(t, k, 1, p, p.subarray(0, 5)); };
  const cycle = (send, every = 10) => { n = network(); k = n.connect(BEGIN, A, B); for (let s = 1; s < 1800; s++) { n.read(BEGIN + s, k, 20, [1]); if (s % every === 0) send(BEGIN + s + 0.1, s); } return read(n.bytes(), BEGIN + 1700); };
  const run = stop => cycle((t, s) => block(t, [stop(s), 600 + s % 97, 40 + s % 13]));
  d = run(() => 1);
  assert.deepEqual([d.reading, before(d)[0].signs, d.switches.length], ['usual', [], 0]);
  assert.match(d.page, /the usual computers gave commands to the usual places\.<\/b> Not every message was the same as an earlier one\. Values that always change were compared one by one and by their range only\./);
  assert.doesNotMatch(d.page, /only commands were seen that had also been given earlier/);
  d = run(s => Number(s < 1690));
  c = before(d)[0];
  assert.deepEqual([d.reading, c.signs, c.marks.map(x => [x.sign, x.address, x.was, x.value, Math.round(x.t - BEGIN)])], ['new', ['value'], [['value', 0, 1, 0, 1690]]]);
  assert.match(d.page, /register 0: 1 → 0 at 04:28:10\.100, packet \d+/);
  assert.deepEqual(d.switches.map(x => [x.keys, x.was[0], x.value[0]]), [[[0], 1, 0]]);
  // The same with outputs. An output is a switch, also when others in the block change all the time.
  const lamps = last => cycle((t, s) => { const v = (last && s === 1690 ? 0 : 1) | (s / 10 & 7) << 1, p = Buffer.concat([hex('0f 0000 0008 01'), Buffer.from([v])]); n.modbus(t, k, 1, p, p.subarray(0, 5)); });
  assert.deepEqual([lamps(false).reading, lamps(true).reading, before(lamps(true))[0].marks.map(x => [x.address, x.was, x.value])], ['usual', 'new', [[0, 1, 0]]]);
  // A mask changes a register. The next value is compared with the result.
  d = quiet(() => { n.modbus(BEGIN + 1790, k, 1, hex('16 0007 00f0 0005'), hex('16 0007 00f0 0005')); n.write(BEGIN + 1795, k, 7, 3); });
  assert.deepEqual(d.commands.findLast(x => x.code === 6).runs.map(x => [x.was, x.value]).at(-1), [[100 & 0xf0 | 5 & 0x0f], [3]]);

  // Every value was sent before, but never together. The page does not call the message an earlier one.
  const pair = last => cycle((t, s) => { const p = Buffer.concat([hex('0f 0000 0002 01'), Buffer.from([last && s === 1690 ? 1 : s % 20 ? 3 : 0])]); n.modbus(t, k, 1, p, p.subarray(0, 5)); });
  assert.match(pair(false).page, /only commands were seen that had also been given earlier/);
  d = pair(true);
  assert.deepEqual([d.reading, before(d)[0].mixed], ['usual', true]);
  assert.match(d.page, /Not every message was the same as an earlier one\. Some messages set several values together that had been sent before, but not in this combination\./);
  assert.doesNotMatch(d.page, /only commands were seen that had also been given earlier/);
  // A CANopen message that only asks and one that writes are two kinds.
  const can = write => cycle((t, s) => n.modbus(t, k, 1, hex(write && s === 1690 ? '2b 0d 01 00 00 7f 6040 00 0000 02 0006' : '2b 0d 00 00 00 7f 6041 00 0000 02'), hex('2b 0d 00')));
  assert.deepEqual([can(false).reading, can(true).commands.filter(x => x.signs.length).map(x => [x.code, x.part, x.signs])], ['usual', [[43, 1, ['kind']]]]);
  assert.match(can(false).page, /read or write through CANopen, option 00/);
  assert.equal(quiet(() => n.modbus(BEGIN + 1795, k, 1, hex('2b 0e 01 00'), hex('2b 0e 01'))).commands.some(x => x.code === 43), false);

  // Messages of a maker. The function and the first bytes are compared, the session number is not, and the page says what was not compared.
  const maker = (stop, session = 0) => cycle((t, s) => { const x = Buffer.from([90, session + (s > 900 ? 1 : 0), 4]); n.modbus(t, k, 1, x, hex('5a 00 fe')); if (s === 1690 && stop) n.modbus(t + 0.1, k, 1, hex(stop), hex('5a 01 fe')); });
  assert.deepEqual([maker(null).reading, maker('5a 01 41 ff 00').reading], ['usual', 'new']);
  d = maker('5a 01 41 ff 00');
  c = d.commands.find(x => x.signs.length);
  assert.deepEqual([c.code, c.part, c.signs, c.runs[0].bytes], [90, 0x41, ['kind'], '5a 01 41 ff 00']);
  assert.match(d.page, /maker-specific command 90.*?, function 41.*?5a 01 41 ff 00/s);
  assert.match(cycle((t, s) => n.modbus(t, k, 1, Buffer.from([90, 1, 0x20, s >> 8, s & 255]), hex('5a 01 fe'))).page, /The content of maker-specific messages was not compared/);
  // A record of a file has its own place and value.
  const record = (file, number, value) => { const p = Buffer.concat([hex('15 09 06'), words(file, number, 1, value)]); return t => n.modbus(t, k, 1, p, p); };
  const files = last => cycle((t, s) => (s === 1690 && last ? last : record(4, 7, 1))(t));
  assert.deepEqual([null, record(4, 7, 0), record(5, 7, 1), record(4, 8, 1)].map(x => files(x).commands.flatMap(y => y.signs)), [[], ['value'], ['target'], ['target']]);
  assert.match(files(record(5, 7, 0)).page, /file 5, record 7/);

  // A command after the entered time is shown and named, also when the same place had commands before.
  d = quiet(() => n.write(BEGIN + 1720, k, 7, 0));
  assert.deepEqual([d.reading, d.commands.filter(x => x.start > d.moment.t).map(x => x.signs)], ['usual', [['value']]]);
  assert.match(d.page, /After 04:28:20 10\.0\.0\.1 gave a command that was new \(value not sent before\): set a register, unit 1, register 7, 100 → 0, at 04:28:40\./);
  assert.match(d.page, /First seen after 04:28:20<\/h2>.*?100 → 0/s);
  assert.deepEqual(quiet(() => {}).commands.map(x => [x.start <= BEGIN + 1700, x.signs]), [[true, []], [false, []]]);
  assert.match(quiet(() => {}).page, /Commands that went on after 04:28:20/);

  // A computer that commands one device is new at another one, also when a third computer commands that place.
  n = network(); { const [x, y, z] = [n.connect(BEGIN, A, B), n.connect(BEGIN, C, B), n.connect(BEGIN, C, '10.0.0.3')];
    for (let s = 1; s < 1800; s++) { n.read(BEGIN + s, x, 0, [1]); n.read(BEGIN + s, y, 0, [1]); if (s % 60 === 0) { n.write(BEGIN + s + 0.1, x, 7, 1); n.write(BEGIN + s + 0.1, z, 9, 1); } if (s === 1690) n.write(BEGIN + s + 0.5, y, 7, 0); } }
  d = read(n.bytes(), BEGIN + 1700);
  assert.deepEqual([d.reading, d.commands.filter(x => x.signs.length).map(x => [x.client, x.server, x.signs])], ['new', [[C, B, ['place', 'value']]]]);
  assert.match(d.page, /first command of this computer to this place/);

  // Refused early, accepted for the first time before the event.
  const no = hex('86 06'), stop0 = hex('06 0009 0000');
  d = quiet(() => {}); n = network(); k = n.connect(BEGIN, A, B);
  for (let s = 1; s < 1800; s++) { n.read(BEGIN + s, k, 0, [1]); if (s === 300) n.modbus(BEGIN + s + 0.1, k, 1, stop0, no); if (s === 1690) n.modbus(BEGIN + s + 0.1, k, 1, stop0, stop0); }
  d = read(n.bytes(), BEGIN + 1700);
  assert.deepEqual([d.reading, before(d)[0].signs, before(d)[0].done], ['new', ['accepted'], 1]);
  assert.match(d.page, /accepted for the first time, refused before/);

  // A setting that takes thousands of values. The result stays small and the report can be written.
  n = network(); k = n.connect(BEGIN, A, B); for (let i = 0; i < 130000; i++) n.write(BEGIN + 1 + i / 5, k, 7, i * 7 % 60000, false);
  d = read(n.bytes());
  assert.deepEqual([d.commands[0].times, d.commands[0].runs.length <= 50, d.commands[0].low, d.commands[0].high], [130000, true, 0, 59999]);

  // Many settings are compared in a time that grows with their number and not with its square.
  n = network(); k = n.connect(BEGIN, A, B); for (let i = 0; i < 90000; i++) n.write(BEGIN + 1 + i / 50, k, 7, i * 7 % 60000, false);
  { const b = n.bytes(), since = Date.now(); assert.equal(read(b, BEGIN + 1700).reading, 'usual'); assert.ok(Date.now() - since < 6000); }

  // `change` gets one Ethernet packet and returns the new one, or several.
  const relay = (b, link, change) => {
    const head = Buffer.from(b.subarray(0, 24)), parts = [head]; head.writeUInt32LE(link, 20);
    for (let i = 24; i < b.length;) { const size = b.readUInt32LE(i + 8), x = change(b.subarray(i + 16, i + 16 + size)), h = Buffer.from(b.subarray(i, i + 16)); h.writeUInt32LE(x.length, 8); h.writeUInt32LE(x.length, 12); parts.push(h, x); i += 16 + size; }
    return Buffer.concat(parts);
  };
  // What could not be opened or read stands beside the sentence that no command was seen.
  const dark = extra => { n = network(); k = n.connect(BEGIN, A, B); for (let s = 1; s < 1800; s++) n.read(BEGIN + s, k, 0, [1]); extra(); return n.bytes(); }, first2 = x => x.page.slice(x.page.indexOf('At a glance'), x.page.indexOf('No device stopped'));
  const plainDay = read(dark(() => {}), BEGIN + 1700);
  assert.deepEqual([plainDay.reading, plainDay.unopened, plainDay.elsewhere, /could be read:/.test(plainDay.page)], ['none', [], [], false]);
  const put = frame(1, hex('06 0001 0000'));
  d = read(dark(() => { const z = n.connect(BEGIN + 1650, C, B, 503); n.send(BEGIN + 1651, z, put); n.answer(BEGIN + 1651.01, z, put); }), BEGIN + 1700);
  assert.deepEqual([d.reading, d.elsewhere.map(x => [x.client, x.server, x.port, x.messages])], ['none', [[C, B, 503, 2]]]);
  assert.match(first2(d), /No command was seen in.*Not everything in this recording could be read: 2 messages between 10\.0\.0\.9 and 10\.0\.0\.2 on port 503 that look like Modbus.*?A command can be hidden there\. Some of it lies in the time around the event/s);
  assert.match(d.page, /only Modbus TCP on its usual port 502 and the older S7 of Siemens on port 102 are read/);
  const closed = (change, link = 1) => read(relay(dark(() => n.add(BEGIN + 1650, C, B, 9, 502, 0x18, 1, put)), link, x => (x.readUInt16BE(34) === 9 ? change(x) : x)), BEGIN + 1700);
  for (const [change, words] of [[x => { const y = Buffer.from(x); y[23] = 47; return y; }, /one packet that could not be opened: tunnel \(GRE\)/], [x => Buffer.concat([x.subarray(0, 12), hex('8864'), x.subarray(14)]), /one packet that could not be opened: Ethernet type 0x8864/], [x => x.subarray(0, 30), /one packet that could not be opened: incomplete or damaged header/]]) { d = closed(change); assert.equal(d.reading, 'none'); assert.match(first2(d), words); assert.match(d.page, /Not read<\/h2>/); }
  d = closed(x => Buffer.concat([x.subarray(0, 12), hex('88cc'), x.subarray(14)]));                      // LLDP cannot hold a command
  assert.deepEqual([d.unopened, d.plain, /Not everything/.test(d.page)], [[], [{ what: 'LLDP', count: 1 }], false]);
  for (const tag of ['892f 0000 0001', '9100 0005', '88a8 0005 8100 0006']) assert.deepEqual(closed(x => Buffer.concat([x.subarray(0, 12), hex(tag), x.subarray(12)])).commands.map(x => x.client), [C], tag);
  { const b = dark(() => {}); d = read(relay(b, 1, x => x)); const e = Buffer.from(b); e.writeUInt32LE(0x70000001, 20); assert.deepEqual([read(e).messages, read(e).unopened], [d.messages, []]); }      // the upper bits of the link type are flags
  { const b = dark(() => {}); let i = 24; for (let c = 0; c < 1000; c++) i += 16 + b.readUInt32LE(i + 8); const e = Buffer.from(b); e.writeUInt32LE(5000000, i + 8); d = read(e); assert.ok(d.files[0].unread > 100000); assert.match(first2(d), /the last [\d,]+ B of \d+\.pcap, which is damaged or incomplete/); }

  // An answer to a command without its question, half a message, and connections of other protocols are named too.
  d = read(dark(() => n.add(BEGIN + 1690, B, C, 502, 9, 0x18, 1, put)), BEGIN + 1700);
  assert.deepEqual([d.reading, d.notes.alone, read(dark(() => n.add(BEGIN + 1690, B, C, 502, 9, 0x18, 1, frame(1, hex('03 02 0001'))))).notes.alone], ['none', 1, 0]);
  assert.match(first2(d), /could be read: one answer to a command for which no question was found\. A command can be hidden there\. Some of it lies in the time around the event/);
  for (const more of [() => {}, () => n.add(BEGIN + 1695, C, B, 9, 502, 2, 77777)]) {
    d = read(dark(() => { n.add(BEGIN + 1690, C, B, 9, 502, 0x18, 1, put.subarray(0, 7)); more(); }), BEGIN + 1700);
    assert.deepEqual([d.reading, d.notes.half], ['none', 1]);
    assert.match(first2(d), /could be read: one message of which the capture holds only the beginning/);
  }
  d = read(dark(() => { const z = n.connect(BEGIN + 1650, C, B, 102); n.send(BEGIN + 1651, z, Buffer.from('x')); }), BEGIN + 1700);
  assert.match(first2(d), /No command was seen in.*connections of other control protocols, which this tool does not read: S7\. A command there does not appear on this page/s);
  assert.doesNotMatch(plainDay.page, /other control protocols/);
  // A packet that was lost in a quiet connection lies somewhere between its neighbours.
  d = read(dark(() => { n.add(BEGIN + 1500, C, B, 9, 502, 0x18, 1, put); n.add(BEGIN + 1690, C, B, 9, 502, 0x18, 25, put); }), BEGIN + 1700);
  assert.deepEqual([d.notes.lost, d.looked(BEGIN + 1590, BEGIN + 1600).gap, d.looked(BEGIN + 1400, BEGIN + 1490).gap, d.looked(BEGIN + 1692, BEGIN + 1695).gap], [1, 'lost', null, null]);
  d = read(dark(() => { n.add(BEGIN + 500, C, B, 9, 502, 0x18, 1, put); n.add(BEGIN + 1100.5, C, B, 9, 502, 0x18, 25, put); }), BEGIN + 1700);
  assert.match(first2(d), /Some of it may lie in the time around the event/);
  // One of two connections waits for a lost packet and then stays quiet. Its commands keep their place in time.
  d = quiet(() => { const [y, z] = [n.connect(BEGIN + 2, A, B), n.connect(BEGIN + 3, A, B)]; n.write(BEGIN + 20, z, 9, 1); z.out += 12; n.write(BEGIN + 1595, z, 9, 0); n.write(BEGIN + 1597, y, 9, 0); n.write(BEGIN + 1660, y, 9, 1); });
  c = d.commands.find(x => x.address === 9);
  assert.deepEqual([c.start - BEGIN, c.stop - BEGIN, c.marks.map(x => x.t - BEGIN)], [1595, 1660, [1595, 1597]]);
  d = quiet(() => { const [y, z] = [n.connect(BEGIN + 2, A, B), n.connect(BEGIN + 3, A, B)]; n.write(BEGIN + 20, z, 9, 1); z.out += 12; n.write(BEGIN + 1595, z, 9, 0); n.write(BEGIN + 1660, y, 9, 1); });
  assert.deepEqual(d.commands.find(x => x.address === 9).runs.map(x => [x.was, x.value]), [[[1], [0]], [[0], [1]]]);          // the wait ends after 3 s, before the next command
  // The same addresses in two virtual networks.
  { let i = 0; const tagged = (b, other) => relay(b, 1, x => Buffer.concat([x.subarray(0, 12), hex(other && i++ % 2 ? '8100 0014' : '8100 000a'), x.subarray(12)])); d = read(tagged(dark(() => {}), true)); assert.match(d.page, /10\.0\.0\.1 and 10\.0\.0\.2 passed through more than one virtual network \(VLAN 10, 20\)\. They were read as one/); assert.deepEqual(read(tagged(dark(() => {}), false)).shared, []); }
  // IPv6 with headers before the data.
  const long6 = x => { const a = i => Buffer.concat([hex('fd00 0000 0000 0000 0000 0000'), x.subarray(i, i + 4)]), rest = Buffer.concat([hex('3c00 0104 0000 0000 0600 0104 0000 0000'), x.subarray(34)]); return Buffer.concat([hex('6000 0000'), Buffer.from([rest.length >> 8, rest.length & 255, 0, 64]), a(26), a(30), rest]); };
  assert.deepEqual(closed(x => Buffer.concat([x.subarray(0, 12), hex('86dd'), long6(x)])).commands.map(x => x.client), ['fd00:0:0:0:0:0:a00:9']);

  // The same ports are used again, and the beginning of the new connection is not in the capture. Nothing is dropped, and the page names the gap.
  for (const seq of [900000, 0x70000000, 500]) {
    d = read(dark(() => { n.add(BEGIN + 100, C, B, 9, 502, 0x18, 800000, frame(1, hex('03 0000 0001'))); for (const i of [0, 1]) n.add(BEGIN + 1650 + i, C, B, 9, 502, 0x18, seq + 12 * i, put); }), BEGIN + 1700);
    assert.deepEqual([d.reading, d.commands[0]?.times, d.notes.lost], ['new', 2, 1], seq);
  }
  // A one-byte sign of life at the beginning of a quiet connection.
  d = read(dark(() => { for (let i = 0; i < 20; i++) n.add(BEGIN + 60 * i, C, B, 9, 502, 0x10, 799999, Buffer.alloc(1)); n.add(BEGIN + 1650, C, B, 9, 502, 0x18, 800000, put); }), BEGIN + 1700);
  assert.deepEqual([d.commands.map(x => x.client), d.notes.unread, d.notes.lost], [[C], 0, 0]);
  // The first recorded packet is an answer, and the port of the computer has the number of another protocol.
  for (const port of [2222, 47808, 44818]) {
    n = network(); n.add(BEGIN, B, A, 502, port, 0x18, 1, frame(0, hex('03 02 0001'))); for (let i = 0; i < 20; i++) { n.add(BEGIN + 1 + i, A, B, port, 502, 0x18, 1 + 12 * i, frame(i, hex('06 0001 0005'))); n.add(BEGIN + 1.01 + i, B, A, 502, port, 0x18, 12 + 12 * i, frame(i, hex('06 0001 0005'))); }
    d = read(n.bytes()); assert.deepEqual([d.commands.map(x => [x.client, x.times, x.done]), d.others], [[[A, 20, 20]], {}], port);
  }
  // One request is missing in the capture. The later answers still meet their questions.
  n = network(); k = n.connect(BEGIN, A, B);
  for (let s = 1; s < 60; s++) { if (s === 30) { const c0 = k.out; n.answer(BEGIN + s + 0.004, k, frame(k.id, hex('03 02 0001'))); k.out = c0 + 12; k.id++; } else if (s === 31) n.write(BEGIN + s, k, 1, 0); else n.read(BEGIN + s, k, 0, [1]); }
  d = read(n.bytes());
  assert.deepEqual([d.commands[0].done, d.commands[0].sent, d.notes.lost], [1, 1, 1]);

  // The whole recording pauses. This is not the silence of a device.
  n = network(); k = n.connect(BEGIN, A, B);
  for (let s = 1; s < 900; s++) if (s < 300 || s > 400) n.read(BEGIN + s, k, 0, [1]);
  d = read(n.bytes());
  assert.deepEqual([d.pauses.length, d.silences.length], [1, 0]);
  // A computer that was never asked anything did not stop answering. It only sent nothing more.
  n = network(); k = n.connect(BEGIN, A, B); for (let i = 1; i < 1500; i++) n.read(BEGIN + i, k, 0, [1]);
  const other = n.connect(BEGIN, C, '10.0.0.5', 80); for (let i = 1; i < 1000; i++) n.send(BEGIN + i, other, Buffer.from('x'));
  d = read(n.bytes(), BEGIN + 1000);
  assert.ok(d.silences.some(s => s.devices.some(x => x.address === C && x.asked === null)));
  assert.match(d.page, /10\.0\.0\.9 stopped sending at/);
  assert.doesNotMatch(d.page, /10\.0\.0\.9 stopped answering/);
  n = network(); k = n.connect(BEGIN, A, B); for (let i = 1; i < 1500; i++) { n.read(BEGIN + i, k, 0, [1]); if (i === 1000) k = n.connect(BEGIN + 1000.5, A, '10.0.0.3'); }
  assert.match(read(n.bytes(), BEGIN + 1000).page, /10\.0\.0\.2 stopped answering at/);
  // VLAN, two network cards with one address, bytes that the card had not kept, and several files in any order.
  const vlan = b => { const parts = [b.subarray(0, 24)]; for (let i = 24; i < b.length;) { const size = b.readUInt32LE(i + 8), h = Buffer.from(b.subarray(i, i + 16)); h.writeUInt32LE(size + 4, 8); h.writeUInt32LE(size + 4, 12); parts.push(h, b.subarray(i + 16, i + 28), hex('8100 0005'), b.subarray(i + 28, i + 16 + size)); i += 16 + size; } return Buffer.concat(parts); };
  assert.deepEqual(read(vlan(syntheticNetwork('stranger')), STOP + 5).commands.length, stranger.commands.length);
  const cut = b => { const parts = [b.subarray(0, 24)]; for (let i = 24; i < b.length;) { const size = b.readUInt32LE(i + 8), h = Buffer.from(b.subarray(i, i + 16)), kept = Math.min(size, 60); h.writeUInt32LE(kept, 8); parts.push(h, b.subarray(i + 16, i + 16 + kept)); i += 16 + size; } return Buffer.concat(parts); };
  d = read(cut(sent(() => raw(1, 0, one)) && n.bytes()));
  assert.deepEqual([list(d), d.notes.cut], [[], 1]);
  // Other link layers, IPv6 and address messages.
  const two3 = () => { n = network(); k = n.connect(BEGIN, A, B); n.write(BEGIN + 1, k, 1, 11); return n.bytes(); }, seen = (link, change) => read(relay(two3(), link, change)).commands.map(x => [x.client, x.server, x.runs[0].value]);
  const v6 = x => { const a = i => Buffer.concat([hex('fd00 0000 0000 0000 0000 0000'), x.subarray(i, i + 4)]); return Buffer.concat([hex('6000 0000'), Buffer.from([(x.length - 34) >> 8, x.length - 34 & 255, 6, 64]), a(26), a(30), x.subarray(34)]); };
  assert.deepEqual(seen(113, x => Buffer.concat([Buffer.alloc(14), x.subarray(12)])), [[A, B, [11]]]);
  assert.deepEqual(seen(276, x => Buffer.concat([x.subarray(12, 14), Buffer.alloc(18), x.subarray(14)])), [[A, B, [11]]]);
  for (const link of [12, 101, 228]) assert.deepEqual(seen(link, x => x.subarray(14)), [[A, B, [11]]]);
  const six = [['fd00:0:0:0:0:0:a00:1', 'fd00:0:0:0:0:0:a00:2', [11]]];
  assert.deepEqual(seen(101, v6), six);
  assert.deepEqual(seen(1, x => Buffer.concat([x.subarray(0, 12), hex('86dd'), v6(x)])), six);
  assert.deepEqual(seen(147, x => x), []);
  assert.deepEqual(read(relay(two3(), 147, x => x)).unopened, [{ what: 'link type 147', count: 4 }]);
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

  // Twenty-five minutes of questions, one write 11 s before the event, and something on the way that must not hide it.
  const PUT = hex('06 0001 0000'), long = (each, last = 1500) => {
    n = network(); k = n.connect(BEGIN, A, B);
    for (let s = 1; s < last; s += 2) { each(s); n.modbus(BEGIN + s, k, 1, hex('03 0000 0002'), hex('03 04 0001 0002')); if (s === 1249) n.modbus(BEGIN + s + 0.5, k, 1, PUT, PUT); }
    return read(n.bytes(), BEGIN + 1260);
  }, wrote = x => [x.reading, x.commands.map(c => [c.client, c.code, c.done]), x.messages], whole2 = ['new', [[A, 6, 1]], 1502];
  assert.deepEqual(wrote(long(() => {})), whole2);
  // The sequence numbers fall within a connection. The packets are no repeats.
  d = long(s => { if (s === 901) { k.out -= 200000; k.back -= 200000; } });
  assert.deepEqual([wrote(d), d.notes.lost, d.silences], [whole2, 2, []]);
  // A foreign packet far ahead in each direction, and a foreign beginning of the connection.
  d = long(s => { if (s === 361) for (const [src, dst, sp, dp, seq] of [[A, B, k.sp, 502, k.out], [B, A, 502, k.sp, k.back]]) n.add(BEGIN + s - 0.5, src, dst, sp, dp, 0x18, seq + 500000, frame(9, hex('03 0000 0002'))); });
  assert.deepEqual(wrote(d).slice(0, 2), whole2.slice(0, 2)); assert.ok(d.notes.lost >= 2 && d.messages >= 1502);
  d = long(s => { if (s === 361) { n.add(BEGIN + s - 0.5, A, B, k.sp, 502, 2, k.out + 300000); n.add(BEGIN + s - 0.4, B, A, 502, k.sp, 0x12, k.back + 300000); } });
  assert.deepEqual([wrote(d), d.notes.lost], [whole2, 2]);
  // A repeat is still a repeat.
  d = long(s => { if (s === 1251) n.add(BEGIN + s - 0.5, A, B, k.sp, 502, 0x18, k.out - 12, frame(k.id - 1, PUT)); });
  assert.deepEqual([wrote(d), d.notes.lost, d.notes.twice], [whole2, 0, 0]);

  // The same number with other content. Both versions are read, because the capture does not show which one the device took.
  const extra = build => { n = network(); k = n.connect(BEGIN, A, B); for (let s = 1; s < 1300; s++) n.read(BEGIN + s, k, 0, [1]); build(); return read(n.bytes(), BEGIN + 1260); };
  d = extra(() => { const c = n.connect(BEGIN + 1240, C, B); n.add(BEGIN + 1250, C, B, c.sp, 502, 0x18, c.out, frame(1, hex('03 0000 0002'))); n.send(BEGIN + 1250.01, c, frame(1, PUT)); n.answer(BEGIN + 1250.1, c, frame(1, PUT)); });
  assert.deepEqual([d.commands.map(c => [c.client, c.code, c.done]), d.notes.twice, d.moment.unread > 0], [[[C, 6, 1]], 1, true]);
  assert.match(d.page, /one packet that came a second time with other content/);
  // An answer to a write whose question asked for something else.
  d = extra(() => { const c = n.connect(BEGIN + 1240, C, B); n.send(BEGIN + 1250, c, frame(1, hex('03 0000 0002'))); n.answer(BEGIN + 1250.1, c, frame(1, PUT)); });
  assert.deepEqual([d.notes.alone, d.notes.odd, d.moment.unread > 0], [1, 0, true]);
  // Two commands whose packets changed places keep the order of the connection.
  d = extra(() => { const c = n.connect(BEGIN + 1240, C, B), one = frame(1, hex('06 0001 0001')), two = frame(2, PUT); n.add(BEGIN + 1250.1, C, B, c.sp, 502, 0x18, c.out + 12, two); n.add(BEGIN + 1250.12, C, B, c.sp, 502, 0x18, c.out, one); n.answer(BEGIN + 1250.2, c, Buffer.concat([one, two])); });
  assert.deepEqual(d.commands[0].runs.map(x => x.value), [[1], [0]]);
  // The device works on it, or the device behind a gateway did not answer. Neither is a refusal.
  d = extra(() => { const c = n.connect(BEGIN + 1240, C, B); for (const [i, e] of [5, 11, 2].entries()) { n.send(BEGIN + 1250 + i, c, frame(i, Buffer.from([6, 0, i, 0, 0]))); n.answer(BEGIN + 1250.1 + i, c, frame(i, Buffer.from([0x86, e]))); } });
  assert.deepEqual(d.commands.map(c => [c.address, c.done, c.refused, c.unclear]), [[0, 0, 0, 1], [1, 0, 0, 1], [2, 0, 1, 0]]);
  assert.match(d.page, /answered, result open/); assert.deepEqual(d.looked(BEGIN + 1249, BEGIN + 1253).commands.map(c => c.state), ['unclear', 'unclear', 'refused']);
  // Answers without a question to a restart, a write in the first packet of a connection, a tunnel, and another control protocol.
  assert.equal(extra(() => n.add(BEGIN + 1250, B, C, 502, 9, 0x18, 1, frame(1, hex('08 0001 0000')))).notes.alone, 1);
  assert.deepEqual(extra(() => n.add(BEGIN + 1250, C, B, 9, 502, 2, 1, frame(1, PUT))).commands.map(c => c.client), [C]);
  assert.deepEqual(extra(() => n.udp(BEGIN + 1250, C, B, 9, 51820, Buffer.alloc(40, 4))).unopened, [{ what: 'encrypted (WireGuard)', count: 1 }]);
  d = extra(() => n.add(BEGIN + 1250, C, B, 9, 4840, 0x18, 1, Buffer.from('HELF')));
  assert.deepEqual([d.moment.hidden, d.looked(BEGIN + 1249, BEGIN + 1251).gap, d.looked(BEGIN + 1240, BEGIN + 1245).gap], [1, 'unread', null]); assert.match(d.page, /OPC UA.*?Some of it lies in the time around the event/);

  // The clock of the capture goes back one hour.
  { extra(() => {}); const list = [], b = n.bytes();
    for (let i = 24; i < b.length;) { const size = 16 + b.readUInt32LE(i + 8), x = Buffer.from(b.subarray(i, i + size)); if (x.readUInt32LE(0) >= BEGIN + 1000) x.writeUInt32LE(x.readUInt32LE(0) - 3600, 0); list.push(x); i += size; }
    d = read(Buffer.concat([b.subarray(0, 24), ...list]), BEGIN + 500);
    assert.deepEqual([d.start.t, Math.floor(d.end.t), d.notes.back.times, Math.round(d.notes.back.most)], [BEGIN - 2600, BEGIN + 999, 1, 3599]); assert.match(d.page, /The clock of the recording computer went back one time, by up to 59 min 59 s/); }

  // The recording computer counted packets that it missed. Of several counts of one interface the last one holds.
  { const b = network(); b.add(BEGIN, A, B, 9, 502, 0x18, 1, frame(1, PUT)); const old = b.bytes().subarray(40), block = (type, body) => { const l = 12 + body.length, h = Buffer.alloc(8), t = Buffer.alloc(4); h.writeUInt32LE(type, 0); h.writeUInt32LE(l, 4); t.writeUInt32LE(l); return Buffer.concat([h, body, t]); };
    const u32 = (...v) => { const x = Buffer.alloc(4 * v.length); v.forEach((y, i) => x.writeUInt32LE(y >>> 0, 4 * i)); return x; }, stats = lost => block(5, Buffer.concat([u32(0, 0, 0), u32(5 | 8 << 16, lost, 0), u32(0)])), us = BigInt(BEGIN) * 1000000n;
    d = read(Buffer.concat([block(0x0a0d0d0a, u32(0x1a2b3c4d, 1, -1, -1)), block(1, u32(1, 65535)), block(6, Buffer.concat([u32(0, Number(us >> 32n), Number(us & 0xffffffffn), old.length, old.length), old, Buffer.alloc((4 - old.length % 4) % 4)])), stats(100), stats(45000)]));
    assert.deepEqual([d.commands.length, d.files[0].dropped], [1, 45000]); assert.match(d.page, /45,000 packets that the recording computer missed by its own count/); }

  // The command line writes the same page and refuses the repository.
  const file = join(folder, 'a.pcap'), out = join(folder, 'a.html'); writeFileSync(file, whole);
  execFileSync(process.execPath, ['tools/network.mjs', '--out=' + out, '--at=2026-01-01T07:30:05+03:00', file]);
  assert.equal(readFileSync(out, 'utf8'), renderNetwork(inspectNetwork([file], { at: BigInt(STOP + 5) * 1000000000n })));
  assert.equal(spawnSync(process.execPath, ['tools/network.mjs', '--out=docs/a.html', file]).status, 1);
} finally { rmSync(folder, { recursive: true }); }
console.log('Network: requests, divided and missing packets, answers, new senders and values, silent devices, pauses and refusals pass.');
