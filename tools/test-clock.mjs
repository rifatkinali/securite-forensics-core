// Check the clock check on synthetic recordings with known clock errors. Usage: node tools/test-clock.mjs
import assert from 'node:assert/strict';
import { msg } from '../core/tests/support.mjs';
import { difference, findJumps } from './clock.mjs';
import { inspect } from './report.mjs';
import { render } from './report-page.mjs';

const START = Date.UTC(2026, 0, 1, 23, 50), WEEKS = 1024 * 7 * 86400;
let seed = 7;
const random = () => (seed = seed * 48271 % 2147483647) / 2147483647;
// Messages carry the true UTC. `clock(s)` is the error of the recorder in seconds, `late(s, i)` the delay on the way.
function log(senders, { clock = () => 0, step = 1, seconds = 1200, digits = 3 } = {}) {
  const rows = [];
  for (const [label, type, { late = () => 0.2, date = 0, from = 0, to = seconds, talker = 'GP' } = {}] of senders) for (let s = from; s < to; s += step) {
    const utc = new Date(START + s * 1000), [day, time] = [new Date(+utc - date * 1000).toISOString(), utc.toISOString().slice(11, 23).replaceAll(':', '')];
    const ms = +utc + (clock(s) + late(s)) * 1000, stamp = new Date(digits ? ms : Math.floor(ms / 1000) * 1000).toISOString();
    rows.push([ms, `${stamp} ${label}: ` + msg(type === 'RMC' ? `${talker}RMC,${time},A,4000.000,N,02900.000,E,1.0,1.0,${day.slice(8, 10)}${day.slice(5, 7)}${day.slice(2, 4)},,,A`
      : `${talker}GGA,${time},4000.000,N,02900.000,E,1,08,1.0,1,M,1,M,,`)]);
  }
  return [{ name: 'clock.txt', bytes: new TextEncoder().encode(rows.sort((a, b) => a[0] - b[0]).map(r => r[1]).join('\n')) }];
}
const near = (x, y, error = 0.02) => assert.ok(Math.abs(x - y) <= error, `${x} is not ${y}`);
const check = async (...args) => { const data = await inspect(log(...args)); return { ...data.time, page: render(data) }; };

// One value. GGA has no date and can lie on either side of midnight.
const at = (...x) => Date.UTC(...x);
assert.deepEqual(difference(at(2026, 0, 2, 0, 0, 1), 'GPGGA', '235959.50,x'), { seconds: 1.5, weeks: 0 });
assert.deepEqual(difference(at(2026, 0, 1, 23, 59, 59), 'GPGGA', '000001.00,x'), { seconds: -2, weeks: 0 });
assert.deepEqual(difference(at(2026, 0, 2, 0, 0, 1), 'GPRMC', '235959.50,A,,,,,,,010126,,,A'), { seconds: 1.5, weeks: 0 });
assert.deepEqual(difference(at(2026, 0, 2, 0, 0, 1), 'GPRMC', '235959.50,A,,,,,,,020126,,,A'), { seconds: 1.5 - 86400, weeks: 0 });
assert.deepEqual(difference(at(2026, 0, 2, 0, 0, 1), 'GPRMC', '000000.00,A,,,,,,,190506,,,A'), { seconds: 1, weeks: 1 });

// A good clock across midnight, with jitter and single late messages.
const jitter = () => 0.1 + random() * 0.6 + (random() < 0.02 ? 3 : 0);
// A clock that drifts away slowly and comes back is right at both ends and for most of the time.
let r = await check([['A', 'RMC']], { step: 2, seconds: 28800, clock: s => (s < 9000 || s > 18000 ? 0 : 30 * Math.sin((s - 9000) / 9000 * Math.PI)) });
assert.deepEqual([r.reading, r.varies], ['differs', true]);
near(r.range[1], 30, 1);
assert.match(r.page, /differs from the time in the position messages by \+0\.20 s to \+(29|30)/);

