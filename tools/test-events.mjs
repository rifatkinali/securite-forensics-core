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

const fields = body => readMessage(body.slice(2, 5), body.split(','));
// One wrong message of the shaft does not hide the changes after it.
{
  const shaft = v => series(0, 900, 1, t => ['E', `ERRPM,S,1,${(t === 100 ? v : t < 400 ? 92 : t < 700 ? 46 : 0).toFixed(1)},100.0,A`]), steps = async v => (await read(shaft(v))).list.map(c => [c.from.v, c.to.v]);
  assert.deepEqual(await steps(92), [[92, 46], [46, 0]]);
  assert.deepEqual(await steps(9999.9), [[92, 9999.9], [9999.9, 92], [92, 46], [46, 0]]);
}
// Another alarm under a blank number, a new text under the same number and a higher priority are changes. A number in the text is not.
{
  const alarm = (from, to, body) => series(from, to, 10, () => ['A', body]);
  assert.deepEqual(brief((await read([...alarm(0, 100, 'VRALR,030000,,A,V,BILGE'), ...alarm(100, 200, 'VRALR,030000,,A,V,FIRE')])).list), [['alarm', null, 'AV'], ['alarm', null, 'AV']]);
  let r = await read([...alarm(0, 100, 'VRALR,030000,007,A,V,DEPTH 3.1 M'), ...alarm(100, 200, 'VRALR,030000,007,A,V,DEPTH 2.9 M'), ...alarm(200, 300, 'VRALR,030000,007,A,V,FIRE')]);
  assert.deepEqual(brief(r.list), [['alarm', null, 'AV'], ['alarm', 'AV', 'AV']]);
  assert.match(r.page, /“FIRE”: active, not acknowledged, before: “DEPTH 2\.9 M”/);
  r = await read([...alarm(0, 100, 'IIALF,1,1,0,030000,A,C,V,,3001,1,1,0,LOST'), ...alarm(100, 200, 'IIALF,1,1,0,030000,A,E,V,,3001,1,1,0,LOST')]);
  assert.deepEqual([r.list.length, r.list.at(-1).from.priority, r.list.at(-1).to.priority], [2, 'C', 'E']);
}
// An alarm that is sent only when it changes belongs to the moment of the change, not to all the time before it.
{
  const r = await read([...series(0, 9000, 5, () => ['G', 'HEHDT,90.0,T']), [60, 'S', 'SDALR,030100,003,A,V,DEPTH'], [8000, 'S', 'SDALR,050000,003,V,V,DEPTH']], 3600);
  assert.match(r.page, /No change above the limits and no interruption was found in these minutes/);
}
// A wrong checksum or an invalid status never becomes a value.
{
  const wrong = log(series(0, 60, 1, () => ['X', 'AGRSA,20.0,A,,V'])), text = new TextDecoder().decode(wrong.bytes).replace(/20\.0/g, '21.0');
  assert.deepEqual((await inspect([{ ...wrong, bytes: new TextEncoder().encode(text) }])).changes.quantities, []);
  assert.deepEqual(fields('RCPRC,-50,V,40,R,,V,B,1'), []);
}

// Fields and signs of every message.
assert.deepEqual(fields('AGRSA,-12.5,A,3.0,A'), [['rudder', '', -12.5, '°'], ['rudder', 'port', 3, '°']]);
assert.deepEqual(fields('AGRSA,12.5,V,,V'), []);
assert.deepEqual(fields('AGRSA,95,A,,V'), []);
assert.deepEqual(fields('AGROR,7,A,,V,B'), [['rudder-order', '', 7, '°']]);
assert.deepEqual(fields('AGHTD,V,12.0,L,S,N,35.0,10.0,,,45.0,,,T,A,V,A,46.0'),
  [['override', '', 'V', ''], ['steering', '', 'S', ''], ['rudder-order', '', -12, '°'], ['course', '', 45, '°'], ['rudder-limit', '', 'A', ''], ['heading-limit', '', 'V', ''], ['track-limit', '', 'A', ''], ['letter', '', 'T', '']]);
