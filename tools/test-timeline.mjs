// Check the list of the ship and the common time line on synthetic recordings. Usage: node tools/test-timeline.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AHEAD, BEGIN, SHIP, STOP, network, syntheticBridge, syntheticNetwork } from '../examples/control.mjs';
import { inspectNetwork, ntpDifference } from './network.mjs';
import { renderNetwork } from './network-page.mjs';
import { inspect } from './report.mjs';
import { readShip, shipTemplate } from './ship.mjs';
import { SIGNS, combine, readClock, signsOf } from './timeline.mjs';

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
  assert.deepEqual([row.command.found, row.command.close, row.command.switch.client, row.command.switch.address, row.order.found], [true, true, '10.10.0.77', 1, false]);
  assert.match(renderNetwork(d), /Speed of shaft 1 changed from 04:30:01: .*?command to Propulsion on or off \(1 = on, 0 = off\), 1 → 0, by 10\.10\.0\.77, at about the same time; no order recorded\./);
  assert.deepEqual(signs(d), ['unlisted', 'command-before-change', 'scan']);
  assert.match(renderNetwork(d), /The log was moved by 7\.0 s\./);
  row = combine(read(console_, at), nav.stranger).rows.find(r => r.kind === 'rpm').command;
  assert.deepEqual([row.found, row.switch.client, row.switch.was, row.switch.value], [true, '10.10.0.2', [1], [0]]);
  d = line(fault, 'fault');
  row = d.timeline.rows.find(r => r.kind === 'rpm');
  assert.deepEqual([row.command, row.order], [{ found: false }, { found: false }]);
  assert.deepEqual(signs(d), ['change-alone', 'alarm', 'silent-together']);
  assert.match(renderNetwork(d), /no command on the network; no order recorded/);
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
  assert.deepEqual([r.command.found, Math.round(r.command.seconds), r.command.close, r.order], [true, 4, false, { found: null }]);
  assert.match(renderNetwork(x), /register 9.*?, 4 s before; orders are not in the log/);
  assert.equal((await before(plain, stop(1568))).r.command.found, false);           // more than 30 s before
  assert.equal((await before(plain, stop(1570))).r.command.found, true);
  assert.equal((await before(plain, stop(1604))).r.command.found, false);           // after the change began
  assert.equal((await before(plain, stop(1568), 0)).r.command.found, true);         // within the doubt of the clocks
  assert.equal((await before(plain, () => n.modbus(BEGIN + 1595, k, 1, Buffer.from('0600090005', 'hex'), Buffer.from('8602', 'hex')))).r.command.found, false);   // refused
  ({ r, x } = await before(plain, () => {}, null));
  assert.deepEqual([r.command, signs(x)], [{ found: null, why: 'clock' }, []]);
  assert.match(renderNetwork(x), /The clocks of the capture and the navigation log could not be compared/);
  for (const [i, found] of [[1590, true], [1560, false], [1601, true], [1610, false]]) {
    ({ r, x } = await before(await shaft([order(1, '05'), order(i, '01'), order(1799, '01')]), () => {}));
    assert.equal(r.order.found, found, i);
    assert.deepEqual(signs(x), found ? ['order-before-change'] : ['change-alone']);
  }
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
  assert.deepEqual([x.timeline.rows.some(y => y.kind === 'alarm'), signs(x)], [true, ['change-alone', 'silent-together']]);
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
  assert.equal(execFileSync(process.execPath, ['tools/network.mjs', '--list', files.capture], { encoding: 'utf8' }), empty);
  for (const wrong of [['--json', '--clock=same'], ['--json', '--list'], ['--json', '--ship=' + files.log], ['--json', '--log=' + files.ship]]) assert.equal(spawnSync(process.execPath, ['tools/network.mjs', ...wrong, files.capture]).status, 1);
} finally { rmSync(folder, { recursive: true }); }
console.log('Time line: list of the ship, senders and work, time servers, clocks, orders and commands before a change, signs and refusals pass.');