r = await check([['A', 'RMC', { late: jitter }], ['B', 'GGA', { late: jitter }]]);
assert.deepEqual([r.reading, r.jumps, r.zone, r.senders.length], ['agrees', [], null, 2]);
near(r.offset, 0.4, 0.05);
for (const s of r.senders) { near(s.low, 0.13, 0.03); near(s.high, 0.68, 0.03); }
assert.match(r.page, /agrees with the time in the position messages, typically within 0\.[45] s/);
assert.match(r.page, /They were not corrected/);

// The recorder is behind, ahead, or in another time zone.
r = await check([['A', 'RMC'], ['B', 'GGA']], { clock: () => -5 });
assert.equal(r.reading, 'differs');
near(r.offset, -4.8);
assert.match(r.page, /typically 4\.8 s behind the time/);
r = await check([['A', 'RMC'], ['B', 'GGA']], { clock: () => 3 * 3600 });
assert.equal(r.zone, 3);
assert.match(r.page, /typically 3 h ahead of .*time zone may be wrong/s);
assert.equal((await check([['A', 'RMC']], { clock: () => 3 * 3600 + 700 })).zone, null);

// Whole days point to a date and not to a zone. GGA has no date and does not disagree.
for (const days of [1, 29, 365]) {
  r = await check([['A', 'RMC', { date: days * 86400 }], ['B', 'GGA']]);
  assert.deepEqual([r.reading, r.zone, r.days], ['differs', null, days]);
  assert.match(r.page, new RegExp(`close to ${days > 1 ? days + ' whole days' : 'one whole day'}\\. The date of the recorder or of the messages may be wrong\\.<`));
  assert.match(r.page, /GGA messages have no date/);
  assert.doesNotMatch(r.page, /time zone may be wrong/);
}
assert.deepEqual([(await check([['A', 'RMC']], { clock: () => 14 * 3600 })).zone, (await check([['A', 'RMC']], { clock: () => 15 * 3600 })).zone], [14, null]);
r = await check([['A', 'RMC'], ['B', 'GGA']], { clock: s => (s < 500 ? 0 : 86400) });                    // the date is set during the recording
assert.deepEqual([r.reading, r.jumps.map(j => [Math.round(j.seconds), j.of])], ['differs', [[86400, 1]]]);
const swap = Array.from({ length: 60 }, (_, s) => `${new Date(Date.UTC(2026, 4, 4, 3, 0, s)).toISOString().replace('05-04', '06-05')} A: ${msg(`GPRMC,0300${String(s).padStart(2, '0')}.00,A,4000.000,N,02900.000,E,1.0,1.0,060526,,,A`)}`);
r = await inspect([{ name: 'swap.txt', bytes: new TextEncoder().encode(swap.join('\n')) }]);
assert.deepEqual([r.time.days, r.time.swapped], [30, true]);
assert.match(render(r), /equal if the day and the month are exchanged/);
const may = Array.from({ length: 900 }, (_, s) => `${new Date(Date.UTC(2026, 4, s < 300 ? 5 : 35, 3, 0, s)).toISOString()} A: ${msg(`GPRMC,${new Date(Date.UTC(2026, 4, 5, 3, 0, s)).toISOString().slice(11, 19).replaceAll(':', '')}.00,A,4000.000,N,02900.000,E,1.0,1.0,050526,,,A`)}`);
r = await inspect([{ name: 'may.txt', bytes: new TextEncoder().encode(may.join('\n')) }]);                  // 5 May says nothing about the order of day and month
assert.deepEqual([r.time.days, r.time.swapped], [30, false]);

// A clock that drifts slowly has different values at both ends and no sudden change.
r = await check([['A', 'RMC']], { clock: s => s / 400 });
assert.deepEqual(r.jumps, []);
near(r.senders[0].start, 0.2, 0.1);
near(r.senders[0].end, 3.2, 0.1);
assert.deepEqual([r.reading, r.varies], ['differs', true]);
assert.match(r.page, /by \+0\.\d\d s to \+3\.\d\d s during the recording/);