assert.deepEqual(fields('AGHTD,V,0.0,,S,N,,,,,,,,,,,,').slice(2), [['rudder-order', '', 0, '°']]);         // zero needs no side
assert.deepEqual(fields('RCTRD,2,50,P,,V,180.0'), [['thruster', '2 speed', 50, '%'], ['field', '2', 180, '']]);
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
r = await read(steer(t => (t < 100 ? 0 : -15), () => 0, 110));
assert.equal(r.list[0].answer.unknown, 'end');
near(r.list[0].answer.after, 9.3, 0.1);
assert.match(r.page, /It is not known whether the rudder followed within 30 s\. The recording ends 9\.3 s after the order/);
assert.equal((await read(steer(t => (t < 100 ? 0 : 15), () => 15))).list[0].answer, undefined);
r = await read(steer(t => (t < 100 ? 0 : 15), t => (t < 112 ? 0 : 15)));
near(r.list.find(c => c.what === 'rudder-order').answer.seconds, 12.3, 0.1);
assert.equal((await read(steer(t => (t < 100 ? 0 : 15), t => (t < 100 ? 0 : -15)))).list.find(c => c.what === 'rudder-order').answer.seconds, null);      // the wrong way
r = await read([...series(0, 200, 5, t => ['E', `RCETL,,O,${t < 100 ? '03' : '00'},30,B,1`]), ...series(1, 201, 5, () => ['E', 'RCETL,,A,03,30,B,1'])]);
assert.deepEqual([brief(r.list), r.list[0].answer.seconds], [[['telegraph-order', '03', '00']], null]);

// The same answer from an earlier order does not count.
r = await read([...series(0, 200, 5, t => ['E', `RCETL,,O,${t < 50 || t >= 100 ? '00' : '03'},30,B,1`]), ...series(1, 201, 5, t => ['E', `RCETL,,A,${t < 50 || t >= 110 ? '00' : '03'},30,B,1`])]);
assert.deepEqual(r.list.filter(c => c.what === 'telegraph-order').map(c => c.answer.seconds), [1, 11]);

// 30 s of messages are needed before the page says that nothing followed. A pause that hides the moment is named.
const orderRow = r => r.list.find(c => /^(rudder|telegraph)-order$/.test(c.what)), rudderAt = (move, hide = () => false) => [...series(0, 200, 1, t => ['S', `AGROR,${t < 100 ? 0 : 20},A,,V,B`]), ...series(0.3, 200, 1, t => ['S', `AGRSA,${t < move ? 0 : 20},A,,V`]).filter(([t]) => !hide(t))];
r = await read(rudderAt(105, t => t > 102 && t < 140));
assert.deepEqual([orderRow(r).answer.unknown, orderRow(r).answer.then, orderRow(r).answer.seconds], ['gap', true, undefined]);
assert.match(r.page, /not known whether the rudder followed within 30 s\. It has no message between 1\.3 s and 40\.3 s after the order\. The next one shows it/);
assert.doesNotMatch(r.page, /did not follow/);
r = await read(rudderAt(105, t => t > 102 && t < 120));
near(orderRow(r).answer.since, 1.3, 0.05);
assert.match(r.page, /The rudder followed between 1\.3 s and 20\.3 s after the order, with no message in between/);
assert.equal(orderRow(await read(rudderAt(105, t => t > 80 && t < 101))).answer.unknown, 'before');
assert.match((await read(series(0, 200, 1, t => ['S', `AGROR,${t < 100 ? 0 : 20},A,,V,B`]))).page, /The recording holds no valid angle of this rudder/);
const etl = (order, reply, end = 400, step = 1) => [...series(0, end, 1, () => ['H', 'HEHDT,90.0,T']), ...series(0, end, step, t => ['E', `RCETL,,O,${order(t)},,B,1`]), ...series(0.4, end, step, t => ['E', `RCETL,,A,${reply(t)},,B,1`])];
r = await read(etl(t => (t < 300 ? '03' : '14'), () => '03', 305));
assert.deepEqual([r.list.length, orderRow(r).answer.unknown], [1, 'end']);
assert.match(r.page, /It is not known whether the answer followed within 30 s\. The recording ends 4\.4 s after the order/);
assert.equal(orderRow(await read(etl(t => (t < 300 ? '03' : '14'), () => '03'))).answer.seconds, null);
r = await read(etl(t => (t < 300 ? '03' : '14'), () => '03').filter(([t, , body]) => !body.startsWith('RCETL,,A') || t < 305));
assert.match(r.page, /It has no message later than 4\.4 s after the order/);
r = await read([...etl(t => (t < 300 ? '03' : '00'), t => (t < 300 ? '03' : '00'), 600, 60).filter(([t]) => t !== 300.4)]);          // a slow sender, one answer is lost
assert.deepEqual([orderRow(r).answer.unknown, orderRow(r).answer.then], ['gap', true]);

