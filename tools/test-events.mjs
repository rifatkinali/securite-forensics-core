// Check the list of changes on synthetic messages with known events. Usage: node tools/test-events.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { capture, msg } from '../core/tests/support.mjs';
import { ACCIDENT, syntheticAccident } from '../examples/accident.mjs';
import { importCaptures } from './capture.mjs';
import { movements, readMessage, readMoment } from './events.mjs';
import { inspect } from './report.mjs';
import { render } from './report-page.mjs';

const START = Date.UTC(2026, 0, 1, 3), seconds = ns => (Number(BigInt(ns) / 1000000n) - START) / 1000, near = (a, b, by = 0.6) => assert.ok(Math.abs(a - b) <= by, `${a} is not near ${b}`);
const log = rows => ({ name: 'a.log', bytes: new TextEncoder().encode(rows.sort((a, b) => a[0] - b[0]).map(([t, label, body]) => `${new Date(START + Math.round(t * 1000)).toISOString()} ${label}: ${msg(body)}`).join('\n')) });
const series = (from, to, step, row) => Array.from({ length: Math.round((to - from) / step) }, (_, i) => [from + i * step, ...row(from + i * step)]);
const read = async (rows, at = null) => { const data = await inspect([log(rows)], { at: at === null ? null : BigInt(START + at * 1000) * 1000000n }); return { ...data.changes, data, page: render(data) }; };
const brief = list => list.map(c => [c.what, c.from?.v ?? null, c.to.v]);

// Fields and signs of every message.
const fields = body => readMessage(body.slice(2, 5), body.split(','));
assert.deepEqual(fields('AGRSA,-12.5,A,3.0,A'), [['rudder', '', -12.5, '°'], ['rudder', 'port', 3, '°']]);
assert.deepEqual(fields('AGRSA,12.5,V,,V'), []);
assert.deepEqual(fields('AGRSA,95,A,,V'), []);
assert.deepEqual(fields('AGROR,7,A,,V,B'), [['rudder-order', '', 7, '°']]);
assert.deepEqual(fields('AGHTD,V,12.0,L,S,N,35.0,10.0,,,45.0,,,T,A,V,A,46.0'),
  [['override', '', 'V', ''], ['steering', '', 'S', ''], ['rudder-order', '', -12, '°'], ['course', '', 45, '°'], ['rudder-limit', '', 'A', ''], ['heading-limit', '', 'V', ''], ['track-limit', '', 'A', '']]);
assert.deepEqual(fields('AGHTD,V,12.0,L,S'), []);
assert.deepEqual(fields('RCETL,,O,13,20,B,2'), [['telegraph-order', '2', '13', ''], ['sub-order', '2', '20', '']]);
assert.deepEqual(fields('RCETL,,A,09,30,B,1'), [['sub-answer', '1', '30', '']]);
assert.deepEqual(fields('ERRPM,E,2,-40.5,-80,A'), [['rpm', 'engine 2', -40.5, ' rpm'], ['pitch', 'engine 2', -80, '%']]);
assert.deepEqual(fields('ERRPM,S,1,40.5,80,V'), []);
assert.deepEqual(fields('RCPRC,-50,A,40,R,,V,B,1'), [['lever', '1', -50, '%']]);
assert.deepEqual(fields('RCTRC,1,55,P,-30,D,,B,R'), [['thruster-order', '1 speed', 55, '%'], ['thruster-order', '1 pitch', -30, '°']]);
assert.deepEqual(fields('RCTRD,2,310,R,,V,'), [['thruster', '2 speed', 310, ' rpm']]);
assert.deepEqual(fields('SDALR,010203,007,A,V,SHALLOW'), [['alarm', '007', 'AV', '']]);
assert.deepEqual(fields('EIALF,1,1,6,010746.90,B,W,A,FEC,30403,51,1,0,Lost depth'), [['alert', 'FEC.30403.51', 'A', '']]);
assert.deepEqual(fields('EIALF,2,2,6,,,,,FEC,30403,51,1,0,More text'), []);
assert.deepEqual(fields('EIALF,2,2,6,,B,W,A,FEC,30403,51,1,0,More text'), []);

// Measured values: small movements are left out, a peak gives two changes, 359 and 1 degree are neighbours.
const line = values => values.map((v, i) => ({ t: i, v })), rule = { step: 5, same: 1, hold: 5 };
const at = (values, circular) => movements(line(values), rule, circular);
assert.deepEqual(at([0, 1, -1, 2, 4, 1, 0, 4.9, 0]), []);
assert.deepEqual(at([0, 0, 0, 4, 8, 12, 12, 12, 12, 12, 12, 12]), [[2, 5]]);
assert.deepEqual(at([0, 0, 0, 12, 0, 0, 0, 0, 0, 0, 0]), [[2, 3], [3, 4]]);
assert.deepEqual(at([358, 359, 1, 2, 359, 358, 1, 359], true), []);
assert.deepEqual(at([356, 356, 356, 359, 2, 6, 6, 6, 6, 6, 6, 6], true), [[2, 5]]);
assert.deepEqual(at([0, 0, 0, 10, 10, 10, 10, 10, 10, 10, 20, 20, 20, 20, 20, 20]), [[2, 3], [9, 10]]);     // two orders in a row
assert.deepEqual(at(Array.from({ length: 200 }, (_, i) => i / 20)).length > 0, true);                       // a slow drift is not lost