// The recorder is set during the recording. All senders show it at the same place.
r = await check([['A', 'RMC'], ['B', 'GGA', { late: () => 0.6 }]], { clock: s => (s < 500 ? 0 : 4) });
assert.deepEqual([r.jumps.length, r.jumps[0].ids.length, r.jumps[0].of], [1, 2, 2]);
near(r.jumps[0].seconds, 4);
near(Number(BigInt(r.jumps[0].ns) / 1000000n), START + 504200, 500);
assert.match(r.page, /changes suddenly by \+4\.00 s at \d\d:58:24|changes suddenly by \+4\.00 s at .*23:58:24/);
assert.match(r.page, /in all senders\. The recorder clock was probably set/);
assert.match(r.page, /2 of 2/);
// Set in the middle, so that the typical value of a sender can fall on either side. The senders still agree.
r = await check([['A', 'RMC'], ['B', 'GGA', { late: () => 0.3 }], ['C', 'RMC', { from: 5, talker: 'GN' }]], { clock: s => (s < 600 ? -6 : 0) });
assert.equal(r.reading, 'differs');
assert.match(r.page, /by −5\.80 s to \+0\.30 s during the recording/);
// Changed and changed back. Start, end and typical value are equal, so the page gives one number and both changes.
r = await check([['A', 'RMC'], ['B', 'GGA']], { clock: s => (s >= 400 && s < 700 ? 8 : 3) });
assert.deepEqual([r.reading, r.varies, r.jumps.map(j => Math.round(j.seconds))], ['differs', true, [5, -5]]);
assert.match(r.page, /typically 3\.\d s ahead/);
assert.doesNotMatch(r.page, /during the recording\. Correct/);

// Only one sender changes, there and back.
r = await check([['A', 'RMC'], ['B', 'GGA', { late: s => (s >= 300 && s < 700 ? 2.5 : 0.2) }]]);
assert.deepEqual(r.jumps.map(j => [Math.round(j.seconds * 10) / 10, j.ids.length, j.of]), [[2.3, 1, 2], [-2.3, 1, 2]]);
assert.match(r.page, /suddenly 2 times.*only in GPS GPGGA/s);
near(Number(BigInt(r.jumps[0].ns) / 1000000n), START + 302500, 500);
near(Number(BigInt(r.jumps[1].ns) / 1000000n), START + 700200, 100);
// Two changes 80 s apart are both listed.
r = await check([['A', 'RMC']], { clock: s => (s < 500 ? 0 : s < 580 ? 3 : 8) });
assert.deepEqual(r.jumps.map(j => Math.round(j.seconds)), [3, 5]);
// The other sender is silent at that moment, so nothing can be told.
r = await check([['A', 'RMC', { to: 200 }], ['B', 'GGA', { late: s => (s < 700 ? 0.2 : 2.5) }]]);
assert.deepEqual([r.jumps.length, r.jumps[0].of], [1, 1]);
assert.match(r.page, /cannot tell whether the recorder or the sender/);

// Senders that disagree, a date 1,024 weeks early, and a recorder that notes whole seconds.
r = await check([['A', 'RMC'], ['B', 'GGA', { late: () => 9 }]]);
assert.equal(r.reading, 'mixed');
assert.match(r.page, /disagree about the time.*\+0\.20 s to \+9\.00 s/);
r = await check([['A', 'RMC', { date: WEEKS }]]);
assert.deepEqual([r.reading, r.senders[0].weeks], ['agrees', 1]);
assert.match(r.page, /counter overflow/);
r = await check([['A', 'RMC', { late: s => 0.4 + s / 1200 }]], { digits: 0 });
assert.deepEqual([r.senders[0].whole, r.jumps], [true, []]);
assert.equal((await check([['A', 'RMC']], { digits: 0, clock: s => (s < 600 ? 0 : 3) })).jumps.length, 1);

// Slow senders, too few messages and no position.
assert.equal((await check([['A', 'RMC']], { step: 20, seconds: 4000, clock: s => (s < 2000 ? 0 : -3) })).jumps.length, 1);
r = await check([['A', 'RMC', { to: 29 }]]);
assert.deepEqual([r.reading, r.few.length], ['none', 1]);
assert.match(r.page, /could not be checked.*Its clock was not checked/s);
assert.deepEqual(findJumps([], 1), []);
console.log('Clock check: offsets, midnight, drift, sudden changes, time zone, wrong date, counter overflow and refusals pass.');