// An order that is replaced before an answer is not judged. The last one is.
const lever = t => (t < 200 ? '03' : t < 202 ? '00' : t < 206 ? '13' : '14');
r = await read(etl(lever, t => (t < 209 ? '03' : '14')));
assert.deepEqual(r.list.filter(c => c.what === 'telegraph-order').map(c => c.answer.replaced ?? c.answer.seconds), [2, 4, 3.4]);
assert.match(r.page, /half ahead → stop\. Replaced by a new order after 2\.0 s, so this one is not judged/);
assert.doesNotMatch(r.page, /did not follow/);
r = await read(etl(lever, t => (t < 201 ? '03' : t < 209 ? '00' : '14')));                                                           // the first one was answered in time
assert.deepEqual(r.list.filter(c => c.what === 'telegraph-order').map(c => c.answer.replaced ?? c.answer.seconds), [1.4, 4, 3.4]);
r = await read(etl(t => (t < 200 ? '03' : t < 202 ? '00' : t < 204 ? '03' : '00'), t => (t < 206 ? '03' : '00')));                      // the answer belongs to the second stop
assert.deepEqual(r.list.filter(c => c.what === 'telegraph-order').map(c => c.answer.replaced ?? c.answer.already ?? c.answer.seconds), [2, true, 2.4]);
assert.equal((await read(steer(t => (t < 100 || t >= 106 ? 0 : 20), () => 0))).list[0].answer.replaced, 6);

// The first order of a system that sends only changes. The first message of a system that repeats its state is not an event.
r = await read([...series(0, 400, 1, () => ['H', 'HEHDT,90.0,T']), [200, 'E', 'RCETL,,O,14,,B,1'], [204, 'E', 'RCETL,,A,14,,B,1']], 210);
assert.deepEqual([brief(r.list), r.list[0].answer.seconds], [[['telegraph-order', null, '14'], ['telegraph-answer', null, '14']], 4]);
assert.match(r.page, /full astern, first seen\. The answer followed after 4\.0 s/);
r = await read([...series(0, 400, 1, () => ['H', 'HEHDT,90.0,T']), ...series(25, 400, 30, () => ['E', 'RCETL,,O,03,,B,1']), ...series(40, 400, 1, () => ['A', 'AGHTD,V,0.0,R,S,N,,,,,90.0,,,T,A,A,A,90.0'])]);
assert.deepEqual(brief(r.list), [['steering', null, 'S'], ['letter', null, 'T']]);                                                      // limits and an unused override are no news

