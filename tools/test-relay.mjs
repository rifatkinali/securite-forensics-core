// Check the relay search on synthetic headings.
import assert from 'node:assert/strict';
import { findRelays } from './relay.mjs';

let seed = 7;
const random = () => (seed = seed * 48271 % 2147483647) / 2147483647, noise = () => (random() + random() + random() - 1.5) * 1.15;
const sentence = body => '$' + body + '*' + [...body].reduce((x, c) => x ^ c.charCodeAt(0), 0).toString(16).toUpperCase().padStart(2, '0');
const wrap = v => ((v % 360) + 360) % 360, START = Date.UTC(2024, 0, 1);
const course = (mean, swing) => ms => wrap(mean + swing * Math.sin(ms / 9000) + swing / 3 * Math.sin(ms / 2300));
const show = (v, n) => { const s = v.toFixed(n); return +s >= 360 ? (0).toFixed(n) : s; };
const hdt = (label, rows, n) => rows.map(([ms, v]) => [ms, `${label}: ${sentence(`HEHDT,${show(v, n)},T`)}`]);
const ths = (label, rows, n) => rows.map(([ms, v]) => [ms, `${label}: ${sentence(`INTHS,${show(v, n)}0,A`)}`]);
const log = (...series) => [{ name: 'ship.log', bytes: Buffer.from(series.flat().sort((x, y) => x[0] - y[0])
  .map(([ms, s]) => new Date(START + Math.round(ms)).toISOString() + ' ' + s).join('\n') + '\n') }];
const sensor = (truth, seconds, every, error = 0, first = 0) => Array.from({ length: seconds * 1000 / every }, (_, i) =>
  [first + i * every, wrap(truth(i * every) + error * noise())]);
// Send the last source value again, every so often and with some delay.
const relay = (rows, every, delay, jitter = 0) => {
  const out = [];
  for (let ms = rows[0][0], k = 0; ms < rows.at(-1)[0]; ms += every) {
    while (k + 1 < rows.length && rows[k + 1][0] <= ms) k++;
    out.push([ms + delay + jitter * random(), rows[k][1]]);
  }
  return out;
};
const between = async files => {
  const { series, results, notes } = await findRelays(files), id = h => series.find(s => s.header === h).id;
  const one = (a, b) => results.find(r => r.source === id(a) && r.follower === id(b));
  return [one('HEHDT', 'INTHS'), one('INTHS', 'HEHDT'), notes];
};

const sea = course(112, 2), gyro = sensor(sea, 600, 1000, 0.05);
let [there, back, notes] = await between(log(hdt('GYRO', gyro, 1), ths('INS', relay(gyro, 300, 100, 40), 1)));
assert.equal(there.reading, 'repeats');
assert.ok(there.share > 0.99 && there.olderShare < 0.5 && there.compared > 300);
assert.ok(there.lagMs >= 0 && there.lagMs <= 400);
assert.ok(there.end.source.line < there.end.follower.line);

assert.match(notes.join(' '), /shorter than two hours.*both directions/);

// A coarser relay of a finer source, a wrap through north and a relay that the logger received first.
[there, back] = await between(log(hdt('GYRO', gyro, 2), ths('INS', relay(gyro, 1000, 250, 100), 1)));
assert.deepEqual([there.reading, back.reading], ['repeats', 'finer']);
const north = sensor(course(0, 2), 600, 1000, 0.05);
[there] = await between(log(hdt('GYRO', north, 2), ths('INS', relay(north, 500, 100, 40), 1)));
assert.deepEqual([there.reading, there.matched, there.conflict], ['repeats', there.compared, null]);
[there] = await between(log(hdt('GYRO', gyro.map(([t, v]) => [t + 600, v]), 1), ths('INS', relay(gyro, 1000, 100), 1)));
assert.equal(there.reading, 'repeats');
assert.ok(there.lagMs < 0);

// Separate instruments, a relay of a different gyro, a steady course and a short record.
const other = sensor(sea, 600, 1000, 0.05, 300);
[there, back] = await between(log(hdt('GYRO', gyro, 1), ths('INS', other, 1)));
assert.deepEqual([there.reading, back.reading], ['not-found', 'not-found']);
[there] = await between(log(hdt('GYRO', gyro, 1), ths('INS', relay(other, 300, 100, 40), 1)));
assert.equal(there.reading, 'not-found');
const steady = sensor(course(112.05, 0), 600, 1000, 0.02);
[there] = await between(log(hdt('GYRO', steady, 1), ths('INS', relay(steady, 300, 100, 40), 1)));
assert.equal(there.reading, 'too-steady');
[there] = await between(log(hdt('GYRO', gyro.slice(0, 12), 1), ths('INS', relay(gyro.slice(0, 12), 300, 100), 1)));
assert.equal(there.reading, 'too-few-changes');
console.log('Relay search: relays across HDT and THS, rounding, north, early arrival, separate instruments and undecided cases pass.');
