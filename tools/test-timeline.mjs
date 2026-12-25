// Check the list of the ship and the common time line on synthetic recordings. Usage: node tools/test-timeline.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { webcrypto } from 'node:crypto';
import vm from 'node:vm';
import { engine as webEngine } from '../web/build.mjs';
import { AHEAD, BEGIN, SHIP, STOP, network, syntheticBridge, syntheticNetwork } from '../examples/control.mjs';
import { inspectNetwork, ntpDifference } from './network.mjs';
import { renderNetwork } from './network-page.mjs';
import { inspect } from './report.mjs';
import { readShip, shipTemplate } from './ship.mjs';
import { SIGNS, combine, combineAll, readClock, signsOf } from './timeline.mjs';

const folder = mkdtempSync(join(tmpdir(), 'securite-timeline-')), A = '10.0.0.1', B = '10.0.0.2', C = '10.0.0.9';
let number = 0;
const store = bytes => { const path = join(folder, `${++number}.pcap`); writeFileSync(path, bytes); return path; };
const read = (bytes, at, ship = null) => inspectNetwork([store(bytes)], { at: at === null ? null : BigInt(at) * 1000000000n, ship: ship && readShip(ship) });
const msg = s => `$${s}*${[...s].reduce((a, x) => a ^ x.charCodeAt(0), 0).toString(16).toUpperCase().padStart(2, '0')}`;
const log = lines => inspect([{ name: 'bridge.log', bytes: Buffer.from(lines.sort((a, b) => a[0] - b[0]).map(([t, body]) => `${new Date(Math.round(t * 1000)).toISOString()} BRIDGE: ${msg(body)}`).join('\n')) }]);
const ns = t => BigInt(Math.round(t * 1000)) * 1000000n;
const signs = d => signsOf(d).map(s => s.sign);
try {
  // The list of the ship: both separators, remarks, quotes, a byte order mark, a name with commas, empty columns at the end.
  let s = readShip('\uFEFF# remark\r\n"# also a remark";;;\r\n\r\nComputer; 10.0.0.1 ;Commands;"Engine; control room";;\r\ncomputer,10.0.0.9,reads,Display, bridge\r\ndevice,FD00:0:0:0:0:0:A00:2,Pump\r\noutput,10.0.0.2,007,Valve\r\nregister,10.0.0.2,65535,Speed\r\nwork,2026-01-01 03:00+03:00,2026-01-01T01:00:00Z,ANY,Service\r\n');
  assert.deepEqual([...s.computers], [[A, { name: 'Engine; control room', commands: true }], [C, { name: 'Display, bridge', commands: false }]]);
  assert.deepEqual([[...s.devices], [...s.places]], [[['fd00:0:0:0:0:0:a00:2', { name: 'Pump' }]], [['10.0.0.2 coil 7', 'Valve'], ['10.0.0.2 register 65535', 'Speed']]]);
  assert.deepEqual(s.works, [{ from: BEGIN - 14400, to: BEGIN - 10800, address: null, what: 'Service' }]);
  for (const [text, expected] of [['engine, 1', /Line 1 .*must start with/], ['# a\ncomputer, 10.0.0.1, commands', /Line 2 .*computer, ADDRESS/], ['computer, 10.0.0.1, ?, x', /“commands”/], ['device, 10.0.0.300, x', /not an address/], ['device, pump, x', /not an address/],
    ['register, 10.0.0.1, 65536, x', /0 to 65535/], ['register, 10.0.0.1, 4x, x', /0 to 65535/], ['device, 10.0.0.1, a\ndevice, 10.0.0.1, b', /Line 2 .*twice/], ['work, 2026-01-01 03:00, 2026-01-01T04:00Z, any, x', /Line 1 .*Write the time/],
    ['work, 2026-01-01T05:00Z, 2026-01-01T04:00Z, any, x', /ends before/], ['work, 2026-01-01T03:00Z, 2026-01-01T04:00Z, , x', /Line 1/], ['device, 10.0.0.1, ""', /Line 1 .*device, ADDRESS/], ['# only a remark', /empty/], ['PK\x03\x04abc', /spreadsheet/]]) assert.throws(() => readShip(text), expected);

  // A unit behind a gateway, and addresses with leading zeros. One name does not hold for all units.
  s = readShip('computer, 010.000.000.001, commands, Console\nregister, 10.0.0.2 unit 7, 1, Bilge pump\nregister, 10.0.0.2, 2, Fan\n');
  assert.deepEqual([[...s.computers.keys()], [...s.places.keys()]], [[A], ['10.0.0.2 unit 7 register 1', '10.0.0.2 register 2']]);
  assert.throws(() => readShip('register, 10.0.0.2 unit 256, 1, x'), /Line 1/);
  { const g = network(), z = g.connect(BEGIN, A, B), put = Buffer.from('0600010001', 'hex'), fan = Buffer.from('0600020001', 'hex'); for (const [i, u, p] of [[1, 1, put], [2, 7, put], [3, 1, fan]]) g.modbus(BEGIN + i, z, u, p, p);
    const y = read(g.bytes(), BEGIN + 2, 'computer, 010.0.0.001, commands, Console\ncomputer, 10.0.0.99, commands, Old address\nregister, 10.0.0.2 unit 7, 1, Bilge pump\nregister, 10.0.0.2, 2, Fan\n'), page = renderNetwork(y);
    assert.equal(y.ship.senders[0].status, 'allowed');
    assert.match(page, /unit 7, register 1<\/span><br>Bilge pump/);
    assert.equal(page.split('Bilge pump').length, 2);                                      // not for unit 1
    assert.doesNotMatch(page, /<br>Fan/);
    assert.match(page, /names registers or outputs of 10\.0\.0\.2 without a unit, but this address serves the units 1, 7\./);
    assert.match(page, /One address on the list of the ship does not appear in the capture: 10\.0\.0\.99|one address on the list of the ship does not appear in the capture: 10\.0\.0\.99/i);
    assert.match(shipTemplate(y), /# register, 10\.0\.0\.2 unit 7, 1, \?/); }

  // The sender against the list. It also counts when the recording is too short for a comparison.
  const [stranger, console_, fault] = ['stranger', 'console', 'fault'].map(k => syntheticNetwork(k)), at = STOP + 5;
  const state = (d, a) => { const x = d.ship.senders.find(y => y.address === a); return x && [x.status, x.commands, x.outsideWork]; };
  let d = read(stranger, at, SHIP);
  assert.deepEqual([state(d, '10.10.0.77'), state(d, '10.10.0.2')[0]], [['unlisted', 1, 1], 'allowed']);
  assert.match(renderNetwork(d), /10\.10\.0\.77 gave one command from 04:20:05 to 04:35:05 and is not on the list of the ship\.<\/b> No work is noted for this time\./);
  assert.match(renderNetwork(d), new RegExp(`List of the ship<br><span class="hash">SHA-256 ${d.ship.sha256}`));
  assert.deepEqual(signs(d), ['unlisted', 'scan']);
  d = read(stranger, BEGIN + 1801, SHIP + 'work, 2026-01-01T04:29:00Z, 2026-01-01T04:31:00Z, 10.10.0.77, Remote support\n');
  assert.deepEqual([state(d, '10.10.0.77'), signs(d)], [['unlisted', 1, 0], ['noted-work', 'scan']]);
  assert.match(renderNetwork(d), /Work is noted for this time: Remote support\./);
  for (const extra of ['work, 2026-01-01T04:29:00Z, 2026-01-01T04:31:00Z, 10.10.0.2, Another computer\n', 'work, 2026-01-01T04:30:01Z, 2026-01-01T04:31:00Z, any, Later\n']) assert.deepEqual(state(read(stranger, at, SHIP + extra), '10.10.0.77'), ['unlisted', 1, 1]);
  assert.equal(state(read(stranger, at, SHIP + 'computer, 10.10.0.77, reads, Office\n'), '10.10.0.77')[0], 'reads-only');
  assert.equal(state(read(stranger, at, SHIP + 'device, 10.10.0.77, Pump\n'), '10.10.0.77')[0], 'device');
  assert.match(renderNetwork(read(stranger, at, SHIP + 'computer, 10.10.0.77, reads, Office <b>\n')), /Office &#60;b&#62; \(10\.10\.0\.77\).*as a computer that gives no commands/);
  d = read(console_, at, SHIP);
  assert.match(renderNetwork(d), /All commands from 04:20:05 to 04:35:05 came from computers that may give commands/);
  assert.deepEqual(signs(d), ['new-command']);
  d = read(stranger, at, 'device, 10.10.0.11, Propulsion\n');
  assert.match(renderNetwork(d), /names no computers/);
  assert.deepEqual([state(d, '10.10.0.77')[0], signs(d)[0]], ['no-list', 'new-command']);
  assert.equal(state(read(stranger, BEGIN + 900, SHIP), '10.10.0.77'), undefined);          // its command came later
  let n = network(), k = n.connect(BEGIN, C, B); n.write(BEGIN + 5, k, 1, 0); for (let i = 6; i < 60; i++) n.read(BEGIN + i, k, 0, [1]);
  d = read(n.bytes(), BEGIN + 10, `computer, ${A}, commands, x`);
  assert.deepEqual([d.reading, state(d, C)], ['too-short', ['unlisted', 1, 1]]);
  // The printed list is read again once it is filled in.
  const empty = shipTemplate(read(stranger, null));
  assert.throws(() => readShip(empty), /empty/);
  assert.equal(readShip(empty.replace(/^# (?=(computer|device|register|output|work), \d)/gm, '').replace(/\?, \?/g, 'commands, x').replace(/\?/g, 'x')).computers.size, 2);

  n = network(); k = n.connect(BEGIN, A, B); n.modbus(BEGIN + 1, k, 1, Buffer.from('050003ff00', 'hex'), Buffer.from('050003ff00', 'hex')); n.modbus(BEGIN + 2, k, 1, Buffer.from('10000100020400050006', 'hex'), Buffer.from('1000010002', 'hex'));
  const pair = store(n.bytes());
  assert.match(shipTemplate(inspectNetwork([pair])), /# output, 10\.0\.0\.2, 3, \?\n# register, 10\.0\.0\.2, 1, \?\n# register, 10\.0\.0\.2, 2, \?/);
  assert.match(renderNetwork(inspectNetwork([pair], { at: ns(BEGIN + 2), ship: readShip(`register, ${B}, 2, Second\noutput, ${B}, 3, Valve`) })), /Valve.*Second/s);

  // Time servers. The clock of the capture minus the sent time.
  const answer = (utc, change = () => {}) => { const b = Buffer.alloc(48); b[0] = 0x24; b[1] = 2; b.writeUInt32BE((Math.floor(utc) + 2208988800) % 2 ** 32, 40); b.writeUInt32BE(utc % 1 * 2 ** 32, 44); change(b); return b; };
  assert.ok(Math.abs(ntpDifference(answer(STOP + 0.5), ns(STOP + 3.75)) - 3.25) < 1e-6);
  assert.ok(Math.abs(ntpDifference(answer(2100000000), ns(2100000001)) - 1) < 1e-6);          // after the counter started again in 2036
  for (const change of [b => { b[0] = 0x23; }, b => { b[0] = 0xe4; }, b => { b[1] = 0; }, b => { b[1] = 16; }, b => b.fill(0, 40, 48)]) assert.equal(ntpDifference(answer(STOP, change), ns(STOP)), null);
  assert.equal(ntpDifference(answer(STOP).subarray(0, 47), ns(STOP)), null);

  // The three stops with the log of another recorder. Both clocks are wrong by several seconds.
  const nav = { stranger: await inspect([syntheticBridge('stranger')]), fault: await inspect([syntheticBridge('fault')]) };
  const line = (bytes, kind, given = null) => { const x = read(bytes, at, SHIP); x.timeline = combine(x, nav[kind], given); return x; };
  d = line(stranger, 'stranger');
  assert.equal(d.timeline.clock.kind, 'utc');
  assert.ok(Math.abs(d.timeline.clock.shift - (AHEAD.capture - AHEAD.log)) < 0.5);
  let row = d.timeline.rows.find(r => r.kind === 'rpm');
  assert.ok(row.t > STOP && row.t < STOP + 3);
  // The stop and the first lower speed lie 2 s apart, and the two clocks are only known to about 2 s. So the order is not known.
  assert.deepEqual([row.command.found, row.command.why, row.command.switch.client, row.command.switch.address, row.order.found], [null, 'order', '10.10.0.77', 1, false]);
  assert.match(renderNetwork(d), /Speed of shaft 1 changed from 04:30:01: .*?command to Propulsion on or off \(1 = on, 0 = off\), 1 → 0, by 10\.10\.0\.77, at about the same time, which came first is not known\. 6 other commands in this time; no order recorded\./);
  assert.deepEqual(signs(d), ['unlisted', 'near-change', 'scan']);
  assert.match(renderNetwork(d), /The log was moved by 7\.0 s\./);
  row = combine(read(console_, at), nav.stranger).rows.find(r => r.kind === 'rpm').command;
  assert.deepEqual([row.found, row.why, row.switch.client, row.switch.was, row.switch.value], [null, 'order', '10.10.0.2', [1], [0]]);
  d = line(fault, 'fault');
  row = d.timeline.rows.find(r => r.kind === 'rpm');
  assert.deepEqual([row.command.found, row.command.why, row.command.routine, row.command.switch.address, row.order], [null, 'order', 6, 5, { found: false }]);      // the speed settings of every 30 s are commands too
  assert.deepEqual(signs(d), ['routine-command', 'alarm', 'silent-together']);
  assert.match(renderNetwork(d), /no change of a switch, but 6 commands to places that always change, the last a command to .*?; no order recorded/);
  assert.match(renderNetwork(d), /<td>Several devices stopped answering together at .*?<\/td><td>○<\/td><td>●<\/td><td>○<\/td>/);
  for (const x of [d, line(stranger, 'stranger')]) assert.doesNotMatch(renderNetwork(x), /was attacked|hacked|cyber/i);
  assert.ok(Object.values(SIGNS).every(x => x.length === 3 && x.some(y => y === 2)));
  // The difference of the clocks: given, the same, unknown.
  assert.deepEqual([d = line(stranger, 'stranger', 7).timeline.clock, line(stranger, 'stranger', 'same').timeline.clock.shift], [{ kind: 'given', shift: 7, doubt: 1 }, 0]);
  const quiet = (extra = () => {}) => { n = network(); k = n.connect(BEGIN, A, B); for (let i = 1; i < 1800; i++) { n.read(BEGIN + i, k, 0, [1]); if (i % 60 === 0) n.write(BEGIN + i + 0.1, k, 7, 100); } k = n.connect(BEGIN + 20, A, B); extra(); return n; };
  let x0;
  const times = offsets => () => offsets.forEach((o, i) => n.ntp(BEGIN + 60 * i + 5, C, A, o));
  const clockOf = async (offsets, rows) => { const x = read(quiet(times(offsets)).bytes(), BEGIN + 1700); return combine(x, rows).clock; };
  assert.equal((await clockOf([1, 1.2, 1.4], nav.stranger)).kind, 'utc');
  assert.deepEqual((await clockOf([1, 1.2], nav.stranger)).missing, ['capture']);
  assert.deepEqual((await clockOf([1, 1.2, 3], nav.stranger)).missing, ['capture']);
  assert.deepEqual((await clockOf([1, 1.2, 1.4], { ...nav.stranger, time: { ...nav.stranger.time, varies: true } })).missing, ['log']);
  x0 = read(quiet(() => { for (let i = 0; i < 6; i++) n.ntp(BEGIN + 60 * i + 5, i % 2 ? C : B, A, i % 2 ? 1 : 9); }).bytes(), BEGIN + 1700);      // two servers that do not agree
  assert.deepEqual([x0.clocks.length, combine(x0, nav.stranger).clock.missing], [2, ['capture']]);
  assert.equal(read(quiet(() => n.udp(BEGIN + 5, C, A, 124, 123, answer(BEGIN))).bytes(), BEGIN + 1700).clocks.length, 0);
  const bare = await log(Array.from({ length: 1800 }, (_, i) => [BEGIN + i, 'HEHDT,50.0,T']));
  assert.deepEqual((await clockOf([], bare)).missing, ['capture', 'log']);
  assert.deepEqual([readClock('same'), readClock('-1.5'), readClock('+2')], ['same', -1.5, 2]);
  for (const text of ['', 'x', '1,5', '1e3']) assert.throws(() => readClock(text), /--clock=same/);

  // Orders and commands before a change of the shaft. `slow` begins the change at 1600 s after the start.
  const shaft = (extra = [], to = 1800) => log([...Array.from({ length: to }, (_, i) => [BEGIN + i, `ERRPM,S,1,${i < 1600 ? '90.0' : Math.max(0, 90 - 5 * (i - 1599)).toFixed(1)},100.0,A`]), ...Array.from({ length: to }, (_, i) => [BEGIN + i + 0.3, 'HEHDT,50.0,T']), ...extra]);
  const before = async (rows, extra, clock = 'same') => { const x = read(quiet(extra).bytes(), BEGIN + 1700); x.timeline = combine(x, rows, clock); return { r: x.timeline.rows.find(r => r.kind === 'rpm'), x }; };
  const plain = await shaft(), order = (i, p) => [BEGIN + i + 0.1, `RCETL,000000.00,O,${p},30,B,1`], stop = i => () => n.write(BEGIN + i, k, 9, i);
  let { r, x } = await before(plain, stop(1595));
  assert.deepEqual([r.command.found, Math.round(r.command.seconds), r.command.near, r.order], [true, 4, undefined, { found: null }]);
  assert.match(renderNetwork(x), /register 9.*?, 4 s before; orders are not in the log/);
  assert.equal((await before(plain, stop(1568))).r.command.found, false);           // more than 30 s before
  assert.equal((await before(plain, stop(1570))).r.command.found, true);
  assert.equal((await before(plain, stop(1604))).r.command.found, false);           // after the change began
  assert.equal((await before(plain, stop(1568), 0)).r.command.found, true);         // within the doubt of the clocks
  assert.equal((await before(plain, () => n.modbus(BEGIN + 1595, k, 1, Buffer.from('0600090005', 'hex'), Buffer.from('8602', 'hex')))).r.command.found, false);   // refused
  ({ r, x } = await before(plain, () => {}, null));
  assert.deepEqual([r.command, signs(x)], [{ found: null, why: 'clock' }, []]);
  assert.match(renderNetwork(x), /The clocks of the capture and the navigation log could not be compared/);
  for (const [i, found] of [[1590, true], [1560, false], [1601, false], [1610, false]]) {     // at 1601.1 s the shaft was already slower for a second
    ({ r, x } = await before(await shaft([order(1, '05'), order(i, '01'), order(1799, '01')]), () => {}));
    assert.equal(r.order.found, found, i);
    assert.deepEqual(signs(x), found ? ['order-before-change'] : ['change-alone']);
  }
  // A command counts as before a change only when it surely was. Within the messages around the beginning, or the doubt of the clocks, the order is not known.
  for (const [i, clock, expected] of [[1598.7, 'same', [true, undefined, true]], [1599.5, 'same', [null, 'order', true]], [1600.5, 'same', [null, 'order', true]], [1601.5, 'same', [false, undefined, false]], [1597, 0, [true, undefined, true]], [1598.5, 0, [null, 'order', true]], [1602.5, 0, [false, undefined, false]]]) {
    ({ r, x } = await before(plain, stop(i), clock));
    assert.deepEqual([r.command.found, r.command.why, Boolean(r.command.switch)], expected, `${i} ${clock}`);
    assert.deepEqual(signs(x), ['new-command', ...{ true: ['command-before-change'], null: ['near-change'], false: [] }[expected[0]]]);        // this log holds no orders, so nothing is said about them
  }
  assert.match(renderNetwork(x), /no command on the network\. Command to unit 1, register 9 of 10\.0\.0\.2, .*?, by 10\.0\.0\.1, \d s after the change began/);
  ({ r, x } = await before(await shaft([order(1, '05'), order(1599.6, '01'), order(1799, '01')]), () => {}));
  assert.deepEqual([r.order.found, r.order.why, signs(x)], [null, 'order', ['near-change']]);
  // The last command before the change is not the only one. A setting that always changes does not hide a switch, and a value sent again is said to be one.
  ({ r } = await before(plain, () => { for (let i = 1; i < 1790; i++) { if (i === 1590) n.write(BEGIN + i, k, 9, 1); n.write(BEGIN + i + 0.5, k, 8, i % 50); } }));
  assert.deepEqual([r.command.found, r.command.switch.address, r.command.others > 20], [true, 9, true]);
  ({ r, x } = await before(plain, () => { for (let i = 30; i < 1790; i += 10) n.write(BEGIN + i, k, 9, 5); }));
  assert.deepEqual([r.command.found, r.command.repeats, signs(x)], [false, 4, []]);
  assert.match(renderNetwork(x), /only commands that repeat a value, the last to unit 1, register 9 of/);
  // A button that the device resets by itself is pressed twice. The second press is a command like the first.
  const press = Buffer.from('050003ff00', 'hex');
  ({ r } = await before(plain, () => { for (const i of [300, 1595]) n.modbus(BEGIN + i, k, 1, press, press); }));
  assert.deepEqual([r.command.found, r.command.switch.table, r.command.switch.again], [true, 'coil', true]);
  // Refused first, accepted half a second later. The accepted one counts.
  ({ r } = await before(plain, () => { n.modbus(BEGIN + 1590, k, 1, Buffer.from('0600090000', 'hex'), Buffer.from('8606', 'hex')); n.write(BEGIN + 1590.5, k, 9, 0); }));
  assert.deepEqual([r.command.found, r.command.switch.state, Math.round(r.command.seconds * 2)], [true, 'done', 17]);
  // The capture has a pause inside the 30 s, or a packet there that could not be read.
  { const y = network(); let z = y.connect(BEGIN, A, B); for (let i = 1; i < 1800; i++) if (i < 1575 || i > 1597) { y.read(BEGIN + i, z, 0, [1]); if (i % 60 === 0) y.write(BEGIN + i + 0.1, z, 7, 100); } x = read(y.bytes(), BEGIN + 1700); }
  assert.deepEqual(combine(x, plain, 'same').rows.find(y => y.kind === 'rpm').command, { found: null, why: 'capture' });
  ({ r, x } = await before(plain, () => { n.send(BEGIN + 1590, k, Buffer.from('not Modbus at all')); }));
  assert.deepEqual([r.command.found, r.command.why], [null, 'unread']);
  assert.match(renderNetwork(x), /Some packets of this time could not be read, so one may be missing/);

  // A packet was lost on a quiet connection, and nobody knows when.
  ({ r, x } = await before(plain, () => { const z = n.connect(BEGIN + 5, C, B); n.read(BEGIN + 1500, z, 0, [1]); z.out += 12; n.read(BEGIN + 1680, z, 0, [1]); }));
  assert.deepEqual([r.command.found, r.command.why, signs(x)], [null, 'lost', []]);
  assert.match(renderNetwork(x), /no command on the network\. The capture missed packets, perhaps in this time; orders/);
  // The shaft slows down by half a turn each second from 1600 s on. The first clear change is seen later, and a command at 1602 s did not surely come before it.
  const slide = await log(Array.from({ length: 1800 }, (_, i) => [BEGIN + i, `ERRPM,S,1,${(i < 1600 ? 92 : 92 - 0.5 * (i - 1600)).toFixed(1)},100.0,A`]));
  for (const [i, expected] of [[1602, [null, 'order']], [1595, [true, undefined]]]) { ({ r } = await before(slide, stop(i))); assert.deepEqual([r.command.found, r.command.why], expected, i); }

  // A log that begins less than 30 s before the change does not show that there was no order. An order that is already there when it begins has an unknown time.
  const from = (rows, a, b) => rows.filter(y => y[0] >= BEGIN + a && y[0] < BEGIN + b), lines = [...Array.from({ length: 1800 }, (_, i) => [BEGIN + i, `ERRPM,S,1,${i < 1600 ? '90.0' : Math.max(0, 90 - 5 * (i - 1599)).toFixed(1)},100.0,A`]), ...Array.from({ length: 1800 }, (_, i) => [BEGIN + i + 0.3, 'HEHDT,50.0,T']), order(1, '05'), order(1588, '01'), order(1799, '01')];
  const moment = (list, extra = () => {}) => { const y = read(quiet(extra).bytes(), BEGIN + 1700); y.timeline = combineAll(y, list); return [y, y.timeline, y.timeline.rows.find(z => z.kind === 'rpm')]; };
  let t;
  [x, t, r] = moment([{ nav: await log(from(lines, 1595, 1800)), given: 'same' }]);
  assert.deepEqual([r.order.found, r.order.why, signs(x)], [null, 'log', []]);
  assert.match(renderNetwork(x), /the log does not cover all of this time/);
  assert.match(renderNetwork(x), /The navigation log does not cover 04:18:20 to 04:26:35\. A change there is not shown\./);
  // Orders that are only sent when they change: a rudder order, a lever that was moved before, in steps or later, and an order that is the only one in the log.
  const moving = (name, extra, value = i => (i < 1600 ? 90 : Math.max(0, 90 - 5 * (i - 1599)))) => log([...Array.from({ length: 1800 }, (_, i) => [BEGIN + i, name === 'rudder' ? `IIRSA,${(i < 1600 ? 0 : Math.min(20, 4 * (i - 1599))).toFixed(1)},A,,V` : `ERRPM,S,1,${value(i).toFixed(1)},100.0,A`]), ...extra.map(([i, body]) => [BEGIN + i, body])]), lever = v => `IIPRC,${v}.0,A,0.0,P,0.0,P,B,1`;
  for (const [name, extra, expected] of [['rudder', [[100, 'IIROR,0.0,A,,V,B'], [1000, 'IIROR,5.0,A,,V,B'], [1100, 'IIROR,0.0,A,,V,B'], [1595, 'IIROR,20.0,A,,V,B']], [true, 4]], ['rpm', [[100, lever(80)], [1000, lever(85)], [1100, lever(80)], [1595, lever(0)]], [true, 4]],
    ['rpm', [[1595, lever(0)]], [true, 4]], ['rpm', [[1000, lever(80)], [1598, lever(60)], [1599, lever(40)], [1600, lever(20)], [1601, lever(0)]], [null, -2]], ['rpm', [[1000, lever(80)], [1640, lever(0)]], [false, undefined]]]) {
    const y = read(quiet().bytes(), BEGIN + 1700); y.timeline = combine(y, await moving(name, extra), 'same');
    r = y.timeline.rows.find(z => z.kind === name).order;
    assert.deepEqual([r.found, r.seconds], expected, extra.length);
  }
  // The stop lies exactly between two logs that share a clock.
  { const cutAt = async (a, b) => log(Array.from({ length: b - a }, (_, i) => [BEGIN + a + i, `ERRPM,S,1,${a + i < 1600 ? '90.0' : '0.0'},100.0,A`])), y = moment([{ nav: await cutAt(0, 1600), given: 'same' }, { nav: await cutAt(1600, 1800), given: 'same' }]);
    assert.deepEqual([y[1].logs.length, y[2]?.text], [2, '90.0 rpm → 0.0 rpm']);
    assert.match(renderNetwork(y[0]), /does not cover 04:26:39 to 04:29:59\. What only this log records is not shown there\./);
    assert.equal(moment([{ nav: await cutAt(0, 1600) }, { nav: await cutAt(1600, 1800), given: 'same' }])[2], undefined); }
  // The parts of one recording are read together. The order is in the first part and the change in the second, or the border is in the middle of the change.
  const part = async (a, b) => log(from(lines, a, b));
  for (const edge of [1595, 1600, 1603]) {
    const source = {}, list = [{ nav: await part(0, edge), given: 'same', source }, { nav: await part(edge, 1800), given: 'same', source }];
    for (const both of [list, [...list].reverse()]) {
      [x, t, r] = moment(both);
      assert.deepEqual([t.logs.length, t.holes.length, r.order.found, Math.round(r.order.seconds), r.text], [1, 0, true, 11, '90.0 rpm → 0.0 rpm'], edge);
      assert.deepEqual(signs(x), ['order-before-change']);
      assert.match(r.place, /line \d+ → .*line \d+/);
    }
  }
  // Two logs with other devices. The order is in one and the change in the other.
  const only = (word, rows = lines) => log(rows.filter(y => word.test(y[1])));
  let two = [{ nav: await only(/ERRPM/), given: 'same' }, { nav: await only(/HEHDT|RCETL/), given: 'same' }];
  [x, t, r] = moment(two, stop(1595));
  assert.deepEqual([t.logs.length, r.order.found, Math.round(r.order.seconds), r.command.found, t.rows.map(y => y.kind).sort()], [2, true, 11, true, ['rpm', 'telegraph-order']]);
  // Without a difference for both, the log with the shaft keeps its own clock and is not put in one order with the rest.
  two = [{ nav: await only(/ERRPM/), given: null }, { nav: await only(/HEHDT|RCETL/), given: 'same' }];
  [x, t, r] = moment(two, stop(1595));
  assert.deepEqual([t.logs.map(y => y.known), r.known, r.command, r.order.why, t.rows.map(y => y.known)], [[false, true], false, { found: null, why: 'clock' }, 'clock', [true, false]]);
  { const page = renderNetwork(x), [common, alone] = [page.indexOf('<h2>On one time line'), page.indexOf('<h2>By the clock of')]; assert.ok(common > 0 && alone > common && page.indexOf('Speed of shaft 1: 90.0') > alone); }
  // The clock of one part holds for the other parts of its recording, and never for another log.
  const utc = async (label, a, b) => inspect([{ name: label, bytes: Buffer.from(Buffer.from(syntheticBridge('stranger').bytes).toString().split('\n').filter((y, i) => (label === 'ENGINE' ? / ENGINE:/ : / GPS:| GYRO:/).test(y) && +new Date(y.slice(0, 24)) >= (BEGIN + a) * 1000 && +new Date(y.slice(0, 24)) < (BEGIN + b) * 1000).join('\n')) }]);
  const engine = await utc('ENGINE', -60, 2400), gps = await utc('GPS', -60, 2400), late2 = await utc('ENGINE', 1000, 2400), first = await utc('GPS', -60, 1000), one = {};
  const kindsOf = list => { const y = read(stranger, at); y.timeline = combineAll(y, list); return y; };
  assert.deepEqual(kindsOf([{ nav: engine }, { nav: gps }]).timeline.logs.map(y => y.clock.kind).sort(), ['unknown', 'utc']);
  x = kindsOf([{ nav: first, source: one }, { nav: late2, source: one }]);
  assert.deepEqual([x.timeline.clock.kind, x.timeline.clock.carried], ['utc', true]);
  assert.match(renderNetwork(x), /the log through its position messages in another part of the same recording/);
  x = kindsOf([{ nav: engine }, { nav: gps }]);
  assert.match(renderNetwork(x), /could not be compared\. The order between the two recordings is not known\. This holds for ENGINE\./);
  assert.match(renderNetwork(x), /<h2>The logs<\/h2>.*?ENGINE.*?Not known/s);
  assert.equal((renderNetwork(x).match(/Navigation log/g) ?? []).length, 2);              // both are named with their digest

  // A log that ends early, or that has a hole. The page says which part of the time it does not show.
  [x, t] = moment([{ nav: await log(from(lines, 0, 1550)), given: 'same' }]);
  assert.deepEqual([t.rows.length, t.holes.map(h => [Math.round(h.from - BEGIN), Math.round(h.to - BEGIN)])], [0, [[1549, 1799]]]);
  assert.match(renderNetwork(x), /The navigation log does not cover 04:25:49 to 04:29:59\. A change there is not shown\./);
  [x, t] = moment([{ nav: await log([...from(lines, 0, 1400), ...from(lines, 1650, 1800)]), given: 'same' }]);
  assert.match(renderNetwork(x), /does not cover 04:23:19 to 04:27:30/);
  // The shaft speed is recorded for the last time before the event, while the log goes on.
  [x, t] = moment([{ nav: await log(lines.filter(y => !y[1].startsWith('ERRPM') || y[0] < BEGIN + 1590)), given: 'same' }]);
  assert.match(renderNetwork(x), /Speed of shaft 1.*? is not recorded after 04:26:29, although the log goes on/);
  // A log of another time, and changes that the capture does not cover.
  ({ x } = await before(await shaft([], 900), () => {}));
  assert.equal(x.timeline.covered, false);
  assert.match(renderNetwork(x), /The navigation log does not cover this time/);
  assert.doesNotMatch(renderNetwork(x), /On one time line/);
  n = network(); k = n.connect(BEGIN + 1590, A, B); for (let i = 1591; i < 1800; i++) n.read(BEGIN + i, k, 0, [1]);
  assert.deepEqual(combine(read(n.bytes(), null), plain, 'same').rows.find(y => y.kind === 'rpm').command, { found: null, why: 'capture' });
  assert.equal(combine(read(quiet().bytes(), BEGIN + 700), plain, 'same').rows.length, 0);          // the change is far from this moment

  // Signs count only around the event, and an alarm or a command only before it.
  x = read(fault, STOP - 60, SHIP); x.timeline = combine(x, nav.fault);
  assert.deepEqual([x.timeline.rows.some(y => y.kind === 'alarm'), signs(x)], [true, ['routine-command', 'silent-together']]);
  assert.deepEqual(signs(read(quiet(() => n.write(BEGIN + 1750, k, 9, 1)).bytes(), BEGIN + 1700)), []);
  const base = read(quiet().bytes(), BEGIN + 1700), p = i => ({ t: BEGIN + i }), kinds = i => signs({ ...base, cuts: [p(i)], silences: [{ from: BEGIN + i, devices: [{ address: B }] }], floods: [{ first: p(i), last: p(i + 5) }], scans: [{ client: C, first: p(i), last: p(i + 5) }], doubles: [{ address: B, macs: [{ first: p(1) }, { first: p(i) }] }] });
  assert.deepEqual([kinds(400), kinds(1650), kinds(2100)], [[], ['silent', 'flood', 'scan', 'double', 'cut'], []]);

  // Every change of a switch is on the line, but not values that always change and pulses.
  const switches = extra => read(quiet(extra).bytes(), BEGIN + 1700).switches.map(y => [y.address, y.value[0]]);
  assert.deepEqual(switches(() => {}), []);
  const again = i => () => { n.write(BEGIN + 100, k, 9, 5); n.write(BEGIN + 200, k, 9, 6); n.read(BEGIN + 1599, k, 9, [i]); n.write(BEGIN + 1600, k, 9, 5); };
  assert.deepEqual([switches(again(5)), switches(again(6))], [[], [[9, 5]]]);                                                  // it had this value already, or not
  assert.deepEqual(switches(() => { n.read(BEGIN + 1599, k, 9, [5]); n.write(BEGIN + 1600, k, 9, 5); }), [[9, 5]]);             // but the command is new
  assert.deepEqual(switches(() => { n.write(BEGIN + 1600, k, 9, 0); n.write(BEGIN + 1601, k, 9, 0); n.write(BEGIN + 1602, k, 9, 1); }), [[9, 0], [9, 1]]);
  assert.deepEqual(switches(() => { for (let i = 1; i < 1790; i++) n.write(BEGIN + i, k, 9, i % 2); }), []);
  assert.deepEqual(switches(() => { for (let i = 1; i < 1790; i++) n.write(BEGIN + i, k, 9, i % 50); }), []);
  assert.deepEqual(switches(() => { for (let i = 1600; i < 1690; i++) n.write(BEGIN + i, k, 9, i % 50); }).length, 1);      // new here, so its beginning is shown

  // The command line.
  const files = { capture: join(folder, 'a.pcap'), log: join(folder, 'a.log'), ship: join(folder, 'ship.txt'), out: join(folder, 'a.html') };
  writeFileSync(files.capture, stranger); writeFileSync(files.log, syntheticBridge('stranger').bytes); writeFileSync(files.ship, SHIP);
  execFileSync(process.execPath, ['tools/network.mjs', '--out=' + files.out, '--at=2026-01-01T04:30:05Z', '--ship=' + files.ship, '--log=' + files.log, files.capture]);
  d = inspectNetwork([files.capture], { at: ns(at), ship: readShip(SHIP) });
  d.timeline = combine(d, await inspect([{ name: 'a.log', bytes: syntheticBridge('stranger').bytes }]));
  assert.equal(readFileSync(files.out, 'utf8'), renderNetwork(d));
  // The page. It divides a log at midnight, and the order lies before and the change after this border. Two logs are also read together.
  const answers = [], self = { postMessage: y => answers.push(y) }, ask = async y => { await self.onmessage({ data: { id: 1, ...y } }); const { result, error } = answers.pop(); assert.equal(error, undefined); return result; };
  vm.runInNewContext(webEngine(), { self, crypto: webcrypto, TextDecoder, TextEncoder, Uint8Array });
  const web = async (files, clock) => { const chosen = () => files.map(([name, bytes]) => ({ name, bytes: new Uint8Array(bytes) })), first = await ask({ step: 'start', files: chosen() }), { parts } = first.ask ? await ask({ step: 'start', files: chosen(), options: { labels: first.ask.map(q => q.label), zone: '+00:00' } }) : first, y = await ask({ step: 'report', index: parts.length - 1, moment: '2026-01-02T00:00:30Z', clock }); return { parts, page: y.page, data: JSON.parse(y.data) }; };
  const NIGHT = BEGIN + 20 * 3600, day = Array.from({ length: 1440 }, (_, i) => NIGHT - 3600 + 5 * i), written = rows => rows.sort((a, b) => a[0] - b[0]).map(([u, body]) => `${new Date(u * 1000).toISOString()} ${msg(body)}`).join('\n');
  const shaft2 = day.map(u => [u, `ERRPM,S,1,${u <= NIGHT ? '92.0' : '0.0'},100.0,A`]), rest = [...day.map(u => [u + 0.5, 'HEHDT,50.0,T']), ...[[NIGHT - 3000, '05'], [NIGHT - 10, '01']].map(([u, p]) => [u, `RCETL,000000.00,O,${p},30,B,1`])];
  { const g = network(), z = g.connect(NIGHT - 1800, A, B); for (let i = 1; i < 2400; i++) { g.read(NIGHT - 1800 + i, z, 0, [1]); if (i === 1785) g.write(NIGHT - 1800 + i + 0.5, z, 9, 0); }
    const net = ['net.pcap', g.bytes()], shaftOf = y => y.data.timeline.rows.find(q => q.kind === 'rpm');
    let y = await web([['bridge.log', Buffer.from(written([...shaft2, ...rest]))], net], 'same');
    assert.deepEqual([y.parts.length, y.data.timeline.logs.length, y.data.timeline.logs[0].parts, y.data.timeline.holes.length], [3, 1, 2, 0]);
    assert.deepEqual([shaftOf(y).order.found, shaftOf(y).order.seconds, shaftOf(y).command.found, shaftOf(y).command.seconds], [true, 10, true, 14.5]);
    assert.match(y.page, /Speed of shaft 1 changed from 2026-01-02 00:00:00: 92\.0 rpm → 0\.0 rpm/);
    y = await web([['bridge.log', Buffer.from(written([...shaft2, ...rest]))], net]);          // the clocks cannot be compared, but the order is in the same recording
    assert.deepEqual([shaftOf(y).known, shaftOf(y).order.found, shaftOf(y).command.why], [false, true, 'clock']);
    y = await web([['engine.log', Buffer.from(written(shaft2))], ['wheelhouse.log', Buffer.from(written(rest))], net], 'same');      // logger files are put together by the import
    assert.deepEqual([y.data.timeline.logs.length, y.data.timeline.logs[0].files, shaftOf(y).order.found], [1, 2, true]);
    assert.match(y.page, /The 2 files of this log were read as one recording with one clock\./);
    const labelled = rows => Buffer.from(written(rows).replaceAll(' $', ' X: $'));                            // prepared logs stay two logs
    y = await web([['engine.log', labelled(shaft2)], ['wheelhouse.log', labelled(rest)], net], 'same');
    assert.deepEqual([y.data.timeline.logs.map(q => q.name).sort(), shaftOf(y).order.found, shaftOf(y).command.found], [['engine.log', 'wheelhouse.log'], true, true]);
    for (const name of ['engine.log', 'wheelhouse.log']) assert.match(y.page, new RegExp(`Navigation log: <b>${name}|<h2>The logs</h2>.*${name}`, 's')); }

  // Several logs on the command line. All are named.
  const engineLog = join(folder, 'engine.log'), text = Buffer.from(syntheticBridge('stranger').bytes).toString().split('\n'); writeFileSync(engineLog, text.filter(y => / ENGINE:/.test(y)).join('\n')); writeFileSync(files.log, text.filter(y => !/ ENGINE:/.test(y)).join('\n'));
  d = JSON.parse(execFileSync(process.execPath, ['tools/network.mjs', '--json', '--at=2026-01-01T04:30:05Z', '--clock=7.2', '--log=' + files.log, '--log=' + engineLog, files.capture], { encoding: 'utf8', maxBuffer: 1 << 28 }));
  assert.deepEqual([d.timeline.logs.map(y => y.name).sort(), d.timeline.rows.some(y => y.kind === 'rpm'), d.timeline.files.length], [['a.log', 'engine.log'], true, 2]);
  assert.equal(execFileSync(process.execPath, ['tools/network.mjs', '--list', files.capture], { encoding: 'utf8' }), empty);
  for (const wrong of [['--json', '--clock=same'], ['--json', '--list'], ['--json', '--ship=' + files.log], ['--json', '--log=' + files.ship]]) assert.equal(spawnSync(process.execPath, ['tools/network.mjs', ...wrong, files.capture]).status, 1);
} finally { rmSync(folder, { recursive: true }); }
console.log('Time line: list of the ship, senders and work, time servers, clocks, orders and commands before a change, signs and refusals pass.');