// Two rudders. Every order is compared with its own rudder.
const twins = (order, angle) => [...series(0, 200, 1, t => ['S', `AGROR,${order(t)[0]},A,${order(t)[1]},A,B`]), ...series(0.3, 200, 1, t => ['S', `AGRSA,${angle(t)[0]},A,${angle(t)[1]},A`])];
r = await read(twins(t => (t < 100 ? [0, 0] : [20, 20]), t => (t < 102 ? [0, 0] : [20, 0])), 120);
for (const words of [/Rudder order starboard<.*?The starboard rudder followed after 2\.3 s/s, /Rudder order port<\/td><td>[^<]*The port rudder did not follow within 30 s/, /a rudder angle of 20\.0° starboard on the starboard rudder, a rudder angle of 0\.0° on the port rudder/]) assert.match(r.page, words);
r = await read(twins(t => (t < 100 ? [0, 0] : [0, 20]), t => (t < 102 ? [0, 0] : [0, 20])));
assert.match(r.page, /Rudder order port<\/td><td>[^<]*The port rudder followed after 2\.3 s/);
r = await read([...series(0, 200, 1, t => ['S', `AGROR,,V,${t < 100 ? 0 : 20},A,B`]), ...series(0.3, 200, 1, () => ['S', 'AGRSA,0.0,A,,V'])]);
assert.deepEqual(r.list[0].answer, { unknown: 'none' });
// Two senders of one rudder that disagree are both named.
r = await read([...rudderAt(500), ...series(0.5, 200, 2, t => ['R2', `IIRSA,${t < 102 ? 0 : 20},A,,V`])]);
assert.deepEqual([orderRow(r).answer.seconds, orderRow(r).answer.others.map(a => a.seconds)], [2.5, [null]]);
assert.match(r.page, /The rudder \(R2 IIRSA\) followed after 2\.5 s\. The rudder \(S AGRSA\) did not follow within 30 s/);
// An order of HTD or a single order of ROR does not name a rudder. The page names the one that stays behind, also if a new order comes.
const common = (order, angle) => [...series(0, 200, 1, t => ['A', `AGHTD,V,${order(t)}.0,R,M,N,,,,,,,,,A,A,A,`]), ...series(0.3, 200, 1, t => ['S', `AGRSA,${angle(t)[0]},A,${angle(t)[1]},A`])];
r = await read(common(t => (t < 100 ? 0 : t < 110 ? 20 : 5), t => [t < 102 ? 0 : t < 112 ? 20 : 5, 0]));
assert.match(r.page, /20\.0° starboard\. The starboard rudder followed after 2\.3 s\. The port rudder had not followed by the last message before the new order</);
r = await read(common(t => (t < 100 ? 0 : 10), t => [t < 102 ? 0 : 10, 35]));                                                           // one is stuck far beyond the order
assert.match(r.page, /The starboard rudder followed after 2\.3 s\. The port rudder did not follow within 30 s/);
r = await read(common(t => (t < 100 ? 0 : 10), t => [t < 102 ? 0 : 10, 12]));
assert.match(r.page, /The starboard rudder followed after 2\.3 s\. The port rudder already stood within 5° of this before the order/);
r = await read([...series(0, 200, 1, t => ['S', `AGROR,${t < 100 ? 0 : 20},A,,V,B`]), ...series(0.3, 200, 1, t => ['S', `AGRSA,${t < 102 ? 0 : 20},A,0.0,A`])]);
assert.match(r.page, /Rudder order<\/td><td>[^<]*The starboard rudder followed after 2\.3 s\. The port rudder did not follow within 30 s/);

// A jammed rudder while the wheel is moved to and fro. No order stands for 30 s, but the page says that the rudder had not followed.
r = await read(steer(t => (t < 40 ? 0 : Math.floor(t / 20) % 2 ? 20 : -20), () => 0));
assert.deepEqual(r.list.slice(0, 7).map(c => [c.answer.replaced, c.answer.still]), Array(7).fill([20, true]));
assert.match(r.page, /so this one is not judged\. The rudder had not followed by the last message before the new order/);
r = await read(steer(t => (t < 100 ? 0 : t < 125 ? 20 : -20), () => 0).filter(([t, , body]) => body.startsWith('AGROR') || t < 105 || t > 120));      // not after a pause
assert.deepEqual([r.list[0].answer.replaced, r.list[0].answer.still], [25, undefined]);

// An order against a rudder that still moves the other way counts from where the rudder turns back.
let angle = 0;
const swung = Array.from({ length: 1001 }, (_, i) => { const t = i / 5, o = t < 102 ? 0 : t < 107 ? 35 : -35; angle += Math.max(-0.6, Math.min(0.6, o - angle)); return [t, 'R', `AGRSA,${angle.toFixed(1)},A,,V`]; });
r = await read([...series(0, 200, 0.2, t => ['S', `AGROR,${t < 99.99 ? 0 : t < 104.99 ? 35 : -35},A,,V,B`]), ...swung]);
assert.deepEqual(r.list.filter(c => c.what === 'rudder-order').map(c => c.answer.seconds), [2.2, 2.2]);
r = await read([...series(0, 200, 1, t => ['S', `AGROR,${t < 101 ? 20 : -20},A,,V,B`]), ...series(0.3, 200, 1, t => ['S', `AGRSA,${{ 100: 10, 101: 12, 102: 13, 103: 11.5, 104: 9.5, 105: 8.5 }[Math.floor(t)] ?? (t < 100 ? 8 : 8.5)},A,,V`])]);
assert.equal(orderRow(r).answer.seconds, 2.3);          // a short way too far, then back
const shaking = i => (i % 2 ? 0.6 : -0.6);                                                                                              // a jammed rudder with a noisy sensor has not turned back
assert.equal((await read(steer(t => (t < 100 ? 0 : 15), t => (t < 101 ? 0 : -10 + shaking(Math.floor(t)))))).list.find(c => c.what === 'rudder-order').answer.seconds, null);

