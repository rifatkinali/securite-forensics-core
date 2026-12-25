// Check the reading of S7 messages on synthetic captures. Usage: node tools/test-s7.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BEGIN, network } from '../examples/control.mjs';
import { HALT, ask, download, extra, frame, read, reply, service, stop, syntheticSiemens, values, write } from '../examples/siemens.mjs';
import { inspectNetwork } from './network.mjs';
import { renderNetwork } from './network-page.mjs';
import { frame as measure, nameOf, readS7, wordsOf } from './s7.mjs';
import { inspect } from './report.mjs';
import { readShip, shipTemplate } from './ship.mjs';
import { combine } from './timeline.mjs';

const folder = mkdtempSync(join(tmpdir(), 'securite-s7-')), PC = '10.0.0.1', PLC = '10.0.0.2', OTHER = '10.0.0.9';
let number = 0;
const look = (bytes, at = null, ship = null) => { const path = join(folder, `${++number}.pcap`); writeFileSync(path, bytes); const d = inspectNetwork([path], { at: at === null ? null : BigInt(at) * 1000000000n, ship: ship && readShip(ship) }); return { ...d, page: renderNetwork(d) }; };
const real = v => { const b = new DataView(new ArrayBuffer(4)); b.setFloat32(0, v); return [0, 1, 2, 3].map(i => b.getUint8(i)); };
const letters = s => Buffer.from(s);
// One connection. `run` gets a function that sends a message and its answer.
const talk = run => { const n = network(), c = n.connect(BEGIN, PC, PLC, 102); let t = BEGIN; run((m, r) => { t += 1; if (m) n.send(t, c, frame(m)); if (r) n.answer(t + 0.01, c, frame(r)); }, n, c); return look(n.bytes()); };
const rows = d => d.commands.map(c => [c.code, c.name ?? c.part, c.runs.map(r => (r.value ?? [r.bytes]).join(' ')).join('|'), c.done, c.refused]);
try {
  // Names as Siemens writes them.
  const name = (area, db, byte, bit, width, k) => nameOf({ area, db, byte, bit, width }, k);
  assert.deepEqual([name('DB', 1, 0, 3, 0), name('DB', 20, 4, 0, 2, 2), name('M', 0, 10, 4, 0), name('Q', 0, 4, 0, 2), name('I', 0, 1, 0, 1), name('DB', 1, 4, 0, 4)], ['DB1.DBX0.3', 'DB20.DBW8', 'M10.4', 'QW4', 'IB1', 'DB1.DBD4']);

  // Values of every kind, with their sign, and several in one message.
  let d = talk(say => {
    say(write(1, [[['DB', 1, 'X', 0, 3], [1]]]), reply(1, [5, 1], [0xff]));
    say(write(2, [[['DB', 1, 'W', 2], [1, 2]], [['M', 0, 'I', 10], [0xff, 0xfe]], [['DB', 2, 'R', 4], real(-12.5)], [['Q', 0, 'B', 1, 0, 3], [7, 8, 9]], [['M', 0, 'L', 20], [0xff, 0xff, 0xff, 0]]]), reply(2, [5, 5], [0xff, 0xff, 0x05, 0xff, 0xff]));
  });
  assert.deepEqual(rows(d), [['S7 write', 'DB1.DBX0.3', '1', 1, 0], ['S7 write', 'DB1.DBW2', '258', 1, 0], ['S7 write', 'MW10', '-2', 1, 0], ['S7 write', 'DB2.DBD4', '-12.5', 0, 1], ['S7 write', 'QB1', '7 8 9', 1, 0], ['S7 write', 'MD20', '-256', 1, 0]]);
  assert.match(d.page, /One computer gave commands to one device/);

  // Commands to the controller itself.
  d = talk(say => {
    say(stop(1), reply(1, [0x29])); say(stop(2), reply(2, [0x29], [], [0x84, 2])); say(stop(3));
    say(service(4, 'P_PROGRAM'), reply(4, [0x28])); say(service(5, 'P_PROGRAM', letters('C ')), reply(5, [0x28])); say(service(6, '_DELE', Buffer.concat([Buffer.from([1, 0]), letters('0A00007P')])), reply(6, [0x28]));
    say(download(7, '_0800001P'), reply(7, [0x1a])); say(extra(8, 1, 7, 2, [0xff, 9, 0, 10, 0, 0x26, 1, 1, 0, 0, 0, 0, 0, 0]), extra(8, 2, 7, 2)); say(extra(9, 1, 1, 12), extra(9, 2, 1, 12, [], 0xd401)); say(ask(10, [0x77, 1, 2]), null);
  });
  assert.deepEqual(rows(d), [['S7 stop', '', '', 1, 1], ['S7 service', 'P_PROGRAM', '|C', 2, 0], ['S7 service', '_DELE', 'DB 7', 1, 0], ['S7 download', 'OB 1', 'OB 1', 1, 0], ['S7 clock', '', '00 26 01 01 00 00 00 00 00 00', 1, 0], ['S7 test', 'erase the memory', '', 0, 1], ['S7 function', '77', '01 02', 0, 0]]);
  assert.match(d.page, /<b>Command to stop the controller<\/b>, sent 3 times by 10\.0\.0\.1 to 10\.0\.0\.2\. The first at 04:00:01, packet 3, the last at 04:00:03\. 1 of them was refused\. For 1 no answer was seen\./);
  assert.match(d.page, /<b>Command to erase the memory<\/b>, sent once/);

  // Questions are no commands. The parts of a block that the controller fetches are none either, and the computer that sends them is no device.
  d = talk((say, n, c) => {
    say(ask(1, [0xf0, 0, 0, 1, 0, 1, 1, 0xe0]), reply(1, [0xf0, 0, 0, 1, 0, 1, 0, 0xf0])); say(read(2, [['DB', 1, 'W', 0]]), values(2, [['W', [0, 5]]])); say(ask(3, [0x1d, 0, 0, 0, 0, 0, 0, 0]), reply(3, [0x1d]));
    say(extra(4, 1, 4, 1), extra(4, 2, 4, 1)); say(extra(5, 1, 7, 1), extra(5, 2, 7, 1)); say(extra(6, 1, 1, 2), extra(6, 2, 1, 2));
    n.answer(BEGIN + 50, c, frame(ask(7, [0x1b, 0, 0, 0, 0, 0, 0, 0]))); n.send(BEGIN + 50.1, c, frame(reply(7, [0x1b, 0], [0, 4, 0, 0xfb, 1, 2, 3, 4])));
  });
  assert.deepEqual([d.commands, d.devices.map(x => x.address), d.reading, d.notes.unread + d.notes.alone + d.notes.odd], [[], [PLC], 'no-moment', 0]);

  // A controller writes over a connection that the other side opened. The sender is the one that asks.
  d = talk((say, n, c) => { say(read(1, [['DB', 1, 'W', 0]]), values(1, [['W', [0, 5]]])); n.answer(BEGIN + 9, c, frame(write(1, [[['DB', 9, 'X', 0, 0], [1]]]))); n.send(BEGIN + 9.1, c, frame(reply(1, [5, 1], [0xff]))); });
  assert.deepEqual(d.commands.map(x => [x.client, x.server, x.name, x.done]), [[PLC, PC, 'DB9.DBX0.0', 1]]);

  // The value before: a bit inside a byte that was read, a word from its bytes, and a byte after one of its bits was written.
  d = talk(say => {
    say(read(1, [['DB', 1, 'B', 0, 0, 4]]), values(1, [['B', [0b1001, 0, 1, 4]]])); say(write(2, [[['DB', 1, 'X', 0, 3], [0]]]), reply(2, [5, 1], [0xff])); say(write(3, [[['DB', 1, 'W', 2], [1, 5]]]), reply(3, [5, 1], [0xff]));
    say(write(4, [[['DB', 1, 'B', 0], [7]]]), reply(4, [5, 1], [0xff])); say(write(5, [[['DB', 1, 'X', 0, 0], [0]]]), reply(5, [5, 1], [0x0a])); say(write(6, [[['DB', 1, 'B', 0], [2]]]), reply(6, [5, 1], [0xff]));
  });
  assert.deepEqual(d.commands.map(x => [x.name, x.runs.map(r => `${r.was} → ${r.value}`)]), [['DB1.DBX0.3', ['1 → 0']], ['DB1.DBW2', ['260 → 261']], ['DB1.DBB0', ['1 → 7', '7 → 2']], ['DB1.DBX0.0', ['1 → 0']]]);

  // One message in several frames and packets, several in one packet, and a gap.
  const long = write(1, [[['DB', 1, 'B', 0, 0, 20], Array(20).fill(3)]]);
  d = talk((say, n, c) => { n.send(BEGIN + 1, c, frame(long.subarray(0, 15), false)); n.send(BEGIN + 1.1, c, frame(long.subarray(15))); const b = Buffer.concat([frame(stop(2)), frame(stop(3))]); n.send(BEGIN + 2, c, b.subarray(0, 3)); n.send(BEGIN + 2.1, c, b.subarray(3)); });
  assert.deepEqual(rows(d).map(r => r.slice(0, 2)), [['S7 write', 'DB1.DBB0'], ['S7 stop', '']]);
  assert.equal(d.commands[1].sent, 2);
  d = talk((say, n, c) => { n.send(BEGIN + 1, c, frame(long.subarray(0, 15), false)); c.out += 40; n.send(BEGIN + 2, c, frame(stop(2))); n.send(BEGIN + 9, c, frame(stop(3))); });
  assert.deepEqual([rows(d).map(r => r[0]), d.commands[0].sent, d.notes.lost], [['S7 stop'], 2, 1]);

  // What cannot be read is named and not passed over in silence.
  d = talk(say => say(ask(1, [5, 1, 0x12, 4, 0xb2, 0xff, 0, 0], [0, 4, 0, 8, 1]), reply(1, [5, 1], [0xff])));
  assert.deepEqual([d.commands[0].code, d.commands[0].address, d.commands[0].runs[0].value, d.commands[0].done], ['S7 write', null, null, 1]);
  assert.match(d.page, /one computer gave commands to one device/i);
  d = talk(say => say(Buffer.from([0x72, 1, 0, 4, 1, 2, 3, 4])));
  assert.deepEqual([d.reading, d.others], ['no-control', { 'the newer S7 of Siemens (S7comm-plus)': 1 }]);
  assert.match(d.page, /holds no control messages that this tool can read.*?S7comm-plus/);
  assert.deepEqual(talk(say => say(Buffer.from([0x16, 3, 3, 0, 1, 1]))).others, { 'encrypted S7': 1 });
  assert.deepEqual(talk(say => say(Buffer.from([0x0d, 1, 5]))).others, { 'other messages on port 102, such as IEC 61850': 1 });
  assert.equal(talk(say => { say(stop(1).subarray(0, 14)); say(read(2, [['DB', 1, 'W', 0]])); }).notes.unread, 1);
  assert.equal(talk(say => say(null, reply(1, [0x29]))).notes.alone, 1);
  d = talk(say => say(extra(1, 1, 6, 1, [1, 2, 3, 4])));
  assert.match(d.page, /one block of data that Siemens controllers sent to each other \(BSEND\).*?A command can be hidden there/);
  assert.deepEqual([measure(Buffer.from([3, 0, 0])), measure(Buffer.from([3, 1, 0, 7, 2, 0xf0, 0x80])), measure(Buffer.from([3, 0, 0, 5, 2, 0xf0, 0x80])), measure(frame(stop(1)))], [0, -1, -1, 33]);
  for (let i = 0; i < 3000; i++) { const m = Buffer.from([write(1, [[['DB', 1, 'W', 2], [1, 2]]]), stop(1), service(1, '_INSE', letters('xx')), extra(1, 1, 1, 9, [1, 2, 3, 4, 5])][i % 4]); for (let k = 0; k < 3; k++) m[(i * 7919 + k * 104729) % m.length] = i * 31 + k * 17 & 255; const x = readS7(m); x?.parts?.(); }        // damaged messages must not stop the reading

  // The rules for something new are those of Modbus: an unknown computer stops the controller.
  const ship = 'computer, 10.20.0.2, commands, Panel in the engine room\ndevice, 10.20.0.11, Propulsion control\nregister, 10.20.0.11, db1.dbw2, Speed setting\noutput, 10.20.0.11, A4.0, Cooling pump\n';
  d = look(syntheticSiemens(), HALT + 5, ship);
  let own = d.commands.filter(c => c.start <= HALT + 5);
  assert.deepEqual([d.reading, own.map(c => [c.client, c.code, c.signs])], ['new', [['10.20.0.2', 'S7 write', []], ['10.20.0.77', 'S7 stop', ['sender', 'kind']]]]);
  assert.match(d.page, /Command to stop the controller<\/b>, sent once by 10\.20\.0\.77 to Propulsion control \(10\.20\.0\.11\)/);
  assert.match(d.page, /DB1\.DBW2<\/span><br>Speed setting/);
  assert.match(d.page, /10\.20\.0\.77 gave one command .*? not on the list of the ship/);
  assert.match(shipTemplate(d), /# register, 10\.20\.0\.11, DB1\.DBW2, \?/);
  assert.deepEqual([...readShip(ship).places.keys()], ['10.20.0.11 s7 DB1.DBW2', '10.20.0.11 s7 Q4.0']);
  assert.throws(() => readShip('register, 10.20.0.11, DB1.DBX0.9, x'), /place in a Siemens controller/);
  // The usual panel clears a bit that it had never written, and a word that always changes stays usual.
  d = look(syntheticSiemens((n, panel, other, say) => say(HALT + 1, panel, write(9, [[['DB', 1, 'X', 0, 0], [0]]]), reply(9, [5, 1], [0xff]))), HALT + 5);
  own = d.commands.filter(c => c.client === '10.20.0.2' && c.start <= HALT + 5);
  assert.deepEqual(own.map(c => [c.name, c.signs]), [['DB1.DBW2', []], ['DB1.DBX0.0', ['target']]]);
  assert.match(d.page, /DB1\.DBX0\.0<\/span><\/td><td>(on → )?off/);
  // A stop that the same computer also sent earlier is usual, a controller that is started for the first time is not.
  d = look(syntheticSiemens((n, panel, other, say) => { say(BEGIN + 100, panel, stop(5), reply(5, [0x29])); say(HALT + 1, panel, stop(6), reply(6, [0x29])); say(HALT + 2, panel, service(7, 'P_PROGRAM'), reply(7, [0x28])); }), HALT + 5);
  assert.deepEqual(d.commands.filter(c => c.client === '10.20.0.2' && c.start <= HALT + 5 && c.code !== 'S7 write').map(c => [c.code, c.signs]), [['S7 stop', []], ['S7 service', ['kind']]]);
  // On one time line with the bridge. The shaft slows down two seconds after the stop.
  { const line = (t, body) => `${new Date(t * 1000).toISOString()} ENGINE: $${body}*${[...body].reduce((a, x) => a ^ x.charCodeAt(0), 0).toString(16).toUpperCase().padStart(2, '0')}\n`, log = Array.from({ length: 1700 }, (_, s) => line(BEGIN + s + 0.4, `ERRPM,S,1,${s < 1502 ? '92.0' : '10.0'},100.0,A`)).join('');
    d = look(syntheticSiemens(), HALT + 5); const nav = await inspect([{ name: 'bridge.log', bytes: Buffer.from(log) }]);
    d.timeline = combine(d, nav, 'same');
    assert.deepEqual([d.timeline.rows[0].command.found, d.timeline.rows[0].command.switch.code], [true, 'S7 stop']);
    const page = renderNetwork(d);
    assert.match(page, /In the 30 s before: command to stop the controller 10\.20\.0\.11, by 10\.20\.0\.77, \d s before/); assert.match(page, /Command to stop the controller 10\.20\.0\.11<br>/); }
  // Messages of the second kind that change something are commands. The content of a password is not shown, and jobs that can only watch are not named at the top.
  d = talk(say => { say(extra(1, 1, 5, 1, [0xff, 9, 0, 4, 0x53, 0x45, 0x43, 0x52])); say(extra(2, 1, 1, 13)); say(extra(3, 1, 1, 15)); say(extra(4, 1, 63, 1)); say(extra(5, 1, 15, 2)); say(extra(6, 1, 1, 2)); say(extra(7, 1, 4, 1)); say(extra(8, 1, 3, 1)); say(extra(9, 1, 7, 1)); });
  assert.deepEqual(rows(d).map(x => x.slice(0, 2)), [['S7 password', ''], ['S7 test', 'stop a test job'], ['S7 test', 'delete a test job'], ['S7 message', '63/1'], ['S7 message', '15/2']]);
  assert.equal(wordsOf(d.commands[0]), 'give a password to the controller'); assert.doesNotMatch(d.page, /53 45 43 52|<b>Command to/); assert.doesNotMatch(JSON.stringify(d.commands), /53 45 43 52/);
  // Only the answers were recorded, or a block whose announcement was not. Neither passes without a word.
  d = talk(say => { say(null, extra(1, 2, 7, 2)); say(null, extra(2, 2, 1, 9)); say(null, extra(3, 2, 4, 1)); say(null, extra(4, 2, 1, 12)); });
  assert.deepEqual([d.commands.length, d.notes.alone], [0, 3]);
  d = talk(say => { say(ask(1, [0x1b, 0, 0, 0, 0, 0, 0, 0]), reply(1, [0x1b])); say(ask(2, [0x1c, 0, 0, 0, 0, 0, 0, 0]), reply(2, [0x1c])); });
  assert.deepEqual([d.commands.length, d.notes.begun], [0, 1]); assert.match(d.page, /one transfer of a program block whose beginning was not recorded/);
  assert.equal(talk(say => { say(download(1, '_0800001P'), reply(1, [0x1a])); say(null, ask(2, [0x1b, 0, 0, 0, 0, 0, 0, 0])); }).notes.begun, 0);
  // Another block and another timer are something else than the one before.
  const timer = i => ask(i, [5, 1, 0x12, 10, 0x10, 0x1d, 0, 1, 0, 0, 0x1d, 0, 0, i], [0, 9, 0, 2, 0, 1]);
  assert.deepEqual(rows(talk(say => { say(download(1, '_0C00005P')); say(download(2, '_0800001P')); say(timer(3)); say(timer(4)); })).map(x => x[0]), ['S7 download', 'S7 download', 'S7 write', 'S7 write']);
  // Two values by their symbols, of which one was accepted.
  { const sym = [0x12, 14, 0xb2, 0xff, 0, 0, 0, 0x52, 0, 0, 0, 0, 0x20, 0, 0, 1];
    d = talk(say => say(ask(1, [5, 2, ...sym, ...sym], [0, 4, 0, 8, 1, 0, 0, 4, 0, 8, 0]), reply(1, [5, 2], [5, 0xff]))); assert.deepEqual(d.commands.map(c => [c.done, c.refused, c.unclear]), [[0, 0, 1]]); }
  // A divided stop whose two packets changed places, the beginning of a message at the end, a short message, and S7 on another port.
  { const parts = (() => { const s = stop(1), piece = (b, last) => Buffer.concat([Buffer.from([3, 0, 0, b.length + 7, 2, 0xf0, last ? 0x80 : 0]), b]); return [piece(s.subarray(0, 9), false), piece(s.subarray(9), true)]; })(), open = run => { const n = network(), c = n.connect(BEGIN, PC, PLC, 102); run(n, c); return look(n.bytes()); };
    d = open((n, c) => { n.add(BEGIN + 1, PC, PLC, c.sp, 102, 0x18, c.out + parts[0].length, parts[1]); n.add(BEGIN + 1.01, PC, PLC, c.sp, 102, 0x18, c.out, parts[0]); });
    assert.deepEqual([d.commands.map(c => c.code), d.others], [['S7 stop'], {}]);
    assert.equal(open((n, c) => n.send(BEGIN + 1, c, parts[0])).notes.half, 1);
    assert.equal(open((n, c) => n.send(BEGIN + 1, c, frame(stop(1).subarray(0, 9)))).notes.unread, 1);
    const n = network(); n.send(BEGIN + 1, n.connect(BEGIN, PC, PLC, 1102), frame(stop(1))); assert.match(look(n.bytes()).page, /on port 1102 that looks like S7/); }
  // The connection looks the same when the capture begins in the middle of it.
  const n = network(); n.add(BEGIN, PC, PLC, 40000, 102, 0x18, 1, frame(stop(1))); n.add(BEGIN + 0.1, PLC, PC, 102, 40000, 0x18, 1, frame(reply(1, [0x29])));
  d = look(n.bytes()); assert.deepEqual(d.commands.map(c => [c.client, c.done]), [[PC, 1]]);
  // The old form of Ethernet with an address message inside.
  { const m = network(); m.add(BEGIN, PC, PLC, 1, 2, 0x10, 1); const b = m.bytes(), arp = Buffer.concat([Buffer.alloc(12, 2), Buffer.from([0, 36, 0xaa, 0xaa, 3, 0, 0, 0, 8, 6, 0, 1, 8, 0, 6, 4, 0, 1, 2, 2, 2, 2, 2, 2, 10, 0, 0, 7]), Buffer.alloc(10)]), h = Buffer.from(b.subarray(24, 40)); h.writeUInt32LE(arp.length, 8); h.writeUInt32LE(arp.length, 12);
    d = look(Buffer.concat([b, h, arp])); assert.deepEqual([d.unopened, d.packets], [[], 2]); }
  console.log('S7: values and names, commands to the controller, answers, both directions, divided messages, what cannot be read, new senders and the list of the ship pass.');
} finally { rmSync(folder, { recursive: true, force: true }); }