// The accident of the example. All times are known.
const accident = syntheticAccident(), data = await inspect([accident], { at: BigInt(START + ACCIDENT.aground * 1000) * 1000000n }), page = render(data);
const list = what => data.changes.list.filter(c => c.what === what), times = c => [seconds(c.from.ns), seconds(c.to.ns)];
assert.deepEqual(brief(list('steering')), [['steering', 'T', 'M']]);
near(seconds(list('steering')[0].to.ns), 1430.4);
assert.equal(list('rudder-order').length, 2);
near(times(list('rudder-order')[0])[1], 1436.4);
assert.equal(list('rudder-order')[0].to.v, 20);
near(list('rudder-order')[0].answer.seconds, 1, 0.1);
near(times(list('rudder')[0])[0], 1436.5, 1.1);
near(times(list('rudder')[0])[1], 1441.5, 1.1);
near(times(list('heading')[0])[0], 1440, 5);
near(times(list('heading')[0])[1], 1500, 5);
near(times(list('speed')[0])[0], ACCIDENT.aground, 1.5);
near(times(list('speed')[0])[1], ACCIDENT.aground + 25, 2);
assert.deepEqual(brief(list('telegraph-order')), [['telegraph-order', '05', '03'], ['telegraph-order', '03', '00']]);
assert.deepEqual(list('telegraph-order').map(c => Math.round(c.answer.seconds)), [4, 3]);
assert.deepEqual(brief(list('alarm')), [['alarm', null, 'AV'], ['alarm', 'AV', 'AA'], ['alarm', 'AA', 'VA']]);
assert.deepEqual(list('rpm').map(c => c.to.v), [60, 0]);
const text = new TextDecoder().decode(accident.bytes).split('\n');
for (const c of data.changes.list) for (const p of [c.from, c.to, c.answer].filter(p => p?.ref)) assert.equal(BigInt(Date.parse(text[p.ref.line - 1].slice(0, 24))) * 1000000n, BigInt(p.ns));
// The state at the moment is the last message before it.
const state = what => data.moment.state.find(s => data.changes.quantities[s.id - 1].what === what);
assert.deepEqual([state('speed').v, state('rudder').v, state('steering').v, state('telegraph-order').v, state('alarm').v], [12.4, 20, 'M', '03', 'AA']);
assert.ok(data.moment.state.every(s => BigInt(s.ns) <= BigInt(data.moment.at)));
assert.deepEqual([data.moment.from, data.moment.to].map(seconds), [900, 1800]);
for (const words of [/At 03:25:00 the last messages gave a speed of 12\.4 kn, a heading of \d+\.\d°, a rudder angle of 20\.0° starboard\./, /Rudder order<.*?20\.0° starboard\. The rudder followed after 1\.0 s/s,
  /navigation full ahead → half ahead\. The answer followed after 4\.0 s/, /track control → manual/, /DEPTH BELOW LIMIT&#8221;: active, not acknowledged, first seen|DEPTH BELOW LIMIT”: active, not acknowledged, first seen/]) assert.match(page, words);
assert.ok(page.indexOf('The minutes around it') < page.indexOf('What was recorded'));

// A rudder that does not follow, one that is already there, and a recording that ends too early.
const steer = (order, rudder, end = 200) => [...series(0, end, 1, t => ['S', `AGROR,${order(t)},A,,V,B`]), ...series(0.3, end, 1, t => ['S', `AGRSA,${rudder(t)},A,,V`])];
let r = await read(steer(t => (t < 100 ? 0 : -15), () => 0));
assert.deepEqual(r.list.map(c => c.answer), [{ seconds: null, by: 2 }]);
assert.match(r.page, /15\.0° port\. The rudder did not follow within 30 s/);
assert.equal((await read(steer(t => (t < 100 ? 0 : -15), () => 0, 110))).list[0].answer, undefined);
assert.equal((await read(steer(t => (t < 100 ? 0 : 15), () => 15))).list[0].answer, undefined);
r = await read(steer(t => (t < 100 ? 0 : 15), t => (t < 112 ? 0 : 15)));
near(r.list.find(c => c.what === 'rudder-order').answer.seconds, 12.3, 0.1);
assert.equal((await read(steer(t => (t < 100 ? 0 : 15), t => (t < 100 ? 0 : -15)))).list.find(c => c.what === 'rudder-order').answer.seconds, null);      // the wrong way
r = await read([...series(0, 200, 5, t => ['E', `RCETL,,O,${t < 100 ? '03' : '00'},30,B,1`]), ...series(1, 201, 5, () => ['E', 'RCETL,,A,03,30,B,1'])]);
assert.deepEqual([brief(r.list), r.list[0].answer.seconds], [[['telegraph-order', '03', '00']], null]);

// The same answer from an earlier order does not count.
r = await read([...series(0, 200, 5, t => ['E', `RCETL,,O,${t < 50 || t >= 100 ? '00' : '03'},30,B,1`]), ...series(1, 201, 5, t => ['E', `RCETL,,A,${t < 50 || t >= 110 ? '00' : '03'},30,B,1`])]);
assert.deepEqual(r.list.filter(c => c.what === 'telegraph-order').map(c => c.answer.seconds), [1, 11]);

// A turn of 10 degrees a minute begins where the course was left. A slower one is listed in steps and not lost.
const swing = rate => read(series(0, 900, 1, t => ['G', `HEHDT,${(90 + Math.max(0, Math.min(40, (t - 300) * rate / 60))).toFixed(1)},T`]));
r = await swing(10);
assert.equal(r.list.length, 1);
near(seconds(r.list[0].from.ns), 300, 15);
near(seconds(r.list[0].to.ns), 540, 15);
r = await swing(5);
assert.equal(r.list.length, 4);
assert.ok(r.list[0].from.v < 93 && r.list[3].to.v > 127);

// A pause inside a change is named, waves do not count as changes of speed, and an idle alarm device is not an event.
r = await read([...series(0, 60, 1, () => ['S', 'AGRSA,0.0,A,,V']), ...series(100, 160, 1, () => ['S', 'AGRSA,10.0,A,,V'])]);
near(r.list[0].gap, 41, 0.1);
assert.match(r.page, /No message for 41 s in between/);
const rmc = v => ['G', `GPRMC,030000,A,4000.0000,N,02900.0000,E,${v.toFixed(1)},45.0,010126,,,A`];
assert.deepEqual((await read(series(0, 900, 1, t => rmc(8 + (t % 9 === 0 ? 3 : 0) - (t % 11 === 0 ? 3 : 0))))).list, []);
assert.deepEqual((await read(series(0, 100, 10, () => ['A', 'AIALR,,,V,V,']))).list, []);
r = await read(series(0, 100, 10, t => ['A', `EIALF,1,1,1,,B,${t < 50 ? 'W' : 'A'},${t < 50 ? 'V' : 'A'},FEC,1,2,1,0,Lost <b>GPS</b>`]), 60);
assert.deepEqual(brief(r.list), [['alert', null, 'V'], ['alert', 'V', 'A']]);
assert.ok(!r.page.includes('<b>GPS</b>') && r.page.includes('V, not acknowledged'));
r = await read(series(0, 20, 1, () => ['S', 'AGRSA,,V,,V']));
assert.deepEqual([r.unusable, r.quantities.length], [20, 0]);

// Packets, times and refusals.
const packets = await inspect([{ name: 'a.pcap', bytes: capture(...Array.from({ length: 40 }, (_, i) => [1767236400 + i, 0, 1, msg(`AGRSA,${i < 20 ? 0 : 12},A,,V`) + '\r\n'])) }]);
assert.deepEqual(packets.changes.list.map(c => [c.from.ref.packet, c.to.ref.packet, seconds(c.to.ns)]), [[20, 21, 20]]);
assert.equal(readMoment('2026-01-01T06:25:00+03:00'), BigInt(START + 1500000) * 1000000n);
assert.equal(readMoment('2026-01-01 03:25Z'), BigInt(START + 1500000) * 1000000n);
for (const bad of ['2026-01-01T03:25:00', '03:25', 'x']) assert.throws(() => readMoment(bad), /Write the time/);
await assert.rejects(() => read(steer(() => 0, () => 0), 5000), /outside the recording/);
const folder = mkdtempSync(join(tmpdir(), 'securite-events-'));
try {
  writeFileSync(join(folder, 'a.pcap'), capture(...Array.from({ length: 40 }, (_, i) => [1767236400 + i, 0, 1, msg('AGRSA,1.0,A,,V') + '\r\n'])));
  for (const text of [true, false]) assert.equal(importCaptures({ output: join(folder, 'out' + text), files: [join(folder, 'a.pcap')], text }).sources[0].kept, 40);
  const file = join(folder, 'a.log'), out = join(folder, 'a.html');
  writeFileSync(file, accident.bytes);
  execFileSync(process.execPath, ['tools/report.mjs', '--out=' + out, '--at=2026-01-01T06:25:00+03:00', file]);
  assert.equal(readFileSync(out, 'utf8'), render(await inspect([{ name: 'a.log', bytes: accident.bytes }], { at: readMoment('2026-01-01T03:25:00Z') })));
  assert.equal(spawnSync(process.execPath, ['tools/report.mjs', '--json', '--at=2027-01-01T00:00:00Z', file]).status, 1);
} finally { rmSync(folder, { recursive: true }); }
console.log('Changes: fields, movements, orders and answers, alarms, the minutes around a moment, waves, pauses and refusals pass.');
