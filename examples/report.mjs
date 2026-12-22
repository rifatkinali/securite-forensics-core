import assert from 'node:assert/strict';
import { msg } from '../core/tests/support.mjs';
import { inspect } from '../tools/report.mjs';
import { render } from '../tools/report-page.mjs';

// Twenty synthetic minutes before an event. GPS 2 drifts away for four minutes, GPS 1 is silent for 45 s,
// the second gyro runs off by 4 degrees and the ECDIS sends the heading of the first gyro again.
let seed = 5;
const random = () => (seed = seed * 48271 % 2147483647) / 2147483647, error = size => size * (random() - 0.5), START = Date.UTC(2026, 0, 1, 2);
const time = ms => new Date(START + ms).toISOString(), pad = (v, n) => String(v).padStart(n, '0');
const course = s => 214 + 3 * Math.sin(s / 40) + 0.6 * Math.sin(s / 7);
const angle = (v, n) => pad(Math.floor(v), n) + pad(((v % 1) * 60).toFixed(4), 7);
const rmc = (ms, north, east) => msg(`GPRMC,${time(ms).slice(11, 19).replaceAll(':', '')}.00,A,${angle(40 + north / 111195, 2)},N,${angle(28.9 + east / 85180, 3)},E,9.7,214.0,010126,,,A`);
const lines = [], send = (ms, label, sentence) => lines.push([ms, `${time(ms)} ${label}: ${sentence}`]);
for (let s = 0; s < 1200; s++) {
  const ms = s * 1000, north = -4.1 * s, east = -2.8 * s;
  const drift = s < 700 || s >= 940 ? 0 : (s - 700) * 1.5, off = s < 900 ? 0 : Math.min(4, (s - 900) / 20);
  const gyro = (course(s) + error(0.4)).toFixed(1);
  send(ms, 'GYRO1', msg(`HEHDT,${gyro},T`));
  send(ms + 200, 'ECDIS', msg(`EITHS,${gyro},A`));
  send(ms + 350, 'GYRO2', msg(`HEHDT,${(course(s) + off + error(0.4)).toFixed(1)},T`));
  if (s < 300 || s >= 345) send(ms + 50, 'GPS1', rmc(ms, north + error(3), east + error(3)));
  send(ms + 100, 'GPS2', rmc(ms, north + error(3), east + drift + error(3)));
}
const bytes = Buffer.from(lines.sort((x, y) => x[0] - y[0]).map(x => x[1]).join('\n'));

const data = await inspect([{ name: 'synthetic-event.txt', bytes }]);
const id = label => data.series.find(s => s.origin === label).id;
const between = (a, b) => data.pairs.find(p => [p.left, p.right].includes(id(a)) && [p.left, p.right].includes(id(b)));
const gps = between('GPS1', 'GPS2'), gyros = between('GYRO1', 'GYRO2'), silence = data.silences[0];
assert.deepEqual([data.silences.length, silence.id, silence.seconds], [1, id('GPS1'), 46]);
assert.ok(gps.median < 5 && Math.abs(gps.largest - 358.5) < 5 && gyros.largest > 3.5);
assert.deepEqual(data.groups.map(g => g.ids), [[id('GYRO1'), id('ECDIS')].sort((a, b) => a - b)]);
const clock = ns => new Date(Number(BigInt(ns) / 1000000n)).toISOString().slice(11, 19);
if (process.argv[2] === '--html') process.stdout.write(render(data));
else {
  console.log(`GPS1 | silent for ${silence.seconds} s from ${clock(silence.from)}`);
  console.log(`GPS1 and GPS2 | typically ${gps.median.toFixed(1)} m, at most ${gps.largest.toFixed(0)} m at ${clock(gps.at.ns)}`);
  console.log(`GYRO1 and GYRO2 | at most ${gyros.largest.toFixed(1)} degrees at ${clock(gyros.at.ns)} | ${gyros.repeat.reading}`);
  console.log(`GYRO1 and ECDIS | ${between('GYRO1', 'ECDIS').repeat.reading}`);
}