// The size and the side of a turn. Without close messages the side is not known.
const round = degrees => read(series(0, 1100, 1, t => ['G', `HEHDT,${(((90 + Math.sign(degrees) * Math.max(0, Math.min(Math.abs(degrees), (t - 300) / 2))) % 360 + 360) % 360).toFixed(1).replace('360.0', '0.0')},T`]));
for (const degrees of [270, -270, 190, 360]) { r = await round(degrees); assert.equal(r.list.length, 1); near(r.list[0].turn, degrees, 5); }
assert.match((await round(-270)).page, /88\.0° → 18\d\.\d° \(26\d° to port\)/);
r = await read(series(0, 200, 1, t => ['G', `HEHDT,${t < 100 ? 90 : 200}.0,T`]).filter(([t]) => t < 100 || t > 130));
assert.equal(r.list[0].turn, null);
assert.match(r.page, /90\.0° → 200\.0° \(side of the turn not known\)/);

// What goes on during all of the minutes around the moment is listed as well.
r = await read(series(0, 4000, 1, t => ['G', `GPRMC,030000,A,4000.0000,N,02900.0000,E,${(t < 1000 ? 18 : t < 2400 ? 18 - (t - 1000) / 100 : 4).toFixed(1)},45.0,010126,,,A`]), 1700);
const around = page => page.slice(page.indexOf('The minutes around it'), page.indexOf('What was recorded'));
assert.match(around(r.page), /Speed over ground.*Began before these minutes and ended after them/);
r = await read([...series(0, 4000, 1, () => ['H', 'HEHDT,90.0,T']), ...series(0, 4000, 1, () => ['G', 'GPRMC,030000,A,4000.0000,N,02900.0000,E,8.0,45.0,010126,,,A']).filter(([t]) => t < 1000 || t > 2500)], 1700);
assert.match(around(r.page), /No usable message during all of these minutes, 25 min 2 s/);
assert.match(around((await read(series(0, 2000, 1, () => ['H', 'HEHDT,90.0,T']), 1000)).page), /No change above the limits and no interruption was found in these minutes/);

// Fields without a checked meaning are shown as recorded, with a remark.
r = await read(series(0, 200, 1, t => ['T', `RCTRD,2,50.0,P,,V,${t < 100 ? '0.0' : '180.0'}`]), 110);
assert.deepEqual(brief(r.list), [['field', 0, 180]]);
assert.match(r.page, /Thruster 2, field 6, probably the direction<.*0\.0 → 180\.0/);
assert.match(r.page, /was not checked against the standard/);
r = await read(series(0, 200, 1, t => ['A', `AGHTD,V,0.0,R,S,N,35.0,10.0,,,${t < 100 ? '090.0,,,T' : '084.0,,,M'},A,A,A,090.0`]));
assert.deepEqual(brief(r.list).sort(), [['course', 90, 84], ['letter', 'T', 'M']]);
assert.match(r.page, /90\.0° \(T\) → 84\.0° \(M\)\. Field 13 changed from T to M between these messages/);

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
const part = (from, to) => capture(...Array.from({ length: to - from }, (_, i) => [1767236400 + from + i, 0, 1, msg(`AGRSA,${from + i < 150 ? 0 : 20},A,,V`) + '\r\n']));
const turned = await inspect([part(100, 200), part(0, 100)].map((bytes, i) => ({ name: i + '.pcap', bytes })));                         // captures given in the wrong order
assert.deepEqual([brief(turned.changes.list), turned.silences], [[['rudder', 0, 20]], []]);
assert.equal(readMoment('2026-01-01T06:25:00+03:00'), BigInt(START + 1500000) * 1000000n);
assert.equal(readMoment('2026-01-01 03:25Z'), BigInt(START + 1500000) * 1000000n);
assert.equal(readMoment('2028-02-29T00:00:00-14:00'), BigInt(Date.UTC(2028, 1, 29, 14)) * 1000000n);
for (const bad of ['2026-01-01T03:25:00', '03:25', 'x', '2026-02-30T00:00:00Z', '2026-02-29T12:00:00+03:00', '2026-04-31T00:00Z', '2026-01-01T24:00:00Z', '2026-01-01T23:60:00Z']) assert.throws(() => readMoment(bad), /Write the time/);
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
console.log('Changes: fields, movements, orders and answers, unknown and replaced orders, two rudders, turns, alarms, the minutes around a moment, waves, pauses and refusals pass.');
